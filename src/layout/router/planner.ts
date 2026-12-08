import { accessConflicts, automaticEndpoint } from "./access.js";
import { allocatePorts, portCapacityConflicts, singleEdgeTerminals, escape, packSide, sideLength, sideCandidates, vertical, type SideChoice } from "./ports.js";
import { LaneReservations } from "./lanes.js";
import { routeTerminals } from "./single.js";
import type { Work } from "./search.js";
import type { Outcome, Scene } from "./types.js";
import { hitsRect, inflate, segments } from "./geometry.js";
import { edgeMetrics } from "../../render/edge-metrics.js";
import { validatePaths } from "./validate.js";
import { straighten } from "./straighten.js";

export function initialChoices(scene: Scene, allowOverflow = false): Map<string, SideChoice> {
    const choices = new Map<string, SideChoice>(scene.edges.map((edge) => {
        const a = scene.byId.get(edge.source)!; const b = scene.byId.get(edge.target)!;
        const stacked = Math.abs(a.x - b.x) < Math.abs(a.y - b.y) || a.id === b.id;
        const right = a.x <= b.x;
        const rowWrap = a.parentId === b.parentId && a.parentId !== undefined && b.x < a.x && b.y > a.y;
        return [edge.id, { source: edge.sourceSide ?? (rowWrap ? "right" : right ? "right" : "left"), target: edge.targetSide ?? (rowWrap ? "left" : stacked ? right ? "right" : "left" : right ? "left" : "right") }];
    }));
    const filled = new Map<string, number[]>();
    for (const fixed of [true, false]) for (const edge of scene.edges) for (const source of [true, false]) {
        const explicit = source ? edge.sourceSide : edge.targetSide;
        if (!!explicit !== fixed) continue;
        const id = source ? edge.source : edge.target; const node = scene.byId.get(id)!;
        const metrics = edgeMetrics(edge); const footprint = source ? metrics.sourceFootprint : metrics.targetFootprint;
        const choice = choices.get(edge.id)!; let side = source ? choice.source : choice.target;
        let key = `${id}:${side}`;
        if (!fixed && !packSide(scene, sideLength(node, side), [...(filled.get(key) ?? []), footprint])) {
            const opposite = side === "right" ? "left" : "right";
            const remote = scene.byId.get(source ? edge.target : edge.source)!;
            const verticalSides: ("top" | "bottom")[] = remote.y + remote.height / 2 < node.y + node.height / 2 ? ["top", "bottom"] : ["bottom", "top"];
            const overflow = allowOverflow ? [...verticalSides].sort((a, b) => (filled.get(`${id}:${a}`)?.length ?? 0) - (filled.get(`${id}:${b}`)?.length ?? 0)) : [];
            for (const candidate of [opposite, ...overflow] as const) {
                const alternative = `${id}:${candidate}`;
                if (!packSide(scene, sideLength(node, candidate), [...(filled.get(alternative) ?? []), footprint])) continue;
                side = candidate; key = alternative;
                if (source) choice.source = side; else choice.target = side;
                break;
            }
        }
        filled.set(key, [...(filled.get(key) ?? []), footprint]);
    }
    return choices;
}

/** Candidate planner stage: reversible allocations, global interval reservations. */
export async function planAllocated(scene: Scene, choices: ReadonlyMap<string, SideChoice>, work: Work, order: readonly typeof scene.edges[number][] = scene.edges, reverseSlots = false, slotVariant = 0, repair = false): Promise<Outcome> {
    scene.reservations.paths.clear();
    const allocation = allocatePorts(scene, choices, reverseSlots, slotVariant);
    if (!allocation.ok) return { kind: allocation.proven ? "blocked" : "search-exhausted", edgeId: allocation.edgeId, reason: allocation.reason, stats: work.stats };
    const lanes = new LaneReservations(scene);
    for (const edge of order) {
        work.edgeId = edge.id;
        await work.checkpoint();
        const pair = allocation.terminals.get(edge.id)!;
        lanes.blockedBy.clear();
        let path = await routeTerminals(scene, edge, ...pair, work, lanes);
        const blockers = [...lanes.blockedBy].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id);
        if (!path && repair) {
            const saved = lanes.paths();
            const removable = blockers.filter((id) => scene.reservations.paths.has(id)).slice(0, 3);
            for (const count of new Set([1, removable.length])) {
                if (!count || count > removable.length) continue;
                lanes.restore(saved);
                const removed = removable.slice(0, count);
                for (const id of removed) lanes.remove(id);
                work.stats.rerouteAttempts++;
                const candidate = await routeTerminals(scene, edge, ...pair, work, lanes);
                if (!candidate || !lanes.accept(candidate)) continue;
                let repaired = true;
                for (const id of removed) {
                    const previous = scene.edgeById.get(id)!;
                    work.edgeId = id; work.stats.rerouteAttempts++;
                    const rerouted = await routeTerminals(scene, previous, ...allocation.terminals.get(id)!, work, lanes);
                    if (!rerouted || !lanes.accept(rerouted)) { repaired = false; break; }
                }
                work.edgeId = edge.id;
                if (repaired) { path = candidate; break; }
            }
            if (!path) lanes.restore(saved);
        }
        if (!path || (!scene.reservations.paths.has(edge.id) && !lanes.accept(path))) return { kind: "search-exhausted", edgeId: edge.id, conflictingEdges: blockers, reason: "Allocated ports and explored passage lanes did not produce a complete valid route set", stats: work.stats };
    }
    const paths = scene.edges.map((edge) => scene.reservations.paths.get(edge.id)!);
    const start = performance.now(); const diagnostics = validatePaths(scene, paths); work.stats.validationMs += performance.now() - start;
    return diagnostics.length ? { kind: "invalid", reason: diagnostics[0]!.reason, edgeId: diagnostics[0]!.edgeId, diagnostics, stats: work.stats } : { kind: "ok", paths, stats: work.stats };
}

