import { containerStrokeWidth } from "../../render/node-metrics.js";
import type { AstEdge, NodeSide, Point } from "../../model.js";
import { CONNECTIONS_LAYER_ID, isContainer, isRenderable } from "../../model.js";
import { DEFAULT_EDGE_WIDTH, edgeMetrics } from "../../render/edge-metrics.js";
import { distance, EPS, hitsRect, inflate, intersection, near, onSegment, overlap, samePoint, segmentBounds, segmentDistance, segments, simplify, SpatialIndex } from "./geometry.js";
import type { CompletePath, Diagnostic, Endpoint, Rect, Scene, Segment } from "./types.js";

export function requiredPitch(scene: Scene, a: AstEdge, b: AstEdge): number { return Math.max(scene.config.edgeSpacing, ((a.width ?? DEFAULT_EDGE_WIDTH) + (b.width ?? DEFAULT_EDGE_WIDTH)) / 2 + scene.policy.minVisibleGap); }
export function onSide(point: Point, box: Rect, side: NodeSide): boolean {
    const horizontal = side === "top" || side === "bottom";
    const boundary = side === "left" ? box.x : side === "right" ? box.x + box.width : side === "top" ? box.y : box.y + box.height;
    const value = horizontal ? point.y : point.x;
    const along = horizontal ? point.x : point.y;
    const origin = horizontal ? box.x : box.y;
    const length = horizontal ? box.width : box.height;
    return near(value, boundary) && along >= origin - EPS && along <= origin + length + EPS;
}
export function outward(point: Point, next: Point, side: NodeSide): boolean {
    return side === "left" ? near(point.y, next.y) && next.x < point.x - EPS
        : side === "right" ? near(point.y, next.y) && next.x > point.x + EPS
            : side === "top" ? near(point.x, next.x) && next.y < point.y - EPS
                : near(point.x, next.x) && next.y > point.y + EPS;
}
export function pathEndpoints(scene: Scene, path: CompletePath): Endpoint[] {
    const edge = scene.edgeById.get(path.edgeId)!;
    const metrics = edgeMetrics(edge);
    return [
        { edgeId: edge.id, nodeId: edge.source, point: path.points[0]!, side: path.sourceSide, source: true, footprint: metrics.sourceFootprint },
        { edgeId: edge.id, nodeId: edge.target, point: path.points.at(-1)!, side: path.targetSide, source: false, footprint: metrics.targetFootprint },
    ];
}
export function markerEnvelope(endpoint: Endpoint, length: number): Rect {
    const { point, side, footprint } = endpoint;
    const horizontal = side === "left" || side === "right";
    return {
        x: horizontal ? point.x - (side === "left" ? length : 0) : point.x - footprint / 2,
        y: horizontal ? point.y - footprint / 2 : point.y - (side === "top" ? length : 0),
        width: horizontal ? length : footprint,
        height: horizontal ? footprint : length,
    };
}
function rectOverlap(a: Rect, b: Rect): boolean { return overlap(a.x, a.x + a.width, b.x, b.x + b.width) > EPS && overlap(a.y, a.y + a.height, b.y, b.y + b.height) > EPS; }

