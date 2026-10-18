import type { AstEdge } from "../../model.js";
import { edgeMetrics } from "../../render/edge-metrics.js";
import { distance, hitsRect, inflate, segmentBounds, segmentDistance, segments, SpatialIndex } from "./geometry.js";
import { escape } from "./ports.js";
import { markerEnvelope, requiredPitch, validatePaths } from "./validate.js";
import type { Endpoint, Scene } from "./types.js";

export type AccessConflict = { terminals: Endpoint[]; reason: string };

/** Detect fixed terminal conflicts before committing expensive path searches. */
export function accessConflicts(scene: Scene, terminals: ReadonlyMap<string, [Endpoint, Endpoint]>): AccessConflict[] {
    const result: AccessConflict[] = [];
    const all = scene.edges.flatMap((edge) => terminals.get(edge.id)!);
    const maxPitch = Math.max(scene.config.edgeSpacing, ...scene.edges.map((edge) => (edge.width ?? 1) + scene.policy.minVisibleGap));
    const direct = new Set<string>();
    for (const edge of scene.edges) {
        const [a, b] = terminals.get(edge.id)!;
        if ((a.point.x === b.point.x || a.point.y === b.point.y) && !validatePaths(scene, [{ edgeId: edge.id, sourceSide: a.side, targetSide: b.side, points: [a.point, b.point] }], false).length) direct.add(edge.id);
    }
    const access = (terminal: Endpoint) => {
        const pair = terminals.get(terminal.edgeId)!;
        const other = terminal.source ? pair[1] : pair[0];
        return segments([terminal.point, direct.has(terminal.edgeId) && distance(terminal.point, other.point) < scene.policy.terminalRun ? other.point : escape(scene, terminal)], terminal.edgeId)[0]!;
    };
    const parts = all.map(access);
    const index = new SpatialIndex<number>();
    parts.forEach((part, i) => index.add(segmentBounds(part), i));
    for (let i = 0; i < all.length; i++) {
        const terminal = all[i]!; const edge = scene.edgeById.get(terminal.edgeId)!; const part = parts[i]!;
        if (!direct.has(edge.id) && scene.queryObstacles(edge, inflate(segmentBounds(part), scene.policy.obstacleClearance + (edge.width ?? 1) / 2)).some((node) => node.id !== terminal.nodeId && hitsRect(part, inflate(node, scene.policy.obstacleClearance + (edge.width ?? 1) / 2)))) result.push({ terminals: [terminal], reason: "terminal obstacle" });
        for (const j of index.query(inflate(segmentBounds(part), maxPitch))) {
            if (j <= i || all[j]!.edgeId === terminal.edgeId) continue;
            const other = all[j]!; const otherPart = parts[j]!;
            if (part.horizontal === otherPart.horizontal && segmentDistance(part, otherPart) < requiredPitch(scene, edge, scene.edgeById.get(other.edgeId)!) - scene.policy.epsilon) result.push({ terminals: [terminal, other], reason: "terminal pitch" });
        }
    }
    const markerIndex = new SpatialIndex<{ terminal: Endpoint; rect: ReturnType<typeof markerEnvelope> }>();
    for (const terminal of all) {
        const metrics = edgeMetrics(scene.edgeById.get(terminal.edgeId)!);
        if (terminal.source ? metrics.sourceMarked : metrics.targetMarked) { const rect = markerEnvelope(terminal, metrics.markerLength); markerIndex.add(rect, { terminal, rect }); }
    }
    for (let i = 0; i < all.length; i++) {
        const terminal = all[i]!; const padding = scene.policy.minVisibleGap + (scene.edgeById.get(terminal.edgeId)!.width ?? 1) / 2;
        for (const marker of markerIndex.query(inflate(segmentBounds(parts[i]!), padding))) if (marker.terminal.edgeId !== terminal.edgeId && hitsRect(parts[i]!, inflate(marker.rect, padding))) result.push({ terminals: [terminal, marker.terminal], reason: "terminal marker" });
    }
    return result;
}

export function automaticEndpoint(edge: AstEdge, endpoint: Endpoint): boolean { return !(endpoint.source ? edge.sourceSide : edge.targetSide); }
