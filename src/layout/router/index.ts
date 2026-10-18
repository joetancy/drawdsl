import type { AstEdge, FlatLayoutNode } from "../../model.js";
import type { LayoutConfig } from "../../config.js";
import { createScene } from "./scene.js";
import { routeSingle } from "./single.js";
import { Work, WorkStopped } from "./search.js";
import { emptyStats, type Outcome, type RoutingOptions } from "./types.js";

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

/** One complete routing pipeline with deterministic work and failure outcomes. */
export async function routeScene(nodes: readonly FlatLayoutNode[], edges: readonly AstEdge[], config: LayoutConfig, options: RoutingOptions = {}): Promise<Outcome> {
    const { planScene } = await import("./planner.js");
    const scene = createScene(nodes, edges, config); const stats = emptyStats();
    try { return await planScene(scene, new Work(scene, stats, options)); } catch (error) {
        if (error instanceof WorkStopped) return { kind: error.kind, reason: error.message, edgeId: error.edgeId, stats };
        throw error;
    } finally { options.onStats?.(stats); }
}