// Complete-set search is deliberately bounded; exhaustion is not impossibility.
export async function planScene(scene: Scene, work: Work): Promise<Outcome> {
    type Candidate = { choices: Map<string, SideChoice>; order: readonly typeof scene.edges[number][]; reverse: boolean; slotVariant: number; rank: number };
    const { better, constrainedOrder, solutionScore } = await import("./refine.js");
    const { WorkStopped } = await import("./search.js");
    const initial: Candidate = { choices: initialChoices(scene), order: constrainedOrder(scene), reverse: false, slotVariant: 0, rank: 0 };
    const key = (candidate: Candidate) => JSON.stringify([scene.edges.map((edge) => [edge.id, candidate.choices.get(edge.id)]), candidate.order.map((edge) => edge.id), candidate.reverse, candidate.slotVariant]);
    const penalty = (candidate: Candidate) => scene.edges.reduce((total, edge) => {
        const choice = candidate.choices.get(edge.id)!;
        return total + Number(!edge.sourceSide && vertical(choice.source)) + Number(!edge.targetSide && vertical(choice.target));
    }, 0);
    const capacityCache = new WeakMap<Candidate, ReturnType<typeof portCapacityConflicts>>();
    const capacity = (candidate: Candidate) => {
        let conflicts = capacityCache.get(candidate);
        if (!conflicts) { conflicts = portCapacityConflicts(scene, candidate.choices); capacityCache.set(candidate, conflicts); }
        return conflicts;
    };
    const demand = (candidate: Candidate) => capacity(candidate).reduce((sum, conflict) => sum + conflict.excess, 0);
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
    let usedCapacityOverflow = false;
    let last: Outcome = { kind: "search-exhausted", reason: "No complete result in bounded joint search", stats: work.stats };
    const neighbors = (candidate: Candidate, failedId?: string, blockers: readonly string[] = []): Candidate[] => {
        const failed = scene.edgeById.get(failedId ?? "");
        const affected = [...scene.edges].sort((a, b) => Number(b.id === failedId) - Number(a.id === failedId) || Number(blockers.includes(b.id)) - Number(blockers.includes(a.id)) || Number(!!failed && [b.source, b.target].some((id) => id === failed.source || id === failed.target)) - Number(!!failed && [a.source, a.target].some((id) => id === failed.source || id === failed.target)) || a.declarationOrder - b.declarationOrder || a.id.localeCompare(b.id)).slice(0, 8);
        const result: Candidate[] = [{ ...candidate, reverse: !candidate.reverse, rank: 3 }, ...[1, 2, 3].filter((v) => v !== candidate.slotVariant).map((slotVariant) => ({ ...candidate, slotVariant, rank: 2 }))];
        if (failed) result.push({ ...candidate, rank: 0, order: [failed, ...candidate.order.filter((edge) => edge.id !== failed.id)] });
        for (const edge of affected) for (const sides of sideCandidates(scene, edge)) {
            const previous = candidate.choices.get(edge.id)!;
            if (previous.source === sides.source && previous.target === sides.target) continue;
            const choices = new Map(candidate.choices); choices.set(edge.id, { source: sides.source, target: sides.target });
            result.push({ ...candidate, choices, rank: blockers.includes(edge.id) ? 1 : 3 });
        }
        return result;
    };
    // Capacity can require changing several incident endpoints together. Search
    // these joint assignments before the final routing round, after horizontal
    // alternatives have been explored. Only strictly decreasing capacity
    // pressure is retained; side selectors remain fixed and effort is counted.
    const repairCapacity = async (seeds: readonly Candidate[]): Promise<Candidate[]> => {
        let frontier = [...seeds]; const complete: Candidate[] = []; const seen = new Set(frontier.map(key));
        const compare = (a: Candidate, b: Candidate) => penalty(a) - penalty(b) || demand(a) - demand(b) || key(a).localeCompare(key(b));
        // Each step moves one endpoint; unrelated crowded nodes must not share an eight-move ceiling.
        const crowdedNodes = new Set(seeds.flatMap((candidate) => capacity(candidate).map((conflict) => conflict.nodeId))).size;
        for (let pass = 0; pass < scene.policy.maxPortRepairPasses * crowdedNodes && frontier.length; pass++) {
            const next: Candidate[] = [];
            for (const candidate of frontier.sort(compare).slice(0, scene.policy.maxCandidatesPerRound)) {
                const conflict = capacity(candidate)[0];
                if (!conflict) { complete.push(candidate); continue; }
                for (const endpoint of conflict.endpoints) {
                    if (endpoint.source ? endpoint.edge.sourceSide : endpoint.edge.targetSide) continue;
                    for (const side of ["right", "left", "top", "bottom"] as const) {
                        if (side === conflict.side) continue;
                        await work.checkpoint(scene.edges.length + scene.nodes.length);
                        const choices = new Map(candidate.choices);
                        const previous = choices.get(endpoint.edge.id)!;
                        choices.set(endpoint.edge.id, { ...previous, [endpoint.source ? "source" : "target"]: side });
                        const alternative = { ...candidate, choices };
                        const identity = key(alternative);
                        if (seen.has(identity)) continue;
                        seen.add(identity);
                        if (demand(alternative) >= demand(candidate) - scene.policy.epsilon) continue;
                        if (!capacity(alternative).length) complete.push(alternative); else next.push(alternative);
                    }
                }
            }
            frontier = next;
        }
        return complete.sort(compare).slice(0, scene.policy.maxCandidatesPerRound);
    };
    try {
        // Resolve local terminal-access congestion across both horizontal sides
        // before spending a search budget on geometrically blocked escapes.
        for (let pass = 0; pass < scene.policy.maxPortRepairPasses; pass++) {
            const allocation = allocatePorts(scene, initial.choices);
            if (!allocation.ok) {
                if (allocation.proven) return { kind: "blocked", edgeId: allocation.edgeId, reason: allocation.reason, stats: work.stats };
                break;
            }
            const conflicts = accessConflicts(scene, allocation.terminals);
            if (!conflicts.length) break;
            let improved: Map<string, SideChoice> | undefined; let score = conflicts.length;
            const endpoints = conflicts.slice(0, 3).flatMap((c) => c.terminals).filter((endpoint) => automaticEndpoint(scene.edgeById.get(endpoint.edgeId)!, endpoint));
            const tried = new Set<string>();
            for (const endpoint of endpoints) {
                const endpointKey = `${endpoint.edgeId}:${endpoint.source}`;
                if (tried.has(endpointKey)) continue;
                tried.add(endpointKey);
                const choices = new Map([...initial.choices].map(([id, choice]) => [id, { ...choice }]));
                const choice = choices.get(endpoint.edgeId)!;
                const side = endpoint.side === "left" ? "right" : "left";
                if (endpoint.source) choice.source = side; else choice.target = side;
                const alternative = allocatePorts(scene, choices);
                await work.checkpoint(scene.edges.length + scene.nodes.length);
                if (!alternative.ok) continue;
                const count = accessConflicts(scene, alternative.terminals).length;
                if (count < score) { score = count; improved = choices; }
            }
            if (!improved) break;
            initial.choices = improved;
        }
        if (capacity(initial).length) {
            // ponytail: greedy overflow avoids a whole-scene assignment search; bounded repair remains the fallback.
            const overflow: Candidate = { ...initial, choices: initialChoices(scene, true) };
            await work.checkpoint(scene.edges.length + scene.nodes.length);
            if (!capacity(overflow).length) {
                attempts++; work.stats.rerouteAttempts++; work.stats.repairRounds = 1;
                const outcome = await planAllocated(scene, overflow.choices, work, overflow.order, overflow.reverse, overflow.slotVariant, true);
                if (outcome.kind === "ok") { best = outcome; bestCandidate = overflow; usedCapacityOverflow = true; }
            }
        }
        for (let round = 0; !best && round < scene.policy.maxRepairRounds; round++) {
            work.stats.repairRounds = round + 1;
            const next: Candidate[] = [];
            beam.sort((a, b) => penalty(a) - penalty(b) || pressure(a) - pressure(b) || demand(a) - demand(b) || a.rank - b.rank || key(a).localeCompare(key(b)));
            const selected = beam.filter((candidate) => !visited.has(key(candidate)) && (round === scene.policy.maxRepairRounds - 1 || penalty(candidate) === 0)).slice(0, scene.policy.maxCandidatesPerRound);
            for (const candidate of selected) {
                await work.checkpoint();
                visited.add(key(candidate)); attempts++; work.stats.rerouteAttempts++;
                const outcome = await planAllocated(scene, candidate.choices, work, candidate.order, candidate.reverse, candidate.slotVariant, true);
                if (outcome.kind === "ok") {
                    best = outcome; bestCandidate = candidate;
                    break;
                }
                last = outcome;
                if (outcome.kind === "blocked") return outcome;
                next.push(...neighbors(candidate, outcome.edgeId, outcome.conflictingEdges));
            }
            if (best) break;
            // Keep vertical candidates until the final repair round, after bounded horizontal exploration.
            beam = [...next, ...beam.filter((candidate) => !visited.has(key(candidate)))];
            if (round === scene.policy.maxRepairRounds - 2 && beam.length) {
                const horizontal = beam.filter((candidate) => penalty(candidate) === 0).sort((a, b) => demand(a) - demand(b) || a.rank - b.rank || key(a).localeCompare(key(b))).slice(0, Math.max(1, scene.policy.maxCandidatesPerRound >> 1));
                const joint = await repairCapacity(horizontal.filter((candidate) => capacity(candidate).length));
                const fallback = [...joint, ...beam.filter((candidate) => penalty(candidate) > 0)].filter((candidate) => capacity(candidate).length === 0).sort((a, b) => penalty(a) - penalty(b) || pressure(a) - pressure(b) || a.rank - b.rank || key(a).localeCompare(key(b))).slice(0, scene.policy.maxCandidatesPerRound - horizontal.length);
                beam = [...horizontal, ...fallback];
            }
        }
        if (!best || !bestCandidate) return last.kind === "invalid" ? last : { ...last, kind: "search-exhausted", reason: `${last.reason}; bounded repair explored ${attempts} complete-set alternatives` };
        work.phaseLimit = work.stats.work + scene.policy.maxRefinementWork;
        for (let pass = 0; pass < scene.policy.maxRefinementPasses; pass++) {
            work.stats.refinementPasses++;
            const candidate: Candidate = { ...bestCandidate, reverse: pass === 0 ? !bestCandidate.reverse : bestCandidate.reverse, order: pass === 1 ? [...bestCandidate.order].reverse() : bestCandidate.order };
            work.stats.rerouteAttempts++;
            const improved = await planAllocated(scene, candidate.choices, work, candidate.order, candidate.reverse, candidate.slotVariant, true);
            if (improved.kind === "ok" && better(solutionScore(scene, improved.paths), solutionScore(scene, best.paths))) { best = improved; bestCandidate = candidate; }
        }
    } catch (error) {
        if (!(error instanceof WorkStopped)) throw error;
        if (error.kind === "cancelled" || !best) return { kind: error.kind, reason: error.message, edgeId: error.edgeId, stats: work.stats };
        work.stats.refinementStopped = error.message;
    }
    if (best && bestCandidate) {
        try { best = { ...best, paths: await straighten(scene, best.paths, bestCandidate.choices, bestCandidate.reverse, bestCandidate.slotVariant, work) }; } catch (error) {
            if (!(error instanceof WorkStopped)) throw error;
            return { kind: error.kind, reason: error.message, edgeId: error.edgeId, stats: work.stats };
        }
    }
    if (best) {
        work.stats.verticalFallbacks = best.paths.flatMap((path) => {
            const edge = scene.edgeById.get(path.edgeId)!;
            return (!edge.sourceSide && vertical(path.sourceSide)) || (!edge.targetSide && vertical(path.targetSide)) ? [{ edgeId: edge.id, reason: usedCapacityOverflow ? "Horizontal alternatives checked by capacity allocator; overflow automatically spread across top/bottom" : `Horizontal alternatives searched within ${Math.min(3, scene.policy.maxRepairRounds)} repair rounds; ${attempts} complete-set alternatives considered` }] : [];
        });
        return { ...best, stats: work.stats };
    }
    return last;
}
