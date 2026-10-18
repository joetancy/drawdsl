import type { Point } from "../../model.js";
import { ROUTING_POLICY, type Rect, type Segment } from "./types.js";

export const EPS = ROUTING_POLICY.epsilon;
export const near = (a: number, b: number): boolean => Math.abs(a - b) <= EPS;
export const samePoint = (a: Point, b: Point): boolean => near(a.x, b.x) && near(a.y, b.y);
export const distance = (a: Point, b: Point): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const quantize = (value: number, step = ROUTING_POLICY.coordinateStep): number => Math.round(value / step) * step;
export function inflate(rect: Rect, padding: number): Rect { return { x: rect.x - padding, y: rect.y - padding, width: rect.width + 2 * padding, height: rect.height + 2 * padding }; }
export function inside(point: Point, rect: Rect): boolean { return point.x > rect.x + EPS && point.x < rect.x + rect.width - EPS && point.y > rect.y + EPS && point.y < rect.y + rect.height - EPS; }
export function overlap(a: number, b: number, c: number, d: number): number { return Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d)); }
export function onSegment(point: Point, segment: Segment, strict = false): boolean {
    const axis = segment.horizontal ? "x" : "y";
    const cross = segment.horizontal ? "y" : "x";
    return near(point[cross], segment.a[cross]) && (strict ? point[axis] > Math.min(segment.a[axis], segment.b[axis]) + EPS && point[axis] < Math.max(segment.a[axis], segment.b[axis]) - EPS : point[axis] >= Math.min(segment.a[axis], segment.b[axis]) - EPS && point[axis] <= Math.max(segment.a[axis], segment.b[axis]) + EPS);
}
export function intersection(a: Segment, b: Segment): Point | undefined {
    if (a.horizontal === b.horizontal) return undefined;
    const h = a.horizontal ? a : b;
    const v = a.horizontal ? b : a;
    const point = { x: v.a.x, y: h.a.y };
    return onSegment(point, a) && onSegment(point, b) ? point : undefined;
}
export function hitsRect(segment: Segment, rect: Rect): boolean {
    if (segment.horizontal) return segment.a.y > rect.y + EPS && segment.a.y < rect.y + rect.height - EPS && overlap(segment.a.x, segment.b.x, rect.x, rect.x + rect.width) > EPS;
    return segment.a.x > rect.x + EPS && segment.a.x < rect.x + rect.width - EPS && overlap(segment.a.y, segment.b.y, rect.y, rect.y + rect.height) > EPS;
}
export function simplify(points: readonly Point[]): Point[] {
    const result: Point[] = [];
    for (const p of points) {
        if (result.length && samePoint(result.at(-1)!, p)) continue;
        result.push({ ...p });
        while (result.length >= 3) {
            const a = result.at(-3)!; const b = result.at(-2)!; const c = result.at(-1)!;
            if (!((near(a.x, b.x) && near(b.x, c.x)) || (near(a.y, b.y) && near(b.y, c.y)))) break;
            // Keep reversals so validation can reject repeated sections.
            if (distance(a, c) + EPS < distance(a, b) + distance(b, c)) break;
            result.splice(-2, 1);
        }
    }
    return result;
}
export function segments(points: readonly Point[], edgeId: string): Segment[] { return points.slice(1).map((b, i) => ({ a: points[i]!, b, horizontal: near(points[i]!.y, b.y), edgeId, index: i })); }
export function pointSegmentDistance(point: Point, segment: Segment): number {
    const x = Math.max(Math.min(segment.a.x, segment.b.x), Math.min(point.x, Math.max(segment.a.x, segment.b.x)));
    const y = Math.max(Math.min(segment.a.y, segment.b.y), Math.min(point.y, Math.max(segment.a.y, segment.b.y)));
    return Math.hypot(point.x - x, point.y - y);
}
export function segmentDistance(a: Segment, b: Segment): number {
    if (intersection(a, b)) return 0;
    return Math.min(pointSegmentDistance(a.a, b), pointSegmentDistance(a.b, b), pointSegmentDistance(b.a, a), pointSegmentDistance(b.b, a));
}

/** Uniform spatial buckets; results are returned in stable insertion order. */
export class SpatialIndex<T> {
    private readonly columns = new Map<number, Map<number, Set<number>>>();
    private readonly entries: T[] = [];
    private readonly bounds: Rect[] = [];
    constructor(private readonly cellSize = 128) {}
    add(rect: Rect, item: T): void {
        const id = this.entries.push(item) - 1;
        this.bounds.push({ ...rect });
        for (let x = Math.floor(rect.x / this.cellSize); x <= Math.floor((rect.x + rect.width) / this.cellSize); x++) {
            let column = this.columns.get(x);
            if (!column) { column = new Map(); this.columns.set(x, column); }
            for (let y = Math.floor(rect.y / this.cellSize); y <= Math.floor((rect.y + rect.height) / this.cellSize); y++) {
                let bucket = column.get(y);
                if (!bucket) { bucket = new Set(); column.set(y, bucket); }
                bucket.add(id);
            }
        }
    }
    query(rect: Rect): T[] {
        const seen = new Set<number>(); const ids: number[] = [];
        for (let x = Math.floor(rect.x / this.cellSize); x <= Math.floor((rect.x + rect.width) / this.cellSize); x++) {
            const column = this.columns.get(x); if (!column) continue;
            for (let y = Math.floor(rect.y / this.cellSize); y <= Math.floor((rect.y + rect.height) / this.cellSize); y++) {
                const bucket = column.get(y); if (!bucket) continue;
                for (const id of bucket) {
                    if (seen.has(id)) continue;
                    seen.add(id);
                    const bound = this.bounds[id]!;
                    if (bound.x <= rect.x + rect.width + EPS && bound.x + bound.width >= rect.x - EPS && bound.y <= rect.y + rect.height + EPS && bound.y + bound.height >= rect.y - EPS) ids.push(id);
                }
            }
        }
        return ids.sort((a, b) => a - b).map((id) => this.entries[id]!);
    }
}

export function segmentBounds(segment: Segment): Rect { return { x: Math.min(segment.a.x, segment.b.x), y: Math.min(segment.a.y, segment.b.y), width: Math.abs(segment.a.x - segment.b.x), height: Math.abs(segment.a.y - segment.b.y) }; }
