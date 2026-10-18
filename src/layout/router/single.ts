import type { AstEdge, NodeSide } from "../../model.js";
import { distance, near, simplify, segments, intersection, samePoint, overlap } from "./geometry.js";
import { escape, sideCandidates, singleEdgeTerminals } from "./ports.js";
import { buildVisibility } from "./visibility.js";
import { search, type Work } from "./search.js";
import { routeOuter } from "./outer.js";
import { LaneReservations } from "./lanes.js";
import type { CompletePath, Endpoint, Scene } from "./types.js";

const direction: Record<NodeSide, number> = { right: 0, left: 1, bottom: 2, top: 3 };
export async function routeTerminals(scene: Scene, edge: AstEdge, source: Endpoint, target: Endpoint, work: Work, reservations = new LaneReservations(scene)): Promise<CompletePath | undefined> {
    const make = (points: CompletePath["points"]): CompletePath => ({ edgeId: edge.id, sourceSide: source.side, targetSide: target.side, points });
    const direct = make([source.point, target.point]);
    if ((near(source.point.x, target.point.x) || near(source.point.y, target.point.y)) && reservations.valid(direct)) return direct;
    const outside = await routeOuter(scene, edge, source, target, work, reservations);
    if (outside) return outside;
    const start = escape(scene, source); const end = escape(scene, target);
    // The middle search must not cross its own terminal accesses. They are
    // outside endpoint obstacles, but remain part of this route's geometry.
    const accesses = [source, target].map((terminal) => ({
        segment: segments([terminal.point, escape(scene, terminal)], edge.id)[0]!,
        join: escape(scene, terminal),
    }));
    const avoidsAccess = (segment: import("./types.js").Segment): boolean => accesses.every(({ segment: access, join }) => {
        const crossing = intersection(segment, access);
        if (crossing) return samePoint(crossing, join);
        const axis = segment.horizontal ? "x" : "y"; const cross = segment.horizontal ? "y" : "x";
        return segment.horizontal !== access.horizontal || !near(segment.a[cross], access.a[cross]) || overlap(segment.a[axis], segment.b[axis], access.a[axis], access.b[axis]) <= 0.000001;
    });
    for (const expansion of [1, 2, 4]) {
        await work.checkpoint(scene.nodes.length + reservations.paths().reduce((count, path) => count + path.points.length, 0));
        const graph = buildVisibility(scene, edge, [start, end], expansion, reservations);
        work.stats.graphExpansions++;
        const middle = await search(graph, start, end, work, direction[source.side], direction[target.side], avoidsAccess);
        if (!middle) continue;
        const path = make(simplify([source.point, ...middle, target.point]));
        if (reservations.valid(path)) return path;
    }
    return undefined;
}

export async function routeSingle(scene: Scene, edge: AstEdge, work: Work): Promise<CompletePath | undefined> {
    let best: CompletePath | undefined; let bestPenalty = Infinity; let bestScore = Infinity;
    for (const sides of sideCandidates(scene, edge)) {
        if (sides.penalty > bestPenalty) break;
        const terminals = singleEdgeTerminals(scene, edge, sides.source, sides.target);
        if (!terminals) continue;
        const path = await routeTerminals(scene, edge, ...terminals, work);
        if (!path) continue;
        const score = path.points.slice(1).reduce((sum, p, i) => sum + distance(path.points[i]!, p), 0) + path.points.length * 10;
        if (score < bestScore) { best = path; bestScore = score; bestPenalty = sides.penalty; }
    }
    return best;
}
