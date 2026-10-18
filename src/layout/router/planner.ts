import { allocatePorts, singleEdgeTerminals, escape, type SideChoice } from "./ports.js";
import { LaneReservations } from "./lanes.js";
import { routeTerminals } from "./single.js";
import type { Work } from "./search.js";
import type { Outcome, Scene } from "./types.js";
import { hitsRect, inflate, segments } from "./geometry.js";
import { edgeMetrics } from "../../render/edge-metrics.js";
import { validatePaths } from "./validate.js";

export function initialChoices(scene: Scene): Map<string, SideChoice> {
    return new Map(scene.edges.map((edge) => {
        const a = scene.byId.get(edge.source)!; const b = scene.byId.get(edge.target)!;
        const stacked = Math.abs(a.x - b.x) < Math.abs(a.y - b.y) || a.id === b.id;
        const right = a.x <= b.x;
        return [edge.id, { source: edge.sourceSide ?? (right ? "right" : "left"), target: edge.targetSide ?? (stacked ? right ? "right" : "left" : right ? "left" : "right") }];
    }));
}

/** Candidate planner stage: reversible allocations, global interval reservations. */
export async function planAllocated(scene: Scene, choices: ReadonlyMap<string, SideChoice>, work: Work, order: readonly typeof scene.edges[number][] = scene.edges, reverseSlots = false, slotVariant = 0): Promise<Outcome> {
    scene.reservations.paths.clear();
    const allocation = allocatePorts(scene, choices, reverseSlots, slotVariant);
    if (!allocation.ok) return { kind: allocation.proven ? "blocked" : "search-exhausted", edgeId: allocation.edgeId, reason: allocation.reason, stats: work.stats };
    const lanes = new LaneReservations(scene);
    for (const edge of order) {
        work.edgeId = edge.id;
        await work.checkpoint();
        const pair = allocation.terminals.get(edge.id)!;
        const path = await routeTerminals(scene, edge, ...pair, work, lanes);
        if (!path || !lanes.accept(path)) return { kind: "search-exhausted", edgeId: edge.id, reason: "Allocated ports and explored passage lanes did not produce a complete valid route set", stats: work.stats };
    }
    const paths = scene.edges.map((edge) => scene.reservations.paths.get(edge.id)!);
    const start = performance.now(); const diagnostics = validatePaths(scene, paths); work.stats.validationMs += performance.now() - start;
    return diagnostics.length ? { kind: "invalid", reason: diagnostics[0]!.reason, edgeId: diagnostics[0]!.edgeId, diagnostics, stats: work.stats } : { kind: "ok", paths, stats: work.stats };
}

