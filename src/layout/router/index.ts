import type { AstEdge, FlatLayoutNode } from "../../model.js";
import { CONNECTIONS_LAYER_ID } from "../../model.js";
import type { LayoutConfig } from "../../config.js";
import { createScene } from "./scene.js";
import { routeSingle } from "./single.js";
import { Work, WorkStopped } from "./search.js";
import { emptyStats, type CompletePath, type Outcome, type RoutingOptions } from "./types.js";

/** Direct single-edge harness for search and geometry tests. */
export async function routeSingleEdge(nodes: readonly FlatLayoutNode[], edge: AstEdge, config: LayoutConfig, options: RoutingOptions = {}): Promise<Outcome> {
    const stats = emptyStats();
    const scene = createScene(nodes, [edge], config);
    try {
        const path = await routeSingle(scene, edge, new Work(scene, stats, options));
        return path ? { kind: "ok", paths: [path], stats } : { kind: "search-exhausted", edgeId: edge.id, reason: "No validated route found among the explored side, slot and outer-track alternatives", stats };
    } catch (error) {
        if (error instanceof WorkStopped) return { kind: error.kind, edgeId: edge.id, reason: error.message, stats };
        throw error;
    } finally { options.onStats?.(stats); }
}

/** Global allocation harness for slot and lane tests. */
export async function routeAllocated(nodes: readonly FlatLayoutNode[], edges: readonly AstEdge[], config: LayoutConfig, options: RoutingOptions = {}): Promise<Outcome> {
    const { initialChoices, planAllocated } = await import("./planner.js");
    const scene = createScene(nodes, edges, config); const stats = emptyStats();
    try { return await planAllocated(scene, initialChoices(scene), new Work(scene, stats, options)); } catch (error) {
        if (error instanceof WorkStopped) return { kind: error.kind, reason: error.message, edgeId: error.edgeId, stats };
        throw error;
    } finally { options.onStats?.(stats); }
}

/** Independent connection layers share placement and a total work budget, not ports or lanes. */
export async function routeScene(nodes: readonly FlatLayoutNode[], edges: readonly AstEdge[], config: LayoutConfig, options: RoutingOptions = {}): Promise<Outcome> {
    const { planScene } = await import("./planner.js");
    const scene = createScene(nodes, edges, config); const stats = emptyStats();
    const layers = new Map<string, AstEdge[]>();
    for (const edge of scene.edges) {
        const id = edge.layerId ?? CONNECTIONS_LAYER_ID;
        const group = layers.get(id) ?? []; group.push(edge); layers.set(id, group);
    }
    if (!layers.size) layers.set(CONNECTIONS_LAYER_ID, []);
    const paths = new Map<string, CompletePath>();
    try {
        for (const [id, group] of layers) {
            const layer = createScene(scene.nodes, group, config);
            const previousFallbacks = stats.verticalFallbacks; const previousRounds = stats.repairRounds;
            stats.verticalFallbacks = []; stats.repairRounds = 0;
            const outcome = await planScene(layer, new Work(layer, stats, options));
            stats.verticalFallbacks = [...previousFallbacks, ...stats.verticalFallbacks];
            stats.repairRounds = Math.max(previousRounds, stats.repairRounds);
            if (outcome.kind !== "ok") return { ...outcome, reason: `Layer ${id}: ${outcome.reason}`, stats };
            for (const path of outcome.paths) paths.set(path.edgeId, path);
        }
        return { kind: "ok", paths: scene.edges.map((edge) => paths.get(edge.id)!), stats };
    } catch (error) {
        if (error instanceof WorkStopped) return { kind: error.kind, reason: error.message, edgeId: error.edgeId, stats };
        throw error;
    } finally { options.onStats?.(stats); }
}
