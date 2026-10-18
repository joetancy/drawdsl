import type { AstEdge } from "../../model.js";
import { distance, segments, simplify } from "./geometry.js";
import { escape, vertical } from "./ports.js";
import { buildVisibility } from "./visibility.js";
import { requiredPitch } from "./validate.js";
import type { LaneReservations } from "./lanes.js";
import type { Work } from "./search.js";
import type { CompletePath, Endpoint, Scene } from "./types.js";

/** Try nearby passages before whole-diagram outside tracks, with independent stem lanes. */
export async function routeOuter(scene: Scene, edge: AstEdge, source: Endpoint, target: Endpoint, work: Work, reservations: LaneReservations): Promise<CompletePath | undefined> {
    if (vertical(source.side) || vertical(target.side)) return undefined;
    const sourceParent = scene.byId.get(edge.source)?.parentId;
    if (sourceParent !== undefined && sourceParent === scene.byId.get(edge.target)?.parentId) return undefined;
    await work.checkpoint(scene.nodes.length);
    const start = escape(scene, source); const end = escape(scene, target);
    const graph = buildVisibility(scene, edge, [start, end], 1, reservations);
    work.stats.graphExpansions++;
    const pitch = Math.max(scene.config.edgeSpacing, ...scene.edges.map((other) => requiredPitch(scene, edge, other)));
    const margin = Math.max(2 * scene.policy.terminalRun, scene.policy.obstacleClearance + (edge.width ?? 1) / 2 + pitch);
    const localLevels = [...new Set([source.point.y, target.point.y, ...graph.ys.filter((y) => y >= Math.min(source.point.y, target.point.y) - margin && y <= Math.max(source.point.y, target.point.y) + margin)])];
    const levels = [...localLevels, ...Array.from({ length: Math.min(scene.policy.maxOuterTracks, reservations.paths().length + 2) }, (_, i) => [scene.bounds.y - margin - i * pitch, scene.bounds.y + scene.bounds.height + margin + i * pitch]).flat()].sort((a, b) => Math.abs(source.point.y - a) + Math.abs(target.point.y - a) - Math.abs(source.point.y - b) - Math.abs(target.point.y - b) || a - b);
    const sourceXs = [0, 1, 2].map((i) => start.x + (source.side === "right" ? 1 : -1) * i * pitch);
    const targetXs = [0, 1, 2].map((i) => end.x + (target.side === "right" ? 1 : -1) * i * pitch);
    const stemCache = new Map<string, boolean>();
    const terminalClear = (terminal: Endpoint, x: number) => {
        const part = segments([terminal.point, { x, y: terminal.point.y }], edge.id)[0]!;
        return graph.clearAccess(part, terminal.nodeId) && graph.turnAllowed(part.b);
    };
    const stemClear = (terminal: Endpoint, x: number, y: number) => {
        const base = y < scene.bounds.y ? scene.bounds.y - margin : y > scene.bounds.y + scene.bounds.height ? scene.bounds.y + scene.bounds.height + margin : y;
        const key = `${terminal.source}:${x}:${base}`;
        let value = stemCache.get(key);
        if (value === undefined) {
            value = terminalClear(terminal, x) && graph.clear(segments([{ x, y: terminal.point.y }, { x, y: base }], edge.id)[0]!);
            stemCache.set(key, value);
        }
        return value;
    };
    for (const y of levels) {
        for (const sx of sourceXs) {
            if (!stemClear(source, sx, y)) continue;
            for (const tx of targetXs) {
                if (Math.abs(sx - tx) < pitch || !stemClear(target, tx, y)) continue;
                await work.checkpoint();
                const points = simplify([source.point, { x: sx, y: source.point.y }, { x: sx, y }, { x: tx, y }, { x: tx, y: target.point.y }, target.point]);
                const parts = segments(points, edge.id);
                work.stats.graphVertices += points.length; work.stats.graphArcs += parts.length;
                if (distance(source.point, points[1]!) < scene.policy.terminalRun || distance(target.point, points.at(-2)!) < scene.policy.terminalRun) continue;
                if (!parts.every((part, i) => i === 0 ? graph.clearAccess(part, source.nodeId) : i === parts.length - 1 ? graph.clearAccess(part, target.nodeId) : graph.clear(part))) continue;
                if (!points.slice(1, -1).every((point) => graph.turnAllowed(point))) continue;
                const path = { edgeId: edge.id, sourceSide: source.side, targetSide: target.side, points };
                if (reservations.valid(path)) return path;
            }
        }
    }
    return undefined;
}
