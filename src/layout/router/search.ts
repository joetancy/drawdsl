import type { Point } from "../../model.js";
import { distance, simplify } from "./geometry.js";
import type { RoutingOptions, RoutingStats, Scene, Segment } from "./types.js";
import type { VisibilityGraph } from "./visibility.js";

export class WorkStopped extends Error {
    constructor(readonly kind: "budget-exceeded" | "cancelled", message: string, readonly edgeId?: string) { super(message); }
}
export class Work {
    private lastYield = 0;
    edgeId?: string;
    phaseLimit?: number;
    constructor(readonly scene: Scene, readonly stats: RoutingStats, private readonly options: RoutingOptions = {}) {}
    async checkpoint(amount = 1): Promise<void> {
        this.stats.work += amount;
        if (this.options.signal?.aborted) throw new WorkStopped("cancelled", "Routing calculation cancelled", this.edgeId);
        if (this.phaseLimit !== undefined && this.stats.work > this.phaseLimit) throw new WorkStopped("budget-exceeded", "Optional refinement work budget exceeded", this.edgeId);
        if (this.stats.work > this.scene.policy.maxTotalWork) throw new WorkStopped("budget-exceeded", "Total routing work budget exceeded", this.edgeId);
        if (this.stats.work - this.lastYield >= this.scene.policy.batchSize) {
            this.lastYield = this.stats.work;
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            if (this.options.signal?.aborted) throw new WorkStopped("cancelled", "Routing calculation cancelled", this.edgeId);
        }
    }
}

type Entry = { key: string | number; run: number; parent?: Entry; x: number; y: number; direction: number; cost: number; priority: number; serial: number };
export class MinHeap<T> {
    private readonly items: T[] = [];
    constructor(private readonly less: (a: T, b: T) => boolean) {}
    get size(): number { return this.items.length; }
    push(item: T): void {
        this.items.push(item); let i = this.items.length - 1;
        while (i > 0) { const parent = (i - 1) >> 1; if (!this.less(item, this.items[parent]!)) break; this.items[i] = this.items[parent]!; i = parent; }
        this.items[i] = item;
    }
    pop(): T | undefined {
        const first = this.items[0]; const last = this.items.pop();
        if (!this.items.length || last === undefined) return first;
        let i = 0;
        while (i * 2 + 1 < this.items.length) {
            let child = i * 2 + 1;
            if (child + 1 < this.items.length && this.less(this.items[child + 1]!, this.items[child]!)) child++;
            if (!this.less(this.items[child]!, last)) break;
            this.items[i] = this.items[child]!; i = child;
        }
        this.items[i] = last;
        return first;
    }
}

/** Direction is part of state; Manhattan distance is an admissible lower bound. */
export async function search(graph: VisibilityGraph, start: Point, target: Point, work: Work, initialDirection: number, forbiddenFinalDirection: number, allowed: (segment: Segment) => boolean = () => true): Promise<Point[] | undefined> {
    const { xs, ys } = graph;
    const startX = xs.indexOf(start.x); const startY = ys.indexOf(start.y);
    const targetX = xs.indexOf(target.x); const targetY = ys.indexOf(target.y);
    let serial = 0; let expansions = 0;
    const estimates = new Float64Array(xs.length * ys.length).fill(-1);
    const estimate = (x: number, y: number): number => {
        const coordinate = y * xs.length + x;
        if (estimates[coordinate]! < 0) estimates[coordinate] = graph.heuristic({ x: xs[x]!, y: ys[y]! });
        return estimates[coordinate]!;
    };
    const key = (x: number, y: number, dir: number, run: number): string | number => run >= graph.minRun - 0.000001 ? (y * xs.length + x) * 4 + dir : `${y * xs.length + x}:${dir}:${run.toFixed(6)}`;
    const heap = new MinHeap<Entry>((a, b) => a.priority < b.priority || (a.priority === b.priority && (a.cost > b.cost || (a.cost === b.cost && a.serial < b.serial))));
    const first = key(startX, startY, initialDirection, graph.minRun);
    const costs = new Map([[first, 0]]);
    heap.push({ key: first, run: graph.minRun, x: startX, y: startY, direction: initialDirection, cost: 0, priority: estimate(startX, startY), serial: serial++ });
    const vectors = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
    work.stats.graphVertices += xs.length * ys.length;
    while (heap.size) {
        await work.checkpoint();
        const current = heap.pop()!;
        if (costs.get(current.key) !== current.cost) continue;
        expansions++; work.stats.searchExpansions++;
        if (expansions > work.scene.policy.maxSearchExpansions) return undefined;
        if (current.x === targetX && current.y === targetY && current.direction !== forbiddenFinalDirection && (current.direction === (forbiddenFinalDirection ^ 1) || current.run >= graph.minRun - 0.000001)) {
            const result: Point[] = [];
            for (let entry: Entry | undefined = current; entry; entry = entry.parent) result.push({ x: xs[entry.x]!, y: ys[entry.y]! });
            return simplify(result.reverse());
        }
        for (let direction = 0; direction < 4; direction++) {
            // Immediate reversals add no valid simple paths.
            if ((direction ^ 1) === current.direction) continue;
            const vector = vectors[direction]!;
            const adjacentX = current.x + vector[0]; const adjacentY = current.y + vector[1];
            if (adjacentX < 0 || adjacentY < 0 || adjacentX >= xs.length || adjacentY >= ys.length) continue;
            const a = { x: xs[current.x]!, y: ys[current.y]! };
            if (direction !== current.direction && (current.run < graph.minRun - 0.000001 || !graph.turnAllowed(a))) continue;
            const horizontal = direction < 2; const origin = horizontal ? current.x : current.y;
            const axis = horizontal ? xs : ys; const sign = direction % 2 === 0 ? 1 : -1;
            const targetAxis = horizontal ? targetX : targetY;
            const candidates = new Set([1].map((step) => origin + sign * step).filter((index) => index >= 0 && index < axis.length));
            if ((targetAxis - origin) * sign > 0) candidates.add(targetAxis);
            // Long visible arcs accelerate empty-space traversal; adjacent arcs
            // remain available, preserving the original graph's feasible paths.
            for (const coordinate of candidates) {
                if (coordinate === origin) continue;
                const x = horizontal ? coordinate : current.x; const y = horizontal ? current.y : coordinate;
                const b = { x: xs[x]!, y: ys[y]! };
                const segment = { a, b, horizontal, edgeId: "search", index: 0 };
                work.stats.graphArcs++;
                if (!graph.clear(segment) || !allowed(segment)) continue;
                const cost = current.cost + distance(a, b) + (direction === current.direction ? 0 : 10) + graph.cost(segment);
                const run = Math.min(graph.minRun, (direction === current.direction ? current.run : 0) + distance(a, b));
                const next = key(x, y, direction, run);
                if (cost >= (costs.get(next) ?? Infinity)) continue;
                costs.set(next, cost);
                heap.push({ key: next, run, parent: current, x, y, direction, cost, priority: cost + estimate(x, y), serial: serial++ });
            }
        }
    }
    return undefined;
}