// Complete-set search is deliberately bounded; exhaustion is not impossibility.
export async function planScene(scene: Scene, work: Work): Promise<Outcome> {
    type Candidate = { choices: Map<string, SideChoice>; order: readonly typeof scene.edges[number][]; reverse: boolean; slotVariant: number };
    const { sideCandidates, vertical } = await import("./ports.js");
    const { better, constrainedOrder, solutionScore } = await import("./refine.js");
    const { WorkStopped } = await import("./search.js");
    const initial: Candidate = { choices: initialChoices(scene), order: constrainedOrder(scene), reverse: false, slotVariant: 0 };
    const key = (candidate: Candidate) => JSON.stringify([scene.edges.map((edge) => [edge.id, candidate.choices.get(edge.id)]), candidate.order.map((edge) => edge.id), candidate.reverse, candidate.slotVariant]);
    const penalty = (candidate: Candidate) => scene.edges.reduce((total, edge) => {
        const choice = candidate.choices.get(edge.id)!;
        return total + Number(!edge.sourceSide && vertical(choice.source)) + Number(!edge.targetSide && vertical(choice.target));
    }, 0);
    const demand = (candidate: Candidate) => {
        const counts = new Map<string, number>();
        for (const edge of scene.edges) {
            const choice = candidate.choices.get(edge.id)!;
            for (const [id, side] of [[edge.source, choice.source], [edge.target, choice.target]] as const) {
                const group = `${id}:${side}`; counts.set(group, (counts.get(group) ?? 0) + 1);
            }
        }
        return [...counts.values()].reduce((sum, count) => sum + Math.max(0, count - 6), 0);
    };
    const pressureCache = new Map<string, number>();
    const pressure = (candidate: Candidate): number => scene.edges.reduce((sum, edge) => {
        const choice = candidate.choices.get(edge.id)!; const cacheKey = `${edge.id}:${choice.source}:${choice.target}`;
        let value = pressureCache.get(cacheKey);
        if (value === undefined) {
            const terminals = singleEdgeTerminals(scene, edge, choice.source, choice.target);
            value = terminals ? 0 : 2;
            if (terminals) {
                const direct = { edgeId: edge.id, sourceSide: choice.source, targetSide: choice.target, points: terminals.map((t) => t.point) };
                if (validatePaths(scene, [direct], false).length) for (const terminal of terminals) {
                    const segment = segments([terminal.point, escape(scene, terminal)], edge.id)[0]!;
                    if (scene.obstacles(edge).some((node) => node.id !== terminal.nodeId && hitsRect(segment, inflate(node, scene.policy.obstacleClearance + edgeMetrics(edge).width / 2)))) value++;
                }
            }
            pressureCache.set(cacheKey, value);
        }
        return sum + value;
    }, 0);
    const visited = new Set<string>();
    let beam = [initial]; let attempts = 0;
    let best: Extract<Outcome, { kind: "ok" }> | undefined;
    let bestCandidate: Candidate | undefined;
    let last: Outcome = { kind: "search-exhausted", reason: "No complete result in bounded joint search", stats: work.stats };
    const neighbors = (candidate: Candidate, failedId?: string): Candidate[] => {
        const failed = scene.edgeById.get(failedId ?? "");
        const affected = [...scene.edges].sort((a, b) => Number(b.id === failedId) - Number(a.id === failedId) || Number(!!failed && [b.source, b.target].some((id) => id === failed.source || id === failed.target)) - Number(!!failed && [a.source, a.target].some((id) => id === failed.source || id === failed.target)) || a.declarationOrder - b.declarationOrder || a.id.localeCompare(b.id)).slice(0, 8);
        const result: Candidate[] = [{ ...candidate, reverse: !candidate.reverse }, ...[1, 2, 3].filter((v) => v !== candidate.slotVariant).map((slotVariant) => ({ ...candidate, slotVariant }))];
        if (failed) result.push({ ...candidate, order: [failed, ...candidate.order.filter((edge) => edge.id !== failed.id)] });
        for (const edge of affected) for (const sides of sideCandidates(scene, edge)) {
            const previous = candidate.choices.get(edge.id)!;
            if (previous.source === sides.source && previous.target === sides.target) continue;
            const choices = new Map(candidate.choices); choices.set(edge.id, { source: sides.source, target: sides.target });
            result.push({ ...candidate, choices });
        }
        return result;
    };
    try {
        for (let round = 0; round < scene.policy.maxRepairRounds; round++) {
            work.stats.repairRounds = round + 1;
            const next: Candidate[] = [];
            beam.sort((a, b) => penalty(a) - penalty(b) || pressure(a) - pressure(b) || demand(a) - demand(b) || key(a).localeCompare(key(b)));
            const selected = beam.filter((candidate) => !visited.has(key(candidate)) && (round === scene.policy.maxRepairRounds - 1 || penalty(candidate) === 0)).slice(0, scene.policy.maxCandidatesPerRound);
            for (const candidate of selected) {
                await work.checkpoint();
                visited.add(key(candidate)); attempts++; work.stats.rerouteAttempts++;
                const outcome = await planAllocated(scene, candidate.choices, work, candidate.order, candidate.reverse, candidate.slotVariant);
                if (outcome.kind === "ok") {
                    if (!best || better(solutionScore(scene, outcome.paths), solutionScore(scene, best.paths))) { best = outcome; bestCandidate = candidate; }
                    break;
                }
                last = outcome;
                if (outcome.kind === "blocked") return outcome;
                next.push(...neighbors(candidate, outcome.edgeId));
            }
            if (best) break;
            // Keep vertical candidates until the final repair round, after bounded horizontal exploration.
            beam = [...next, ...beam.filter((candidate) => !visited.has(key(candidate)))];
            if (round === scene.policy.maxRepairRounds - 2 && beam.length) {
                const horizontal = beam.filter((candidate) => penalty(candidate) === 0).slice(0, Math.max(1, scene.policy.maxCandidatesPerRound >> 1));
                const fallback = beam.filter((candidate) => penalty(candidate) > 0).sort((a, b) => penalty(a) - penalty(b) || pressure(a) - pressure(b) || demand(a) - demand(b) || key(a).localeCompare(key(b))).slice(0, scene.policy.maxCandidatesPerRound - horizontal.length);
                beam = [...horizontal, ...fallback];
            }
        }
        if (!best || !bestCandidate) return last.kind === "invalid" ? last : { ...last, kind: "search-exhausted", reason: `${last.reason}; bounded repair explored ${attempts} complete-set alternatives` };
        for (let pass = 0; pass < scene.policy.maxRefinementPasses; pass++) {
            work.stats.refinementPasses++;
            const candidate: Candidate = { ...bestCandidate, reverse: pass === 0 ? !bestCandidate.reverse : bestCandidate.reverse, order: pass === 1 ? [...bestCandidate.order].reverse() : bestCandidate.order };
            work.stats.rerouteAttempts++;
            const improved = await planAllocated(scene, candidate.choices, work, candidate.order, candidate.reverse, candidate.slotVariant);
            if (improved.kind === "ok" && better(solutionScore(scene, improved.paths), solutionScore(scene, best.paths))) { best = improved; bestCandidate = candidate; }
        }
    } catch (error) {
        if (!(error instanceof WorkStopped)) throw error;
        if (error.kind === "cancelled" || !best) return { kind: error.kind, reason: error.message, edgeId: error.edgeId, stats: work.stats };
        work.stats.refinementStopped = error.message;
    }
    if (best) {
        work.stats.verticalFallbacks = best.paths.flatMap((path) => {
            const edge = scene.edgeById.get(path.edgeId)!;
            return (!edge.sourceSide && vertical(path.sourceSide)) || (!edge.targetSide && vertical(path.targetSide)) ? [{ edgeId: edge.id, reason: `Horizontal alternatives searched within ${Math.min(3, scene.policy.maxRepairRounds)} repair rounds; ${attempts} complete-set alternatives considered` }] : [];
        });
        return { ...best, stats: work.stats };
    }
    return last;
}
