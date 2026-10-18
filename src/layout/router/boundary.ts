import type { FlatLayoutNode, AstEdge, RoutedEdge } from "../../model.js";
import { DslError } from "../../model.js";
import type { LayoutConfig } from "../../config.js";
import { ROUTED_GEOMETRY_PRECISION } from "../../render/geometry-policy.js";
import { routeScene } from "./index.js";
import { createScene } from "./scene.js";
import { serializedGeometry } from "./serialization.js";
import { validatePaths } from "./validate.js";
import type { RoutingOptions } from "./types.js";

/** Complete validated routing pipeline; failures include source context. */
export async function routeDiagram(nodes: readonly FlatLayoutNode[], edges: readonly AstEdge[], config: LayoutConfig, options: RoutingOptions = {}): Promise<RoutedEdge[]> {
    const fail = (reason: string, edgeId?: string): never => {
        const edge = edges.find((edge) => edge.id === edgeId);
        throw new DslError(`${edge?.line ? `Line ${edge.line}: ` : ""}Routing ${edgeId ? `edge ${edgeId}: ` : ""}${reason}`, edge?.line);
    };
    const nodeIds = new Set(nodes.map((node) => node.id));
    for (const edge of edges) if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return fail("missing routing endpoint", edge.id);
    const outcome = await routeScene(nodes, edges, config, options);
    if (outcome.kind !== "ok") return fail(`${outcome.kind}: ${outcome.reason}`, outcome.edgeId);
    const scene = createScene(nodes, edges, config);
    const effective = serializedGeometry(scene, outcome.paths, ROUTED_GEOMETRY_PRECISION);
    const diagnostics = validatePaths(effective.scene, effective.paths);
    if (diagnostics.length) return fail(`invalid: ${diagnostics[0]!.reason}`, diagnostics[0]!.edgeId);
    const byId = new Map(outcome.paths.map((path) => [path.edgeId, path]));
    return edges.map((edge) => {
        const path = byId.get(edge.id);
        if (!path || path.points.length < 2) return fail("missing explicit route geometry", edge.id);
        return { ...edge, sourcePoint: path.points[0], targetPoint: path.points.at(-1), points: path.points.slice(1, -1).map((p) => ({ ...p })) };
    });
}

