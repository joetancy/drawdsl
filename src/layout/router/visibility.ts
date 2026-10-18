import type { AstEdge, Point } from "../../model.js";
import { isContainer, isRenderable } from "../../model.js";
import { edgeMetrics } from "../../render/edge-metrics.js";
import { EPS, hitsRect, inflate, overlap, segmentBounds, segments } from "./geometry.js";
import { LaneReservations } from "./lanes.js";
import { requiredPitch } from "./validate.js";
import type { Scene, Segment } from "./types.js";

export type VisibilityGraph = { minRun: number; xs: number[]; ys: number[]; clear(segment: Segment): boolean; turnAllowed(point: Point): boolean; cost(segment: Segment): number };

/** Lazy orthogonal grid: obstacle projections plus movable support and outer tracks. */
export function buildVisibility(scene: Scene, edge: AstEdge, terminals: readonly Point[], outerExpansion = 1, reservations = new LaneReservations(scene)): VisibilityGraph {
    const width = edgeMetrics(edge).width;
    const padding = scene.policy.obstacleClearance + width / 2;
    const pitch = Math.max(scene.config.edgeSpacing, width + scene.policy.minVisibleGap);
    const xs = new Set(terminals.map((p) => p.x)); const ys = new Set(terminals.map((p) => p.y));
    const obstacles = scene.obstacles(edge);
    for (const node of obstacles) {
        const box = inflate(node, padding);
        for (const delta of [0, pitch, 2 * pitch]) {
            xs.add(box.x - delta); xs.add(box.x + box.width + delta);
            ys.add(box.y - delta); ys.add(box.y + box.height + delta);
        }
        xs.add(node.x + node.width / 2); ys.add(node.y + node.height / 2);
    }
    for (const node of scene.nodes.filter((n) => isContainer(n) && isRenderable(n))) {
        const clearance = scene.policy.borderClearance + width / 2;
        for (const delta of [-clearance, clearance]) {
            xs.add(node.x + delta); xs.add(node.x + node.width + delta);
            ys.add(node.y + delta); ys.add(node.y + node.height + delta);
        }
    }
    const margin = Math.max(80, scene.policy.terminalRun + pitch) * outerExpansion;
    xs.add(scene.bounds.x - margin); xs.add(scene.bounds.x + scene.bounds.width + margin);
    ys.add(scene.bounds.y - margin); ys.add(scene.bounds.y + scene.bounds.height + margin);
    for (const path of reservations.paths()) {
        const other = scene.edgeById.get(path.edgeId)!;
        const spacing = requiredPitch(scene, edge, other);
        for (const p of path.points) for (const delta of [-spacing, 0, spacing]) { xs.add(p.x + delta); ys.add(p.y + delta); }
    }
    for (const endpoints of scene.reservations.endpoints.values()) for (const terminal of endpoints) {
        xs.add(terminal.point.x); ys.add(terminal.point.y);
    }
    const borders = scene.nodes.filter((n) => isContainer(n) && isRenderable(n)).flatMap((node) => segments([{ x: node.x, y: node.y }, { x: node.x + node.width, y: node.y }, { x: node.x + node.width, y: node.y + node.height }, { x: node.x, y: node.y + node.height }, { x: node.x, y: node.y }], node.id));
    return {
        minRun: pitch, xs: [...xs].sort((a, b) => a - b), ys: [...ys].sort((a, b) => a - b),
        turnAllowed: (point) => reservations.turnAllowed(point, edge.id),
        cost: (segment) => reservations.crossingCost(segment, edge.id),
        clear(segment) {
            if (!reservations.clear(segment, edge.id)) return false;
            for (const obstacle of scene.queryObstacles(edge, inflate(segmentBounds(segment), padding))) if (hitsRect(segment, inflate(obstacle, padding))) return false;
            for (const border of borders) {
                if (segment.horizontal !== border.horizontal) continue;
                const axis = segment.horizontal ? "x" : "y"; const cross = segment.horizontal ? "y" : "x";
                if (overlap(segment.a[axis], segment.b[axis], border.a[axis], border.b[axis]) > EPS && Math.abs(segment.a[cross] - border.a[cross]) < scene.policy.borderClearance + width / 2 - EPS) return false;
            }
            return true;
        },
    };
}
