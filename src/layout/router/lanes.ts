import { edgeMetrics } from "../../render/edge-metrics.js";
import type { Point } from "../../model.js";
import { distance, EPS, hitsRect, inflate, intersection, onSegment, segmentBounds, segmentDistance, segments, SpatialIndex } from "./geometry.js";
import { escape } from "./ports.js";
import type { CompletePath, Scene, Segment } from "./types.js";
import { markerEnvelope, requiredPitch, validateAddition } from "./validate.js";

type Occupied = { segment: Segment; path: CompletePath; openEnd?: boolean };

/** Shared interval reservations across every obstacle view and visibility layer. */
export class LaneReservations {
    private revision = 0;
    private readonly validated = new WeakMap<CompletePath, number>();
    readonly blockedBy = new Map<string, number>();
    private index = new SpatialIndex<Occupied>();
    private readonly nearbyCache = new Map<string, Occupied[]>();
    private readonly maxPitches = new Map<string, number>();
    private readonly markerIndex = new SpatialIndex<{ edgeId: string; envelope: import("./types.js").Rect }>();
    private readonly crossings: { point: Point; edgeIds: string[]; pitch: number }[] = [];
    constructor(readonly scene: Scene) {
        for (const endpoints of scene.reservations.endpoints.values()) for (const terminal of endpoints) {
            const metrics = edgeMetrics(scene.edgeById.get(terminal.edgeId)!);
            if (terminal.source ? metrics.sourceMarked : metrics.targetMarked) {
                const envelope = markerEnvelope(terminal, metrics.markerLength);
                this.markerIndex.add(envelope, { edgeId: terminal.edgeId, envelope });
            }
        }
        this.rebuild();
    }
    private blocked(edgeId: string): false { this.blockedBy.set(edgeId, (this.blockedBy.get(edgeId) ?? 0) + 1); return false; }
    restore(paths: readonly CompletePath[]): void { this.scene.reservations.paths.clear(); for (const path of paths) this.scene.reservations.paths.set(path.edgeId, path); this.rebuild(); }
    remove(edgeId: string): void { this.scene.reservations.paths.delete(edgeId); this.rebuild(); }
    paths(): CompletePath[] { return [...this.scene.reservations.paths.values()].sort((a, b) => a.edgeId.localeCompare(b.edgeId)); }
    private rebuild(): void {
        this.revision++;
        this.index = new SpatialIndex(); this.nearbyCache.clear(); this.crossings.length = 0;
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
            this.index.add(segmentBounds(segment), { segment, path, openEnd: true });
        }
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
            const a = all[i]!; const b = all[j]!;
            if (a.path.edgeId === b.path.edgeId) continue;
            const point = intersection(a.segment, b.segment);
            if (point) this.crossings.push({ point, edgeIds: [a.path.edgeId, b.path.edgeId], pitch: requiredPitch(this.scene, this.scene.edgeById.get(a.path.edgeId)!, this.scene.edgeById.get(b.path.edgeId)!) });
        }
    }
    /** Validate a proposed route against every spatially interacting reservation. */
    valid(path: CompletePath): boolean {
        if (this.validated.get(path) === this.revision) return true;
        const neighbors = new Set<string>();
        const edge = this.scene.edgeById.get(path.edgeId)!;
        const padding = Math.max(this.scene.config.edgeSpacing, ...this.scene.edges.map((other) => edgeMetrics(other).sourceFootprint + edgeMetrics(other).targetFootprint + requiredPitch(this.scene, edge, other)));
        for (const part of segments(path.points, path.edgeId)) for (const item of this.index.query(inflate(segmentBounds(part), padding))) {
            if (!item.openEnd && item.path.edgeId !== path.edgeId) neighbors.add(item.path.edgeId);
        }
        const existing = this.paths().filter((other) => neighbors.has(other.edgeId));
        const valid = validateAddition(this.scene, existing, path).length === 0;
        if (valid) this.validated.set(path, this.revision);
        return valid;
    }
    /** Atomic replacement: nothing is published unless the affected set validates. */
    accept(path: CompletePath): boolean {
        if (!this.valid(path)) return false;
        const replacement = this.scene.reservations.paths.has(path.edgeId);
        this.scene.reservations.paths.set(path.edgeId, path);
        if (replacement) this.rebuild();
        else {
            this.revision++;
            this.nearbyCache.clear();
            for (const segment of segments(path.points, path.edgeId)) {
                for (const other of this.index.query(segmentBounds(segment))) {
                    if (other.openEnd || other.path.edgeId === path.edgeId) continue;
                    const point = intersection(segment, other.segment);
                    if (point) this.crossings.push({ point, edgeIds: [path.edgeId, other.path.edgeId], pitch: requiredPitch(this.scene, this.scene.edgeById.get(path.edgeId)!, this.scene.edgeById.get(other.path.edgeId)!) });
                }
                this.index.add(segmentBounds(segment), { segment, path });
            }
        }
        return true;
    }
    nearby(segment: Segment, edgeId: string): Occupied[] {
        const bounds = segmentBounds(segment);
        const cacheKey = `${edgeId}:${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}`;
        const cached = this.nearbyCache.get(cacheKey); if (cached) return cached;
        const current = this.scene.edgeById.get(edgeId)!;
        let maxPitch = this.maxPitches.get(edgeId);
        if (maxPitch === undefined) {
            maxPitch = Math.max(this.scene.config.edgeSpacing, ...this.scene.edges.map((e) => requiredPitch(this.scene, current, e)));
            this.maxPitches.set(edgeId, maxPitch);
        }
        const result = this.index.query(inflate(bounds, maxPitch)).filter((item) => !item.openEnd || !this.scene.reservations.paths.has(item.path.edgeId));
        this.nearbyCache.set(cacheKey, result);
        return result;
    }
    clear(segment: Segment, edgeId: string): boolean {
        const current = this.scene.edgeById.get(edgeId)!;
        const markerPadding = this.scene.policy.minVisibleGap + (current.width ?? 1) / 2;
        for (const marker of this.markerIndex.query(inflate(segmentBounds(segment), markerPadding))) {
            if (marker.edgeId !== edgeId && hitsRect(segment, inflate(marker.envelope, markerPadding))) return this.blocked(marker.edgeId);
        }
        for (const { segment: other, openEnd } of this.nearby(segment, edgeId)) {
            if (other.edgeId === edgeId) continue;
            const pitch = requiredPitch(this.scene, current, this.scene.edgeById.get(other.edgeId)!);
            if (segment.horizontal === other.horizontal) {
                if (segmentDistance(segment, other) < pitch - EPS) return this.blocked(other.edgeId);
                continue;
            }
            // Only the isolated local perpendicular intersection has a clearance exception.
            const crossing = segment.horizontal ? { x: other.a.x, y: segment.a.y } : { x: segment.a.x, y: other.a.y };
            const isolated = openEnd ? onSegment(crossing, other) && distance(crossing, other.a) >= pitch - EPS : onSegment(crossing, other, true) && Math.min(distance(crossing, other.a), distance(crossing, other.b)) >= pitch - EPS;
            if (!isolated && segmentDistance(segment, other) < pitch - EPS) return this.blocked(other.edgeId);
            if (isolated && this.crossings.some((c) => c.edgeIds.includes(other.edgeId) && distance(c.point, crossing) < Math.max(c.pitch, pitch) - EPS) && segmentDistance(segment, other) < pitch - EPS) return this.blocked(other.edgeId);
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
