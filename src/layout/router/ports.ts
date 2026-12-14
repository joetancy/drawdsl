import type { AstEdge, NodeSide, Point } from "../../model.js";
import { distance, inflate, segmentBounds, segmentDistance, segments, SpatialIndex } from "./geometry.js";
import { requiredPitch } from "./validate.js";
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

export function sideCandidates(scene: Scene, edge: AstEdge): { source: NodeSide; target: NodeSide }[] {
    const source = scene.byId.get(edge.source)!; const target = scene.byId.get(edge.target)!;
    const right = source.x + source.width / 2 <= target.x + target.width / 2;
    const sources: NodeSide[] = edge.sourceSide ? [edge.sourceSide] : right ? ["right", "left", "bottom", "top"] : ["left", "right", "bottom", "top"];
    const targets: NodeSide[] = edge.targetSide ? [edge.targetSide] : right ? ["left", "right", "top", "bottom"] : ["right", "left", "top", "bottom"];
    const pairs = sources.flatMap((a) => targets.map((b) => ({ source: a, target: b })));
    // Vertically stacked nodes: face each other or use the same side (a C-route); mixed sides wrap around a node.
    const stacked = source.id !== target.id && source.x < target.x + target.width && target.x < source.x + source.width;
    const facing = (a: NodeSide, b: NodeSide) => a === b || (a === "bottom" && b === "top" && source.y < target.y) || (a === "top" && b === "bottom" && source.y > target.y);
    const kept = stacked ? pairs.filter((pair) => facing(pair.source, pair.target)) : pairs;
    return kept.length ? kept : pairs;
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

type PortDemand = { edge: AstEdge; source: boolean; side: NodeSide; footprint: number; remote: number };
function groupPorts(scene: Scene, choices: ReadonlyMap<string, SideChoice>): Map<string, PortDemand[]> {
    const groups = new Map<string, PortDemand[]>();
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
    return groups;
}
const portOrder = (a: PortDemand, b: PortDemand): number => a.remote - b.remote || a.edge.declarationOrder - b.edge.declarationOrder || a.edge.id.localeCompare(b.edge.id) || Number(b.source) - Number(a.source);

/** Marker-aware capacity pressure uses the same endpoint order as allocation. */
export function portCapacityConflicts(scene: Scene, choices: ReadonlyMap<string, SideChoice>) {
    return [...groupPorts(scene, choices)].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, group]) => {
        group.sort(portOrder);
        const first = group[0]!; const nodeId = first.source ? first.edge.source : first.edge.target;
        const length = sideLength(scene.byId.get(nodeId)!, first.side);
        const required = 2 * scene.policy.cornerClearance + first.footprint / 2 + group.at(-1)!.footprint / 2
            + group.slice(1).reduce((sum, endpoint, i) => sum + Math.max(scene.config.edgeSpacing, (group[i]!.footprint + endpoint.footprint) / 2 + scene.policy.minVisibleGap), 0);
        return required > length + scene.policy.epsilon ? [{ nodeId, side: first.side, excess: required - length, endpoints: group }] : [];
    });
}

