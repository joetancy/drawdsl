import { allocatePorts, type SideChoice } from "./ports.js";
import { LaneReservations } from "./lanes.js";
import { routeTerminals } from "./single.js";
import type { Work } from "./search.js";
import type { Outcome, Scene } from "./types.js";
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
export async function planAllocated(scene: Scene, choices: ReadonlyMap<string, SideChoice>, work: Work, order = scene.edges, reverseSlots = false): Promise<Outcome> {
    scene.reservations.paths.clear();
    const allocation = allocatePorts(scene, choices, reverseSlots);
    if (!allocation.ok) return { kind: allocation.proven ? "blocked" : "search-exhausted", edgeId: allocation.edgeId, reason: allocation.reason, stats: work.stats };
    const lanes = new LaneReservations(scene);
    for (const edge of order) {
        await work.checkpoint();
        const pair = allocation.terminals.get(edge.id)!;
        const path = await routeTerminals(scene, edge, ...pair, work, lanes);
        if (!path || !lanes.accept(path)) return { kind: "search-exhausted", edgeId: edge.id, reason: "Allocated ports and explored passage lanes did not produce a complete valid route set", stats: work.stats };
    }
    const paths = scene.edges.map((edge) => scene.reservations.paths.get(edge.id)!);
    const start = performance.now(); const diagnostics = validatePaths(scene, paths); work.stats.validationMs += performance.now() - start;
    return diagnostics.length ? { kind: "invalid", reason: diagnostics[0]!.reason, edgeId: diagnostics[0]!.edgeId, diagnostics, stats: work.stats } : { kind: "ok", paths, stats: work.stats };
}
