import type { AstEdge, NodeSide, Point } from "../../model.js";
import { distance, near, simplify, segments, intersection, samePoint, overlap } from "./geometry.js";
import { escape, sideCandidates, singleEdgeTerminals } from "./ports.js";
import { buildVisibility } from "./visibility.js";
import { search, type Work } from "./search.js";
import { routeOuter } from "./outer.js";
import { LaneReservations } from "./lanes.js";
import type { CompletePath, Endpoint, Rect, Scene } from "./types.js";

const direction: Record<NodeSide, number> = { right: 0, left: 1, bottom: 2, top: 3 };
export async function routeTerminals(scene: Scene, edge: AstEdge, source: Endpoint, target: Endpoint, work: Work, reservations = new LaneReservations(scene)): Promise<CompletePath | undefined> {
    const make = (points: CompletePath["points"]): CompletePath => ({ edgeId: edge.id, sourceSide: source.side, targetSide: target.side, points });
    const direct = make([source.point, target.point]);
    if ((near(source.point.x, target.point.x) || near(source.point.y, target.point.y)) && reservations.valid(direct)) return direct;
    const start = escape(scene, source); const end = escape(scene, target);
    const targetParents = new Set<string>();
    for (let node = scene.byId.get(edge.target); node?.parentId; node = scene.byId.get(node.parentId)) targetParents.add(node.parentId);
    const containers: (Rect | undefined)[] = [];
    for (let node = scene.byId.get(edge.source); node?.parentId; node = scene.byId.get(node.parentId)) {
        if (targetParents.has(node.parentId)) containers.push(scene.byId.get(node.parentId)!);
    }
    // Prefer the smallest shared container, then its ancestors, before leaving it.
    containers.push(undefined);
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
    for (const container of containers) for (const expansion of [1, 2, 4]) {
        if (!container && expansion === 1) {
            const outside = await routeOuter(scene, edge, source, target, work, reservations);
            if (outside) return outside;
        }
        const inside = (point: Point) => !container || (point.x >= container.x && point.x <= container.x + container.width && point.y >= container.y && point.y <= container.y + container.height);
        if (![source.point, start, end, target.point].every(inside)) continue;
        await work.checkpoint(scene.nodes.length + reservations.paths().reduce((count, path) => count + path.points.length, 0));
        const graph = buildVisibility(scene, edge, [start, end], expansion, reservations);
        if (![source, target].every((terminal, i) => graph.clearAccess(accesses[i]!.segment, terminal.nodeId))) return undefined;
        if (container) {
            graph.xs = graph.xs.filter((x) => x >= container.x && x <= container.x + container.width);
            graph.ys = graph.ys.filter((y) => y >= container.y && y <= container.y + container.height);
        }
        work.stats.graphExpansions++;
        // Try short orthogonal corridors before spending the grid-search budget.
        const corridors = [
            [start, { x: start.x, y: end.y }, end],
            [start, { x: end.x, y: start.y }, end],
            ...graph.xs.map((x) => [start, { x, y: start.y }, { x, y: end.y }, end]),
            ...graph.ys.map((y) => [start, { x: start.x, y }, { x: end.x, y }, end]),
        ].map((middle) => make(simplify([source.point, ...middle, target.point])));
        const length = (path: CompletePath) => path.points.slice(1).reduce((sum, point, i) => sum + distance(path.points[i]!, point), 0);
        corridors.sort((a, b) => length(a) - length(b) || a.points.length - b.points.length);
        for (const path of corridors) {
            await work.checkpoint();
            const parts = segments(path.points, edge.id);
            if (!parts.every((part, i) => i === 0 ? graph.clearAccess(part, source.nodeId) : i === parts.length - 1 ? graph.clearAccess(part, target.nodeId) : graph.clear(part))) continue;
            if (!path.points.slice(1, -1).every((point) => graph.turnAllowed(point))) continue;
            if (reservations.valid(path)) return path;
        }
        const middle = await search(graph, start, end, work, direction[source.side], direction[target.side], avoidsAccess);
        if (!middle) continue;
        const path = make(simplify([source.point, ...middle, target.point]));
        if (reservations.valid(path)) return path;
    }
    return undefined;
}

export async function routeSingle(scene: Scene, edge: AstEdge, work: Work): Promise<CompletePath | undefined> {
    let best: CompletePath | undefined; let bestScore = Infinity;
    for (const sides of sideCandidates(scene, edge)) {
        const terminals = singleEdgeTerminals(scene, edge, sides.source, sides.target);
        if (!terminals) continue;
        const path = await routeTerminals(scene, edge, ...terminals, work);
        if (!path) continue;
        const score = path.points.slice(1).reduce((sum, p, i) => sum + distance(path.points[i]!, p), 0) + path.points.length * 10;
        // shortcut: a straight path cannot be beaten; skip the remaining side pairs.
        if (score < bestScore) { best = path; bestScore = score; if (path.points.length <= 2) break; }
    }
    return best;
}