/** Independent of search: every path and every interacting segment is checked. */
function validate(scene: Scene, input: readonly CompletePath[], complete = true, focus?: ReadonlySet<string>): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const add = (category: Diagnostic["category"], reason: string, edgeId?: string, otherEdgeId?: string): void => { diagnostics.push({ category, reason, edgeId, otherEdgeId, line: edgeId ? scene.edgeById.get(edgeId)?.line : undefined }); };
    const seen = new Set<string>();
    const valid: { path: CompletePath; edge: AstEdge; segments: Segment[]; endpoints: Endpoint[] }[] = [];
    for (const path of input) {
        if (seen.has(path.edgeId)) { add("duplicate", "Repeated edge result", path.edgeId); continue; }
        seen.add(path.edgeId);
        const edge = scene.edgeById.get(path.edgeId);
        if (!edge) { add("duplicate", "Unknown edge result", path.edgeId); continue; }
        if (path.points.length < 2) { add("missing", "Route has no explicit geometry", edge.id); continue; }
        if (path.points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) { add("non-finite", "Non-finite route coordinate", edge.id); continue; }
        let malformed = false;
        for (let i = 1; i < path.points.length; i++) {
            const a = path.points[i - 1]!; const b = path.points[i]!;
            if (samePoint(a, b)) { add("zero-length", "Zero-length route segment", edge.id); malformed = true; } else if (!near(a.x, b.x) && !near(a.y, b.y)) { add("diagonal", "Non-orthogonal route segment", edge.id); malformed = true; }
        }
        if (malformed) continue;
        const points = simplify(path.points);
        const parts = segments(points, edge.id);
        const endpoints = pathEndpoints(scene, path);
        if (focus && !focus.has(edge.id)) { valid.push({ path, edge, segments: parts, endpoints }); continue; }
        for (const endpoint of endpoints) {
            const node = scene.byId.get(endpoint.nodeId);
            const explicit = endpoint.source ? edge.sourceSide : edge.targetSide;
            if (!node || !onSide(endpoint.point, node, endpoint.side) || (explicit && explicit !== endpoint.side)) { add("attachment", "Attachment does not match its selected side", edge.id); continue; }
            const next = endpoint.source ? points[1]! : points.at(-2)!;
            if (!outward(endpoint.point, next, endpoint.side)) add("terminal-direction", "Terminal must point outward from the selected side", edge.id);
            if (points.length > 2 && distance(endpoint.point, next) < scene.policy.terminalRun - EPS) add("terminal-run", "Bend lies within terminal run clearance", edge.id);
            const along = endpoint.side === "top" || endpoint.side === "bottom" ? endpoint.point.x - node.x : endpoint.point.y - node.y;
            const length = endpoint.side === "top" || endpoint.side === "bottom" ? node.width : node.height;
            const margin = scene.policy.cornerClearance + endpoint.footprint / 2;
            if (along < margin - EPS || length - along < margin - EPS) add("capacity", "Endpoint footprint is too close to a corner", edge.id);
        }
        const width = edgeMetrics(edge).width;
        for (const obstacle of scene.obstacles(edge)) {
            const inflated = inflate(obstacle, scene.policy.obstacleClearance + width / 2);
            for (let i = 0; i < parts.length; i++) {
                const terminalAccess = (i === 0 && obstacle.id === edge.source && outward(points[0]!, points[1]!, path.sourceSide)) || (i === parts.length - 1 && obstacle.id === edge.target && outward(points.at(-1)!, points.at(-2)!, path.targetSide));
                if (!terminalAccess && hitsRect(parts[i]!, inflated)) add("obstacle", `Route crosses inflated obstacle ${obstacle.id}`, edge.id);
            }
        }
        for (const strip of scene.queryLabels(edge, scene.bounds)) {
            const inflated = inflate(strip, scene.policy.obstacleClearance + width / 2);
            for (const part of parts) if (hitsRect(part, inflated)) add("obstacle", `Route crosses the label of ${strip.id}`, edge.id);
        }
        for (const node of scene.nodes.filter((node) => isContainer(node) && isRenderable(node))) {
            const borderWidth = containerStrokeWidth(node);
            if (!borderWidth) continue;
            const borders = segments([{ x: node.x, y: node.y }, { x: node.x + node.width, y: node.y }, { x: node.x + node.width, y: node.y + node.height }, { x: node.x, y: node.y + node.height }, { x: node.x, y: node.y }], "border");
            for (const part of parts) for (const border of borders) {
                if (part.horizontal !== border.horizontal) continue;
                const axis = part.horizontal ? "x" : "y"; const cross = part.horizontal ? "y" : "x";
                if (overlap(part.a[axis], part.b[axis], border.a[axis], border.b[axis]) > EPS && Math.abs(part.a[cross] - border.a[cross]) < scene.policy.borderClearance + width / 2 + borderWidth / 2 - EPS) add("border", `Parallel run is too close to container ${node.id}`, edge.id);
            }
        }
        for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
            const a = parts[i]!; const b = parts[j]!;
            const axis = a.horizontal ? "x" : "y"; const cross = a.horizontal ? "y" : "x";
            if (a.horizontal === b.horizontal && near(a.a[cross], b.a[cross]) && overlap(a.a[axis], a.b[axis], b.a[axis], b.b[axis]) > EPS) add("self-intersection", "Route repeats a line section", edge.id);
            else if (j > i + 1 && (intersection(a, b) || segmentDistance(a, b) < width + scene.policy.minVisibleGap - EPS)) add("self-intersection", "Route crosses or touches itself", edge.id);
        }
        valid.push({ path, edge, segments: parts, endpoints });
    }
    if (complete) for (const edge of scene.edges) if (!seen.has(edge.id)) add("missing", "Missing route", edge.id);
    const crossings: { point: Point; a: Segment; b: Segment; pitch: number }[] = [];
    const endpoints = valid.flatMap((item) => item.endpoints);
    const endpointGroups = new Map<string, Endpoint[]>();
    for (const endpoint of endpoints) { const key = JSON.stringify([scene.edgeById.get(endpoint.edgeId)!.layerId ?? CONNECTIONS_LAYER_ID, endpoint.nodeId, endpoint.side]); const group = endpointGroups.get(key) ?? []; group.push(endpoint); endpointGroups.set(key, group); }
    for (const group of endpointGroups.values()) {
        group.sort((a, b) => (a.side === "left" || a.side === "right" ? a.point.y - b.point.y : a.point.x - b.point.x) || a.edgeId.localeCompare(b.edgeId));
        for (let i = 1; i < group.length; i++) {
            const a = group[i - 1]!; const b = group[i]!;
            const pitch = Math.max(scene.config.edgeSpacing, (a.footprint + b.footprint) / 2 + scene.policy.minVisibleGap);
            if ((!focus || focus.has(a.edgeId) || focus.has(b.edgeId)) && distance(a.point, b.point) < pitch - EPS) add("capacity", "Incident endpoint slots do not have enough terminal clearance", a.edgeId, b.edgeId);
        }
    }
    const segmentIndex = new SpatialIndex<{ route: number; segment: Segment }>();
    const maxWidth = Math.max(1, ...valid.map((item) => edgeMetrics(item.edge).width));
    const maxMarker = Math.max(0, ...valid.map((item) => edgeMetrics(item.edge).markerLength));
    const maxPadding = Math.max(scene.config.edgeSpacing, maxWidth + scene.policy.minVisibleGap, maxMarker + scene.policy.minVisibleGap + maxWidth / 2);
    valid.forEach((item, route) => item.segments.forEach((segment) => segmentIndex.add(segmentBounds(segment), { route, segment })));
    const interacting = new Map<number, Set<number>>();
    valid.forEach((item, i) => {
        const peers = new Set<number>();
        for (const segment of item.segments) for (const other of segmentIndex.query(inflate(segmentBounds(segment), maxPadding))) if (other.route > i) peers.add(other.route);
        interacting.set(i, peers);
    });
    for (let i = 0; i < valid.length; i++) for (const j of [...interacting.get(i)!].sort((a, b) => a - b)) {
        const a = valid[i]!; const b = valid[j]!;
        if ((a.edge.layerId ?? CONNECTIONS_LAYER_ID) !== (b.edge.layerId ?? CONNECTIONS_LAYER_ID)) continue;
        const pitch = requiredPitch(scene, a.edge, b.edge);
        if (focus && !focus.has(a.edge.id) && !focus.has(b.edge.id)) {
            for (const s of a.segments) for (const t of b.segments) { const point = intersection(s, t); if (point) crossings.push({ point, a: s, b: t, pitch }); }
            continue;
        }
        for (const s of a.segments) for (const t of b.segments) {
            const axis = s.horizontal ? "x" : "y"; const cross = s.horizontal ? "y" : "x";
            if (s.horizontal === t.horizontal && overlap(s.a[axis], s.b[axis], t.a[axis], t.b[axis]) > EPS) {
                if (near(s.a[cross], t.a[cross])) add("shared-span", "Edges share a line section", a.edge.id, b.edge.id);
                else if (Math.abs(s.a[cross] - t.a[cross]) < pitch - EPS) add("pitch", "Parallel strokes do not have enough visible separation", a.edge.id, b.edge.id);
                continue;
            }
            const point = intersection(s, t);
            if (point) {
                if (!onSegment(point, s, true) || !onSegment(point, t, true)) add("touch", "T-junction or corner touch", a.edge.id, b.edge.id);
                else if (Math.min(distance(point, s.a), distance(point, s.b), distance(point, t.a), distance(point, t.b)) < pitch - EPS) add("crossing", "Crossing is too close to a bend or terminal", a.edge.id, b.edge.id);
                else crossings.push({ point, a: s, b: t, pitch });
            } else if (segmentDistance(s, t) < pitch - EPS) add("touch", "Route corners or short segments are too close", a.edge.id, b.edge.id);
        }
        for (const [marked, other] of [[a, b], [b, a]] as const) {
            const metrics = edgeMetrics(marked.edge);
            for (const endpoint of marked.endpoints) {
                if (!(endpoint.source ? metrics.sourceMarked : metrics.targetMarked)) continue;
                const envelope = markerEnvelope(endpoint, metrics.markerLength);
                for (const part of other.segments) if (hitsRect(part, inflate(envelope, scene.policy.minVisibleGap + edgeMetrics(other.edge).width / 2))) add("marker", "Route enters another edge's arrowhead envelope", marked.edge.id, other.edge.id);

            }
        }
    }
    for (const item of valid) {
        if (focus && !focus.has(item.edge.id)) continue;
        const metrics = edgeMetrics(item.edge);
        for (const endpoint of item.endpoints) {
            if (!(endpoint.source ? metrics.sourceMarked : metrics.targetMarked)) continue;
            const envelope = markerEnvelope(endpoint, metrics.markerLength);
            for (const obstacle of scene.obstacles(item.edge)) if (obstacle.id !== endpoint.nodeId && rectOverlap(envelope, inflate(obstacle, scene.policy.obstacleClearance))) add("marker", `Arrowhead is too close to obstacle ${obstacle.id}`, item.edge.id);
        }
    }
    const bySegment = new Map<Segment, { point: Point; pitch: number; otherEdge: string }[]>();
    for (const crossing of crossings) for (const [segment, other] of [[crossing.a, crossing.b], [crossing.b, crossing.a]]) {
        const group = bySegment.get(segment!) ?? []; group.push({ point: crossing.point, pitch: crossing.pitch, otherEdge: other!.edgeId }); bySegment.set(segment!, group);
    }
    for (const [segment, group] of bySegment) {
        group.sort((a, b) => (segment.horizontal ? a.point.x - b.point.x : a.point.y - b.point.y) || a.otherEdge.localeCompare(b.otherEdge));
        for (let i = 1; i < group.length; i++) if (distance(group[i - 1]!.point, group[i]!.point) < Math.max(group[i - 1]!.pitch, group[i]!.pitch) - EPS) add("crossing", "Crossing points are not isolated", segment.edgeId, group[i]!.otherEdge);
    }
    return diagnostics;
}

/** Full independent validation, always used before publication. */
export function validatePaths(scene: Scene, paths: readonly CompletePath[], complete = true): Diagnostic[] { return validate(scene, paths, complete); }

/** Existing paths must already be validated against this unchanged scene. */
export function validateAddition(scene: Scene, existing: readonly CompletePath[], candidate: CompletePath): Diagnostic[] { return validate(scene, [...existing, candidate], false, new Set([candidate.edgeId])); }
