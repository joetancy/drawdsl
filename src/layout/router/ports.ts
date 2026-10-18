import type { AstEdge, NodeSide, Point } from "../../model.js";
import { edgeMetrics } from "../../render/edge-metrics.js";
import type { Endpoint, Scene, SceneNode } from "./types.js";

export const SIDE_VECTOR: Record<NodeSide, Point> = { right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };
export const vertical = (side: NodeSide): boolean => side === "top" || side === "bottom";
export function sideLength(node: SceneNode, side: NodeSide): number { return vertical(side) ? node.width : node.height; }
export function sidePoint(node: SceneNode, side: NodeSide, offset: number): Point {
    return { x: node.x + (vertical(side) ? offset : side === "right" ? node.width : 0), y: node.y + (vertical(side) ? side === "bottom" ? node.height : 0 : offset) };
}

/** Pack stroke/marker footprints together; return undefined for proven capacity failure. */
export function packSide(scene: Scene, length: number, footprints: readonly number[]): number[] | undefined {
    if (!footprints.length) return [];
    const offsets = [0];
    for (let i = 1; i < footprints.length; i++) offsets.push(offsets.at(-1)! + Math.max(scene.config.edgeSpacing, (footprints[i - 1]! + footprints[i]!) / 2 + scene.policy.minVisibleGap));
    const used = footprints[0]! / 2 + offsets.at(-1)! + footprints.at(-1)! / 2;
    if (used + 2 * scene.policy.cornerClearance > length + scene.policy.epsilon) return undefined;
    const origin = (length - used) / 2 + footprints[0]! / 2;
    return offsets.map((offset) => origin + offset);
}

export function endpoint(scene: Scene, edge: AstEdge, source: boolean, side: NodeSide, offset: number): Endpoint {
    const nodeId = source ? edge.source : edge.target;
    const node = scene.byId.get(nodeId)!;
    const metrics = edgeMetrics(edge);
    return { edgeId: edge.id, nodeId, source, side, point: sidePoint(node, side, offset), footprint: source ? metrics.sourceFootprint : metrics.targetFootprint };
}
export function escape(scene: Scene, terminal: Endpoint): Point {
    const vector = SIDE_VECTOR[terminal.side];
    return { x: terminal.point.x + vector.x * scene.policy.terminalRun, y: terminal.point.y + vector.y * scene.policy.terminalRun };
}

export function sideCandidates(scene: Scene, edge: AstEdge): { source: NodeSide; target: NodeSide; penalty: number }[] {
    const source = scene.byId.get(edge.source)!; const target = scene.byId.get(edge.target)!;
    const right = source.x + source.width / 2 <= target.x + target.width / 2;
    const sources: NodeSide[] = edge.sourceSide ? [edge.sourceSide] : right ? ["right", "left", "bottom", "top"] : ["left", "right", "bottom", "top"];
    const targets: NodeSide[] = edge.targetSide ? [edge.targetSide] : right ? ["left", "right", "top", "bottom"] : ["right", "left", "top", "bottom"];
    return sources.flatMap((a) => targets.map((b) => ({ source: a, target: b, penalty: Number(!edge.sourceSide && vertical(a)) + Number(!edge.targetSide && vertical(b)) }))).sort((a, b) => a.penalty - b.penalty);
}

export function singleEdgeTerminals(scene: Scene, edge: AstEdge, sourceSide: NodeSide, targetSide: NodeSide): [Endpoint, Endpoint] | undefined {
    const a = scene.byId.get(edge.source); const b = scene.byId.get(edge.target);
    if (!a || !b) return undefined;
    const metrics = edgeMetrics(edge);
    if (a.id === b.id && sourceSide === targetSide) {
        const offsets = packSide(scene, sideLength(a, sourceSide), [metrics.sourceFootprint, metrics.targetFootprint]);
        return offsets ? [endpoint(scene, edge, true, sourceSide, offsets[0]!), endpoint(scene, edge, false, targetSide, offsets[1]!)] : undefined;
    }
    const source = packSide(scene, sideLength(a, sourceSide), [metrics.sourceFootprint]);
    const target = packSide(scene, sideLength(b, targetSide), [metrics.targetFootprint]);
    return source && target ? [endpoint(scene, edge, true, sourceSide, source[0]!), endpoint(scene, edge, false, targetSide, target[0]!)] : undefined;
}
