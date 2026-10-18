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

export type SideChoice = { source: NodeSide; target: NodeSide };
export type Allocation = { ok: true; terminals: Map<string, [Endpoint, Endpoint]> } | { ok: false; edgeId: string; reason: string; proven: boolean };

/** All incident endpoints, including loops, share one side-capacity calculation. */
export function allocatePorts(scene: Scene, choices: ReadonlyMap<string, SideChoice>, reverseOrder = false, slotVariant = 0): Allocation {
    const groups = new Map<string, { edge: AstEdge; source: boolean; side: NodeSide; footprint: number; remote: number }[]>();
    for (const edge of scene.edges) {
        const choice = choices.get(edge.id)!;
        for (const source of [true, false]) {
            const id = source ? edge.source : edge.target; const side = source ? choice.source : choice.target;
            const remote = scene.byId.get(source ? edge.target : edge.source)!;
            const metrics = edgeMetrics(edge);
            const key = `${id}\u0000${side}`;
            const group = groups.get(key) ?? [];
            group.push({ edge, source, side, footprint: source ? metrics.sourceFootprint : metrics.targetFootprint, remote: vertical(side) ? remote.x + remote.width / 2 : remote.y + remote.height / 2 });
            groups.set(key, group);
        }
    }
    const assigned = new Map<string, Endpoint[]>();
    const pending = new Map<string, Endpoint[]>();
    for (const [key, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
        group.sort((a, b) => (reverseOrder ? -1 : 1) * (a.remote - b.remote || a.edge.declarationOrder - b.edge.declarationOrder || a.edge.id.localeCompare(b.edge.id) || Number(b.source) - Number(a.source)));
        const first = group[0]!; const id = first.source ? first.edge.source : first.edge.target;
        const positions = packSide(scene, sideLength(scene.byId.get(id)!, first.side), group.map((entry) => entry.footprint));
        if (!positions) return { ok: false, edgeId: first.edge.id, reason: `Insufficient terminal capacity on ${id}:${first.side} for ${group.length} incident endpoints`, proven: group.every((entry) => (entry.source ? entry.edge.sourceSide : entry.edge.targetSide) === entry.side) };
        if (slotVariant) {
            const length = sideLength(scene.byId.get(id)!, first.side);
            const lower = scene.policy.cornerClearance + group[0]!.footprint / 2 - positions[0]!;
            const upper = length - scene.policy.cornerClearance - group.at(-1)!.footprint / 2 - positions.at(-1)!;
            const sign = slotVariant <= 2 ? (first.edge.declarationOrder % 2 ? 1 : -1) * (slotVariant === 2 ? -1 : 1) : [...key].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 2 ? 1 : -1;
            const shift = Math.max(lower, Math.min(upper, sign * scene.config.edgeSpacing));
            for (let i = 0; i < positions.length; i++) positions[i]! += shift;
        }
        const endpoints = group.map((entry, i) => endpoint(scene, entry.edge, entry.source, entry.side, positions[i]!));
        pending.set(key, endpoints);
        for (const terminal of endpoints) { const pair = assigned.get(terminal.edgeId) ?? []; pair[terminal.source ? 0 : 1] = terminal; assigned.set(terminal.edgeId, pair); }
    }
    scene.reservations.endpoints.clear();
    for (const [key, endpoints] of pending) scene.reservations.endpoints.set(key, endpoints);
    return { ok: true, terminals: new Map([...assigned].map(([id, pair]) => [id, pair as [Endpoint, Endpoint]])) };
}
