import { isRenderable, type FlatLayoutNode, type Point } from "../../model.js";
import { ROUTED_GEOMETRY_PRECISION, type GeometryPrecision } from "../../render/geometry-policy.js";
import { createScene } from "./scene.js";
import type { CompletePath, Scene } from "./types.js";

/** Reconstruct exactly the coordinates emitted by drawio.ts, including nesting. */
export function serializedGeometry(scene: Scene, paths: readonly CompletePath[], precision: GeometryPrecision = ROUTED_GEOMETRY_PRECISION): { scene: Scene; paths: CompletePath[] } {
    const coordinate = (value: number): number => Number(value.toFixed(precision.coordinateDigits));
    const converted = new Map<string, FlatLayoutNode>();
    const convert = (node: FlatLayoutNode): FlatLayoutNode => {
        const cached = converted.get(node.id);
        if (cached) return cached;
        let parent = node.parentId ? scene.byId.get(node.parentId) : undefined;
        while (parent && !isRenderable(parent)) parent = parent.parentId ? scene.byId.get(parent.parentId) : undefined;
        const effectiveParent = parent ? convert(parent) : undefined;
        const effective = { ...node, x: coordinate(node.x - (parent?.x ?? 0)) + (effectiveParent?.x ?? 0), y: coordinate(node.y - (parent?.y ?? 0)) + (effectiveParent?.y ?? 0), width: coordinate(node.width), height: coordinate(node.height) };
        converted.set(node.id, effective);
        return effective;
    };
    const nodes = scene.nodes.map(convert);
    const attachment = (point: Point, id: string): Point => {
        const before = scene.byId.get(id)!; const after = converted.get(id)!;
        return { x: after.x + after.width / 2 + coordinate(point.x - before.x - before.width / 2), y: after.y + after.height / 2 + coordinate(point.y - before.y - before.height / 2) };
    };
    return {
        scene: createScene(nodes, scene.edges, scene.config, scene.policy),
        paths: paths.map((path) => {
            const edge = scene.edgeById.get(path.edgeId)!;
            if (path.points.length < 2) return { ...path, points: [...path.points] };
            return { ...path, points: [attachment(path.points[0]!, edge.source), ...path.points.slice(1, -1).map((p) => ({ x: coordinate(p.x), y: coordinate(p.y) })), attachment(path.points.at(-1)!, edge.target)] };
        }),
    };
}