/** All incident endpoints, including loops, share one side-capacity calculation. */
export function allocatePorts(scene: Scene, choices: ReadonlyMap<string, SideChoice>, reverseOrder = false, slotVariant = 0): Allocation {
    const groups = groupPorts(scene, choices);
    const incident = new Map<string, PortDemand[]>();
    for (const group of groups.values()) {
        const first = group[0]!; const id = first.source ? first.edge.source : first.edge.target;
        incident.set(id, [...(incident.get(id) ?? []), ...group]);
    }
    const impossible: string[] = []; let impossibleEdgeId: string | undefined;
    for (const [id, endpoints] of incident) {
        const node = scene.byId.get(id)!;
        // An optimistic bound: pretend every endpoint has the smallest footprint.
        // If even these slots cannot fit, no side assignment can fix the node.
        const footprint = Math.min(...endpoints.map((entry) => entry.footprint));
        const pitch = Math.max(scene.config.edgeSpacing, footprint + scene.policy.minVisibleGap);
        const slots = (length: number) => Math.max(0, 1 + Math.floor((length - 2 * scene.policy.cornerClearance - footprint + scene.policy.epsilon) / pitch));
        const capacity = 2 * slots(node.width) + 2 * slots(node.height);
        const demand = endpoints.reduce((sum, entry) => sum + entry.footprint + scene.policy.minVisibleGap, 0);
        const available = 2 * Math.max(0, node.width - 2 * scene.policy.cornerClearance + scene.policy.minVisibleGap) + 2 * Math.max(0, node.height - 2 * scene.policy.cornerClearance + scene.policy.minVisibleGap);
        if (endpoints.length <= capacity && demand <= available + 4 * scene.policy.epsilon) continue;
        impossibleEdgeId ??= endpoints[0]!.edge.id;
        const limit = endpoints.length > capacity ? `capacity of at most ${capacity}` : "marker/clearance capacity";
        impossible.push(`${id}: ${endpoints.length} incident endpoints exceed ${limit} across all four sides (${node.width}x${node.height}, edge-spacing ${scene.config.edgeSpacing})`);
    }
    if (impossible.length) return { ok: false, edgeId: impossibleEdgeId!, proven: true, reason: `${impossible.join("; ")}. All connections within this routing layer consume ports. Reduce incident edges, move flows to separate layers, or use larger nodes.` };
    const assigned = new Map<string, Endpoint[]>();
    const pending = new Map<string, Endpoint[]>();
    for (const [key, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
        group.sort((a, b) => (reverseOrder ? -1 : 1) * portOrder(a, b));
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
    // In a short facing gap, align attachment groups before searching paths.
    // Otherwise two legal 40-unit terminal runs can leave no room for a tiny
    // offset, even though a straight route exists after a movable slot shift.
    const anchored = new Set<string>();
    const shiftGroup = (key: string, delta: number): boolean => {
        if (anchored.has(key)) return false;
        const group = pending.get(key)!; const first = group[0]!;
        const node = scene.byId.get(first.nodeId)!;
        const axis = vertical(first.side) ? "x" : "y";
        const origin = vertical(first.side) ? node.x : node.y;
        const length = sideLength(node, first.side);
        if (group.some((terminal) => terminal.point[axis] + delta - origin < scene.policy.cornerClearance + terminal.footprint / 2 - scene.policy.epsilon || terminal.point[axis] + delta - origin > length - scene.policy.cornerClearance - terminal.footprint / 2 + scene.policy.epsilon)) return false;
        for (const terminal of group) terminal.point[axis] += delta;
        return true;
    };
    const shiftRange = (key: string): [number, number] => {
        if (anchored.has(key)) return [0, 0];
        const group = pending.get(key)!; const node = scene.byId.get(group[0]!.nodeId)!;
        const axis = vertical(group[0]!.side) ? "x" : "y";
        const origin = vertical(group[0]!.side) ? node.x : node.y;
        const length = sideLength(node, group[0]!.side);
        return [Math.max(...group.map((t) => origin + scene.policy.cornerClearance + t.footprint / 2 - t.point[axis])), Math.min(...group.map((t) => origin + length - scene.policy.cornerClearance - t.footprint / 2 - t.point[axis]))];
    };
    for (const edge of scene.edges) {
        const pair = assigned.get(edge.id)!; const source = pair[0]!; const target = pair[1]!;
        if (vertical(source.side) !== vertical(target.side) || source.side === target.side) continue;
        const a = scene.byId.get(edge.source)!; const b = scene.byId.get(edge.target)!;
        const axis = vertical(source.side) ? "x" : "y";
        const gap = vertical(source.side) ? source.side === "bottom" ? b.y - a.y - a.height : a.y - b.y - b.height : source.side === "right" ? b.x - a.x - a.width : a.x - b.x - b.width;
        if (gap < 0) continue;
        // Beyond a short gap, align only when nothing sits between the two nodes, so the edge can run straight instead of jogging.
        if (gap > 2 * scene.policy.terminalRun + scene.policy.epsilon) {
            if (!scene.policy.alignDistantFacing) continue;
            const [x1, x2] = [Math.min(source.point.x, target.point.x), Math.max(source.point.x, target.point.x)];
            const [y1, y2] = [Math.min(source.point.y, target.point.y), Math.max(source.point.y, target.point.y)];
            const between = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
            if (scene.queryObstacles(edge, inflate(between, scene.policy.obstacleClearance + (edge.width ?? 1) / 2)).some((node) => node.id !== edge.source && node.id !== edge.target)) continue;
        }
        const sourceKey = `${source.nodeId}\u0000${source.side}`; const targetKey = `${target.nodeId}\u0000${target.side}`;
        const delta = source.point[axis] - target.point[axis];
        if (Math.abs(delta) <= scene.policy.epsilon || shiftGroup(targetKey, delta) || shiftGroup(sourceKey, -delta)) { anchored.add(sourceKey); anchored.add(targetKey); } else {
            const sourceRange = shiftRange(sourceKey); const targetRange = shiftRange(targetKey);
            const lower = Math.max(source.point[axis] + sourceRange[0], target.point[axis] + targetRange[0]);
            const upper = Math.min(source.point[axis] + sourceRange[1], target.point[axis] + targetRange[1]);
            if (lower <= upper + scene.policy.epsilon) {
                const position = Math.max(lower, Math.min(upper, (source.point[axis] + target.point[axis]) / 2));
                if (!anchored.has(sourceKey)) shiftGroup(sourceKey, position - source.point[axis]);
                if (!anchored.has(targetKey)) shiftGroup(targetKey, position - target.point[axis]);
                anchored.add(sourceKey); anchored.add(targetKey);
            }
        }
    }
    const protectedEndpoints = new Set<Endpoint>();
    // Different marker footprints can give corresponding side groups different
    // pitches. Align individual short connections within the remaining slack;
    // translating a whole group cannot solve that case.
    for (const edge of scene.edges) {
        const pair = assigned.get(edge.id)!; const source = pair[0]!; const target = pair[1]!;
        if (source.side === target.side || vertical(source.side) !== vertical(target.side)) continue;
        const axis = vertical(source.side) ? "x" : "y";
        const normal = vertical(source.side) ? "y" : "x";
        const gap = (target.point[normal] - source.point[normal]) * SIDE_VECTOR[source.side][normal];
        if (gap < 0 || gap > 2 * scene.policy.terminalRun + scene.policy.epsilon) continue;
        const fits = (terminal: Endpoint, position: number): boolean => {
            if (protectedEndpoints.has(terminal)) return Math.abs(terminal.point[axis] - position) <= scene.policy.epsilon;
            const node = scene.byId.get(terminal.nodeId)!;
            const origin = node[axis]; const margin = scene.policy.cornerClearance + terminal.footprint / 2;
            return position >= origin + margin - scene.policy.epsilon && position <= origin + sideLength(node, terminal.side) - margin + scene.policy.epsilon
                && pending.get(`${terminal.nodeId}\u0000${terminal.side}`)!.every((other) => other === terminal || Math.abs(other.point[axis] - position) >= Math.max(scene.config.edgeSpacing, (other.footprint + terminal.footprint) / 2 + scene.policy.minVisibleGap) - scene.policy.epsilon);
        };
        for (const position of [target.point[axis], source.point[axis], (source.point[axis] + target.point[axis]) / 2]) {
            if (!fits(source, position) || !fits(target, position)) continue;
            source.point[axis] = target.point[axis] = position;
            protectedEndpoints.add(source); protectedEndpoints.add(target); break;
        }
    }
    for (const edge of scene.edges) {
        const pair = assigned.get(edge.id)!; const source = pair[0]!; const target = pair[1]!;
        if (source.side !== target.side && vertical(source.side) === vertical(target.side) && (vertical(source.side) ? Math.abs(source.point.x - target.point.x) : Math.abs(source.point.y - target.point.y)) <= scene.policy.epsilon && distance(source.point, target.point) <= 2 * scene.policy.terminalRun + scene.policy.epsilon) { protectedEndpoints.add(source); protectedEndpoints.add(target); }
    }
    const allTerminals = scene.edges.flatMap((edge) => assigned.get(edge.id)!);
    const terminalSegment = (terminal: Endpoint) => segments([{ ...terminal.point }, escape(scene, terminal)], terminal.edgeId)[0]!;
    let terminalIndex = new SpatialIndex<{ terminal: Endpoint; ordinal: number }>();
    const terminalSegments = new Map<Endpoint, ReturnType<typeof terminalSegment>>();
    const maxPitch = Math.max(scene.config.edgeSpacing, ...scene.edges.map((edge) => (edge.width ?? 1) + scene.policy.minVisibleGap));
    const rebuildTerminals = () => {
        terminalIndex = new SpatialIndex(); terminalSegments.clear();
        allTerminals.forEach((terminal, ordinal) => {
            const segment = terminalSegment(terminal); terminalSegments.set(terminal, segment);
            terminalIndex.add(segmentBounds(segment), { terminal, ordinal });
        });
    };
    rebuildTerminals();
    const moveFreeTerminal = (terminal: Endpoint, other: Endpoint): boolean => {
        if (protectedEndpoints.has(terminal)) return false;
        const group = pending.get(`${terminal.nodeId}\u0000${terminal.side}`)!;
        const node = scene.byId.get(terminal.nodeId)!; const axis = vertical(terminal.side) ? "x" : "y";
        const origin = vertical(terminal.side) ? node.x : node.y; const length = sideLength(node, terminal.side);
        const pitch = requiredPitch(scene, scene.edgeById.get(terminal.edgeId)!, scene.edgeById.get(other.edgeId)!);
        const candidates = [other.point[axis] - pitch, other.point[axis] + pitch].sort((a, b) => Math.abs(a - terminal.point[axis]) - Math.abs(b - terminal.point[axis]) || a - b);
        for (const position of candidates) {
            const margin = scene.policy.cornerClearance + terminal.footprint / 2;
            if (position < origin + margin - scene.policy.epsilon || position > origin + length - margin + scene.policy.epsilon) continue;
            if (group.some((t) => t !== terminal && Math.abs(t.point[axis] - position) < Math.max(scene.config.edgeSpacing, (t.footprint + terminal.footprint) / 2 + scene.policy.minVisibleGap) - scene.policy.epsilon)) continue;
            const previous = terminal.point[axis]; terminal.point[axis] = position;
            const candidate = terminalSegment(terminal);
            const valid = terminalIndex.query(inflate(segmentBounds(candidate), maxPitch)).every(({ terminal: t }) => t.edgeId === terminal.edgeId || candidate.horizontal !== terminalSegments.get(t)!.horizontal || segmentDistance(candidate, terminalSegments.get(t)!) >= requiredPitch(scene, scene.edgeById.get(terminal.edgeId)!, scene.edgeById.get(t.edgeId)!) - scene.policy.epsilon);
            if (valid) { rebuildTerminals(); return true; }
            terminal.point[axis] = previous;
        }
        return false;
    };
    // Resolve competing access runs without moving already aligned direct slots.
    for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (let i = 0; i < allTerminals.length; i++) {
            const a = allTerminals[i]!;
            for (const { terminal: b, ordinal } of terminalIndex.query(inflate(segmentBounds(terminalSegments.get(a)!), maxPitch))) {
                if (ordinal <= i || a.edgeId === b.edgeId) continue;
                const first = terminalSegments.get(a)!; const second = terminalSegments.get(b)!;
                if (first.horizontal !== second.horizontal || segmentDistance(first, second) >= requiredPitch(scene, scene.edgeById.get(a.edgeId)!, scene.edgeById.get(b.edgeId)!) - scene.policy.epsilon) continue;
                if (moveFreeTerminal(b, a) || moveFreeTerminal(a, b)) moved = true;
            }
        }
        if (!moved) break;
    }
    scene.reservations.endpoints.clear();
    for (const [key, endpoints] of pending) scene.reservations.endpoints.set(key, endpoints);
    return { ok: true, terminals: new Map([...assigned].map(([id, pair]) => [id, pair as [Endpoint, Endpoint]])) };
}
