import { edgeMetrics } from "../../render/edge-metrics.js";
import { distance, intersection, segments } from "./geometry.js";
import { vertical } from "./ports.js";
import type { CompletePath, Scene } from "./types.js";

export function solutionScore(scene: Scene, paths: readonly CompletePath[]): readonly number[] {
    let verticalEndpoints = 0; let crossings = 0; let bends = 0; let length = 0;
    const parts = paths.flatMap((path) => {
        const edge = scene.edgeById.get(path.edgeId)!;
        verticalEndpoints += Number(!edge.sourceSide && vertical(path.sourceSide)) + Number(!edge.targetSide && vertical(path.targetSide));
        bends += Math.max(0, path.points.length - 2);
        for (let i = 1; i < path.points.length; i++) length += distance(path.points[i - 1]!, path.points[i]!);
        return segments(path.points, path.edgeId);
    });
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (parts[i]!.edgeId !== parts[j]!.edgeId && intersection(parts[i]!, parts[j]!)) crossings++;
    return [verticalEndpoints, crossings, bends, length];
}
export function better(a: readonly number[], b: readonly number[]): boolean {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
    return false;
}
export function constrainedOrder(scene: Scene) {
    const degrees = new Map<string, number>();
    for (const edge of scene.edges) for (const id of [edge.source, edge.target]) degrees.set(id, (degrees.get(id) ?? 0) + 1);
    return [...scene.edges].sort((a, b) => {
        const fixed = (edge: typeof a) => Number(!!edge.sourceSide) + Number(!!edge.targetSide);
        const demand = (edge: typeof a) => Math.max(degrees.get(edge.source) ?? 0, degrees.get(edge.target) ?? 0) * edgeMetrics(edge).width;
        return fixed(b) - fixed(a) || demand(b) - demand(a) || a.declarationOrder - b.declarationOrder || a.id.localeCompare(b.id);
    });
}
