import type { AstEdge, FlatLayoutNode } from "../../model.js";
import { isContainer, isRenderable } from "../../model.js";
import { DEFAULT_LABEL_METRICS } from "../../render/node-metrics.js";
import type { LayoutConfig } from "../../config.js";
import { SpatialIndex } from "./geometry.js";
import { ROUTING_POLICY, type Policy, type Rect, type Scene } from "./types.js";

/** Icons draw their label below the box; this is the strip under it that other edges must avoid. */
function labelStrip(node: FlatLayoutNode): (Rect & { id: string }) | undefined {
    if (isContainer(node) || node.definition.role !== "resource" || !isRenderable(node)) return undefined;
    const text = node.symbol.namespace === "core" && node.symbol.name === "image" ? node.displayLabel ?? "" : node.label;
    if (!text) return undefined;
    const lines = text.split("\n");
    const { charWidth, lineHeight, gap, padding } = DEFAULT_LABEL_METRICS;
    const width = Math.max(node.width, Math.max(...lines.map((line) => line.length)) * charWidth + padding);
    return { id: node.id, x: node.x + node.width / 2 - width / 2, y: node.y + node.height, width, height: gap + lines.length * lineHeight };
}

export function createScene(inputNodes: readonly FlatLayoutNode[], inputEdges: readonly AstEdge[], config: LayoutConfig, policy: Readonly<Policy> = ROUTING_POLICY): Scene {
    policy = Object.freeze({ ...policy, terminalRun: config.edgeEndpointClearance });
    const nodes = [...inputNodes].sort((a, b) => a.declarationOrder - b.declarationOrder || a.id.localeCompare(b.id)).map((node) => Object.freeze({ ...node }));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const edges = [...inputEdges].sort((a, b) => a.declarationOrder - b.declarationOrder || a.id.localeCompare(b.id)).map((edge) => Object.freeze({ ...edge }));
    const obstacleViews: Scene["obstacleViews"] = new Map();
    const ancestors = (id: string): Set<string> => {
        const result = new Set<string>();
        for (let node = byId.get(id); node; node = node.parentId ? byId.get(node.parentId) : undefined) {
            if (result.has(node.id)) throw new Error(`Cyclic node hierarchy at ${node.id}`);
            result.add(node.id);
        }
        return result;
    };
    const indexes = new Map<string, SpatialIndex<Scene["nodes"][number]>>();
    const edgeViews = new Map<string, readonly Scene["nodes"][number][]>();
    const edgeIndexes = new Map<string, SpatialIndex<Scene["nodes"][number]>>();
    const strips = new SpatialIndex<Rect & { id: string }>();
    for (const strip of nodes.flatMap((node) => labelStrip(node) ?? [])) strips.add(strip, strip);
    const obstacleIds = new Map<string, ReadonlySet<string>>();
    const x = Math.min(0, ...nodes.map((node) => node.x));
    const y = Math.min(0, ...nodes.map((node) => node.y));
    return {
        nodes, byId, edges, edgeById: new Map(edges.map((edge) => [edge.id, edge])), config: Object.freeze({ ...config }), policy,
        bounds: { x, y, width: Math.max(x, ...nodes.map((node) => node.x + node.width)) - x, height: Math.max(y, ...nodes.map((node) => node.y + node.height)) - y },
        obstacleViews, reservations: { paths: new Map(), endpoints: new Map() },
        queryObstacles(edge, rect) {
            let index = edgeIndexes.get(edge.id);
            if (!index) {
                const view = this.obstacles(edge);
                const key = view.map((node) => node.id).join("\u0000");
                index = indexes.get(key);
                if (!index) {
                    index = new SpatialIndex();
                    for (const node of view) index.add(node, node);
                    indexes.set(key, index);
                }
                edgeIndexes.set(edge.id, index);
            }
            return index.query(rect);
        },
        queryLabels(edge, rect) {
            let ids = obstacleIds.get(edge.id);
            if (!ids) { ids = new Set(this.obstacles(edge).map((node) => node.id)); obstacleIds.set(edge.id, ids); }
            return strips.query(rect).filter((strip) => strip.id !== edge.source && strip.id !== edge.target && ids!.has(strip.id));
        },
        obstacles(edge) {
            const cached = edgeViews.get(edge.id);
            if (cached) return cached;
            const traversable = new Set([...ancestors(edge.source), ...ancestors(edge.target)]);
            const key = [...traversable].sort().join("\u0000");
            let result = obstacleViews.get(key);
            if (!result) {
                const blocking = new Set(nodes.filter((node) => isContainer(node) && isRenderable(node) && !traversable.has(node.id)).map((node) => node.id));
                result = Object.freeze(nodes.filter((node) => {
                    if (!isRenderable(node)) return false;
                    if (node.id === edge.source || node.id === edge.target) return true;
                    if (isContainer(node)) return blocking.has(node.id);
                    for (let parent = node.parentId; parent; parent = byId.get(parent)?.parentId) if (blocking.has(parent)) return false;
                    return true;
                }));
                obstacleViews.set(key, result);
            }
            edgeViews.set(edge.id, result);
            return result;
        },
    };
}
