import type { Point } from "../../model.js";
import { near, simplify } from "./geometry.js";
import { LaneReservations } from "./lanes.js";
import { allocatePorts, type SideChoice } from "./ports.js";
import { Work, WorkStopped } from "./search.js";
import type { CompletePath, Scene } from "./types.js";
import { validatePaths } from "./validate.js";

const sign = (value: number): number => (near(value, 0) ? 0 : Math.sign(value));

/** Z-steps: S1 and S3 are parallel and continue in one direction, joined by a short perpendicular S2. */
export function stepCandidates(path: CompletePath, limit: number): CompletePath[] {
    const p = simplify(path.points); const n = p.length - 1; const result: CompletePath[] = [];
    const make = (points: Point[]): void => {
        const next = simplify(points);
        if (next.length < p.length) result.push({ ...path, points: next });
    };
    for (let k = 1; k + 3 <= n; k++) {
        const [a, b, c, d] = [p[k]!, p[k + 1]!, p[k + 2]!, p[k + 3]!];
        const axis = near(a.y, b.y) ? "x" : "y"; const cross = axis === "x" ? "y" : "x";
        if (!near(c[cross], d[cross])) continue;
        if (Math.abs(c[cross] - b[cross]) > limit || sign(b[axis] - a[axis]) === 0 || sign(b[axis] - a[axis]) !== sign(d[axis] - c[axis])) continue;
        // A: slide S1 onto S3's line, moving the corner at p[k] along the previous segment.
        const before = p[k - 1]!; const movedA = { ...a, [cross]: c[cross] };
        if (sign(before[cross] - a[cross]) === sign(before[cross] - movedA[cross]) || near(before[cross], movedA[cross])) make([...p.slice(0, k), movedA, ...p.slice(k + 3)]);
        // B: slide S3 onto S1's line, moving p[k+3] along the following segment (never an endpoint).
        if (k + 3 < n) {
            const after = p[k + 4]!; const movedB = { ...d, [cross]: b[cross] };
            if (sign(after[cross] - d[cross]) === sign(after[cross] - movedB[cross]) || near(after[cross], movedB[cross])) make([...p.slice(0, k + 1), movedB, ...p.slice(k + 4)]);
        }
    }
    return result.sort((x, y) => x.points.length - y.points.length);
}

/** Remove one-lane steps from a finished, valid route set; every change is re-validated, nothing partial is kept. */
export async function straighten(scene: Scene, paths: readonly CompletePath[], choices: ReadonlyMap<string, SideChoice>, reverse: boolean, slotVariant: number, work: Work): Promise<CompletePath[]> {
    scene.reservations.paths.clear();
    if (!allocatePorts(scene, choices, reverse, slotVariant).ok) return [...paths];
    const lanes = new LaneReservations(scene); lanes.restore(paths);
    const limit = 4 * scene.config.edgeSpacing; const ids = scene.edges.map((edge) => edge.id).sort();
    work.phaseLimit = work.stats.work + 3 * ids.length + 16;
    try {
        for (let pass = 0; pass < 3; pass++) {
            let changed = false;
            for (const id of ids) {
                await work.checkpoint();
                for (const candidate of stepCandidates(scene.reservations.paths.get(id)!, limit)) if (lanes.accept(candidate)) { changed = true; break; }
            }
            if (!changed) break;
        }
    } catch (error) {
        // Optional polish: every accepted step is already valid, so a spent budget just stops early.
        if (!(error instanceof WorkStopped) || error.kind === "cancelled") throw error;
    }
    const result = scene.edges.map((edge) => scene.reservations.paths.get(edge.id)!);
    return validatePaths(scene, result).length ? [...paths] : result;
}
