import { edgeMetrics } from "../../render/edge-metrics.js";
import type { Point } from "../../model.js";
import { distance, EPS, hitsRect, inflate, intersection, onSegment, segmentBounds, segmentDistance, segments, SpatialIndex } from "./geometry.js";
import { escape } from "./ports.js";
import type { CompletePath, Scene, Segment } from "./types.js";
import { markerEnvelope, requiredPitch, validatePaths } from "./validate.js";

type Occupied = { segment: Segment; path: CompletePath };

/** Shared interval reservations across every obstacle view and visibility layer. */
export class LaneReservations {
    private index = new SpatialIndex<Occupied>();
    private readonly crossings: { point: Point; edgeIds: string[]; pitch: number }[] = [];
    constructor(readonly scene: Scene) { this.rebuild(); }
    paths(): CompletePath[] { return [...this.scene.reservations.paths.values()].sort((a, b) => a.edgeId.localeCompare(b.edgeId)); }
    private rebuild(): void {
        this.index = new SpatialIndex(); this.crossings.length = 0;
        const all: Occupied[] = [];
        for (const path of this.paths()) for (const segment of segments(path.points, path.edgeId)) {
            const item = { segment, path }; this.index.add(segmentBounds(segment), item); all.push(item);
        }
        // Future terminals already reserve their access runs. Earlier paths must not
        // occupy a later edge's slot or force it to share a common stub.
        for (const endpoints of this.scene.reservations.endpoints.values()) for (const terminal of endpoints) {
            if (this.scene.reservations.paths.has(terminal.edgeId)) continue;
            const segment = segments([terminal.point, escape(this.scene, terminal)], terminal.edgeId)[0]!;
            const path: CompletePath = { edgeId: terminal.edgeId, sourceSide: terminal.side, targetSide: terminal.side, points: [segment.a, segment.b] };
            this.index.add(segmentBounds(segment), { segment, path });
        }
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
            const a = all[i]!; const b = all[j]!;
            if (a.path.edgeId === b.path.edgeId) continue;
            const point = intersection(a.segment, b.segment);
            if (point) this.crossings.push({ point, edgeIds: [a.path.edgeId, b.path.edgeId], pitch: requiredPitch(this.scene, this.scene.edgeById.get(a.path.edgeId)!, this.scene.edgeById.get(b.path.edgeId)!) });
        }
    }
    /** Atomic replacement: nothing is published unless the full transaction validates. */
    accept(path: CompletePath): boolean {
        const candidates = this.paths().filter((p) => p.edgeId !== path.edgeId).concat(path);
        if (validatePaths(this.scene, candidates, false).length) return false;
        this.scene.reservations.paths.set(path.edgeId, path); this.rebuild();
        return true;
    }
    nearby(segment: Segment, edgeId: string): Occupied[] {
        const current = this.scene.edgeById.get(edgeId)!;
        const maxPitch = Math.max(this.scene.config.edgeSpacing, ...this.scene.edges.map((e) => requiredPitch(this.scene, current, e)));
        return this.index.query(inflate(segmentBounds(segment), maxPitch));
    }
    clear(segment: Segment, edgeId: string): boolean {
        const current = this.scene.edgeById.get(edgeId)!;
        for (const endpoints of this.scene.reservations.endpoints.values()) for (const terminal of endpoints) {
            if (terminal.edgeId === edgeId) continue;
            const metrics = edgeMetrics(this.scene.edgeById.get(terminal.edgeId)!);
            if (!(terminal.source ? metrics.sourceMarked : metrics.targetMarked)) continue;
            const envelope = markerEnvelope(terminal, metrics.markerLength);
            if (hitsRect(segment, inflate(envelope, this.scene.policy.minVisibleGap + edgeMetrics(current).width / 2))) return false;
        }
        for (const { segment: other } of this.nearby(segment, edgeId)) {
            if (other.edgeId === edgeId) continue;
            const pitch = requiredPitch(this.scene, current, this.scene.edgeById.get(other.edgeId)!);
            if (segment.horizontal === other.horizontal) {
                if (segmentDistance(segment, other) < pitch - EPS) return false;
                continue;
            }
            // Only the isolated local perpendicular intersection has a clearance exception.
            const crossing = segment.horizontal ? { x: other.a.x, y: segment.a.y } : { x: segment.a.x, y: other.a.y };
            const isolated = onSegment(crossing, other, true) && Math.min(distance(crossing, other.a), distance(crossing, other.b)) >= pitch - EPS;
            if (!isolated && segmentDistance(segment, other) < pitch - EPS) return false;
            if (isolated && this.crossings.some((c) => c.edgeIds.includes(other.edgeId) && distance(c.point, crossing) < Math.max(c.pitch, pitch) - EPS) && segmentDistance(segment, other) < pitch - EPS) return false;
        }
        return true;
    }
    turnAllowed(point: Point, edgeId: string): boolean {
        const tiny: Segment = { a: point, b: point, horizontal: true, edgeId, index: 0 };
        return this.nearby(tiny, edgeId).every(({ segment }) => segment.edgeId === edgeId || segmentDistance(tiny, segment) >= requiredPitch(this.scene, this.scene.edgeById.get(edgeId)!, this.scene.edgeById.get(segment.edgeId)!) - EPS);
    }
    crossingCost(segment: Segment, edgeId: string): number {
        return this.nearby(segment, edgeId).filter(({ segment: other }) => other.edgeId !== edgeId && intersection(segment, other)).length * 20;
    }
}
