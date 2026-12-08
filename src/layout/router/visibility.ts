import { containerStrokeWidth } from "../../render/node-metrics.js";
import type { AstEdge, Point } from "../../model.js";
import { isContainer, isRenderable } from "../../model.js";
import { edgeMetrics } from "../../render/edge-metrics.js";
import { EPS, hitsRect, inflate, overlap, segmentBounds, segments, SpatialIndex } from "./geometry.js";
import { LaneReservations } from "./lanes.js";
import { requiredPitch } from "./validate.js";
import type { Scene, Segment } from "./types.js";

export type VisibilityGraph = { minRun: number; heuristic(point: Point): number; xs: number[]; ys: number[]; clear(segment: Segment): boolean; clearAccess(segment: Segment, nodeId: string): boolean; turnAllowed(point: Point): boolean; cost(segment: Segment): number };

/** Lazy orthogonal grid: obstacle projections plus movable support and outer tracks. */
export function buildVisibility(scene: Scene, edge: AstEdge, terminals: readonly Point[], outerExpansion = 1, reservations = new LaneReservations(scene)): VisibilityGraph {
    const width = edgeMetrics(edge).width;
    const padding = scene.policy.obstacleClearance + width / 2;
    const pitch = Math.max(scene.config.edgeSpacing, width + scene.policy.minVisibleGap);
    const margin = Math.max(80, scene.policy.terminalRun + pitch) * outerExpansion;
    const region = {
        x: Math.min(...terminals.map((p) => p.x)) - margin, y: Math.min(...terminals.map((p) => p.y)) - margin,
        width: Math.max(...terminals.map((p) => p.x)) - Math.min(...terminals.map((p) => p.x)) + 2 * margin,
        height: Math.max(...terminals.map((p) => p.y)) - Math.min(...terminals.map((p) => p.y)) + 2 * margin,
    };
    const relevant = (rect: { x: number; y: number; width: number; height: number }) => rect.x <= region.x + region.width && rect.x + rect.width >= region.x && rect.y <= region.y + region.height && rect.y + rect.height >= region.y;
    const xs = new Set(terminals.map((p) => p.x)); const ys = new Set(terminals.map((p) => p.y));
    for (const terminal of terminals) for (const delta of [-2 * pitch, -pitch, pitch, 2 * pitch]) { xs.add(terminal.x + delta); ys.add(terminal.y + delta); }
    const obstacles = scene.obstacles(edge);
    for (const node of obstacles.filter(relevant)) {
        const box = inflate(node, padding);
        for (const delta of outerExpansion === 1 ? [0] : [0, pitch, 2 * pitch]) {
            xs.add(box.x - delta); xs.add(box.x + box.width + delta);
            ys.add(box.y - delta); ys.add(box.y + box.height + delta);
        }
        if (outerExpansion > 1) { xs.add(node.x + node.width / 2); ys.add(node.y + node.height / 2); }
    }
    // Only the strip's lower edge adds a track; its sides would multiply the grid.
    for (const strip of scene.queryLabels(edge, region)) ys.add(strip.y + strip.height + padding);
    for (const node of scene.nodes.filter((n) => isContainer(n) && isRenderable(n) && relevant(n))) {
        const clearance = scene.policy.borderClearance + width / 2 + containerStrokeWidth(node) / 2;
        for (const delta of [-clearance, clearance]) {
            xs.add(node.x + delta); xs.add(node.x + node.width + delta);
            ys.add(node.y + delta); ys.add(node.y + node.height + delta);
        }
    }
    xs.add(region.x); xs.add(region.x + region.width); ys.add(region.y); ys.add(region.y + region.height);
    xs.add(scene.bounds.x - margin); xs.add(scene.bounds.x + scene.bounds.width + margin);
    ys.add(scene.bounds.y - margin); ys.add(scene.bounds.y + scene.bounds.height + margin);
    for (const path of reservations.paths()) {
        const other = scene.edgeById.get(path.edgeId)!;
        const spacing = requiredPitch(scene, edge, other);
        for (const p of path.points.filter((p) => relevant({ ...p, width: 0, height: 0 }))) for (const delta of [-spacing, 0, spacing]) { xs.add(p.x + delta); ys.add(p.y + delta); }
        for (const segment of segments(path.points, path.edgeId).filter((s) => relevant(segmentBounds(s)))) {
            for (const delta of [-spacing, 0, spacing]) {
                if (segment.horizontal) ys.add(segment.a.y + delta); else xs.add(segment.a.x + delta);
            }
        }
    }
    for (const endpoints of scene.reservations.endpoints.values()) for (const terminal of endpoints) {
        if ((outerExpansion > 1 || terminal.nodeId === edge.source || terminal.nodeId === edge.target) && relevant({ ...terminal.point, width: 0, height: 0 })) { xs.add(terminal.point.x); ys.add(terminal.point.y); }
    }
    const borders = scene.nodes.filter((n) => isContainer(n) && isRenderable(n) && containerStrokeWidth(n) > 0).flatMap((node) => segments([{ x: node.x, y: node.y }, { x: node.x + node.width, y: node.y }, { x: node.x + node.width, y: node.y + node.height }, { x: node.x, y: node.y + node.height }, { x: node.x, y: node.y }], node.id));
    const inflatedObstacles = new Map(obstacles.map((node) => [node.id, inflate(node, padding)]));
    const borderWidths = new Map(scene.nodes.filter((n) => isContainer(n)).map((node) => [node.id, containerStrokeWidth(node)]));
    const maxBorderWidth = Math.max(0, ...borderWidths.values());
    const borderIndex = new SpatialIndex<Segment>();
    for (const border of borders) borderIndex.add(segmentBounds(border), border);
    const clearCache = new Map<string, boolean>();
    const turnCache = new Map<string, boolean>();
    const crossingCache = new Map<string, number>();
    const segmentKey = (segment: Segment) => `${segment.horizontal ? "h" : "v"}:${segment.horizontal ? segment.a.y : segment.a.x}:${segment.horizontal ? Math.min(segment.a.x, segment.b.x) : Math.min(segment.a.y, segment.b.y)}:${segment.horizontal ? Math.max(segment.a.x, segment.b.x) : Math.max(segment.a.y, segment.b.y)}`;
    const calculateClear = (segment: Segment, accessNode?: string): boolean => {
        if (!reservations.clear(segment, edge.id)) return false;
        for (const obstacle of scene.queryObstacles(edge, inflate(segmentBounds(segment), padding))) if (obstacle.id !== accessNode && hitsRect(segment, inflatedObstacles.get(obstacle.id)!)) return false;
        for (const strip of scene.queryLabels(edge, inflate(segmentBounds(segment), padding))) if (hitsRect(segment, inflate(strip, padding))) return false;
        for (const border of borderIndex.query(inflate(segmentBounds(segment), scene.policy.borderClearance + width / 2 + maxBorderWidth / 2))) {
            if (segment.horizontal !== border.horizontal) continue;
            const axis = segment.horizontal ? "x" : "y"; const cross = segment.horizontal ? "y" : "x";
            if (overlap(segment.a[axis], segment.b[axis], border.a[axis], border.b[axis]) > EPS && Math.abs(segment.a[cross] - border.a[cross]) < scene.policy.borderClearance + width / 2 + (borderWidths.get(border.edgeId) ?? 0) / 2 - EPS) return false;
        }
        return true;
    };
    const destination = terminals[1]!;
    const lowerBoundObstacles = [...inflatedObstacles.values()];
    return {
        clearAccess: (segment, nodeId) => calculateClear(segment, nodeId),
        heuristic(point) {
            const dx = Math.abs(point.x - destination.x); const dy = Math.abs(point.y - destination.y);
            let lowerBound = dx + dy;
            for (const box of lowerBoundObstacles) {
                const right = box.x + box.width; const bottom = box.y + box.height;
                if ((point.x <= box.x && destination.x >= right) || (destination.x <= box.x && point.x >= right)) lowerBound = Math.max(lowerBound, dx + Math.min(Math.abs(point.y - box.y) + Math.abs(destination.y - box.y), Math.abs(point.y - bottom) + Math.abs(destination.y - bottom)));
                if ((point.y <= box.y && destination.y >= bottom) || (destination.y <= box.y && point.y >= bottom)) lowerBound = Math.max(lowerBound, dy + Math.min(Math.abs(point.x - box.x) + Math.abs(destination.x - box.x), Math.abs(point.x - right) + Math.abs(destination.x - right)));
            }
            return lowerBound;
        },
        minRun: pitch, xs: [...xs].sort((a, b) => a - b), ys: [...ys].sort((a, b) => a - b),
        turnAllowed(point) {
            const key = `${point.x}:${point.y}`;
            let value = turnCache.get(key);
            if (value === undefined) { value = reservations.turnAllowed(point, edge.id); turnCache.set(key, value); }
            return value;
        },
        cost(segment) {
            const key = segmentKey(segment); let value = crossingCache.get(key);
            if (value === undefined) { value = reservations.crossingCost(segment, edge.id); crossingCache.set(key, value); }
            return value;
        },
        clear(segment) {
            const key = segmentKey(segment); let value = clearCache.get(key);
            if (value === undefined) { value = calculateClear(segment); clearCache.set(key, value); }
            return value;
        },
    };
}
