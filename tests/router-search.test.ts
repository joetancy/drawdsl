import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import type { AstEdge, FlatLayoutNode, NodeSide, Point } from "../src/model.js";
import { parseDsl } from "../src/parser.js";
import { createScene } from "../src/layout/router/scene.js";
import { packSide, singleEdgeTerminals } from "../src/layout/router/ports.js";
import { routeSingle } from "../src/layout/router/single.js";
import { Work } from "../src/layout/router/search.js";
import { emptyStats, ROUTING_POLICY, type Scene } from "../src/layout/router/types.js";
import { validatePaths } from "../src/layout/router/validate.js";

const definition = parseDsl("core:box a").nodes[0]!.definition;
const box = (id: string, x: number, y: number): FlatLayoutNode => ({ id, x, y, width: 80, height: 80, symbol: { namespace: "core", name: "box" }, definition, label: id, declarationOrder: 0 });
const edge = (sourceSide?: NodeSide, targetSide?: NodeSide): AstEdge => ({ id: "e", source: "a", target: "b", operator: "---", width: 2, declarationOrder: 0, sourceSide, targetSide });
const makeScene = (nodes: FlatLayoutNode[], e = edge()): Scene => createScene(nodes, [e], { ...DEFAULT_LAYOUT_CONFIG, edgeSpacing: 10 });

/** Independent dense lattice BFS: no visibility/search/geometry implementation is shared. */
function referenceFeasible(scene: Scene, e: AstEdge, sourceSide: NodeSide, targetSide: NodeSide): boolean {
    const vectors: Record<NodeSide, Point> = { right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };
    const terminal = (id: string, side: NodeSide): Point => {
        const n = scene.byId.get(id)!; const v = vectors[side];
        return { x: n.x + n.width / 2 + v.x * (n.width / 2 + 40), y: n.y + n.height / 2 + v.y * (n.height / 2 + 40) };
    };
    const start = terminal(e.source, sourceSide); const end = terminal(e.target, targetSide);
    const queue = [start]; const seen = new Set([`${start.x}:${start.y}`]);
    const clear = (a: Point, b: Point): boolean => scene.nodes.every((n) => {
        const left = n.x - 13; const right = n.x + n.width + 13; const top = n.y - 13; const bottom = n.y + n.height + 13;
        return a.y === b.y ? !(a.y > top && a.y < bottom && Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right) : !(a.x > left && a.x < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom);
    });
    for (let i = 0; i < queue.length; i++) {
        const p = queue[i]!;
        if (p.x === end.x && p.y === end.y) return true;
        for (const v of Object.values(vectors)) {
            const next = { x: p.x + v.x * 10, y: p.y + v.y * 10 }; const key = `${next.x}:${next.y}`;
            if (next.x < -200 || next.x > 800 || next.y < -200 || next.y > 500 || seen.has(key) || !clear(p, next)) continue;
            seen.add(key); queue.push(next);
        }
    }
    return false;
}

for (const source of ["right", "left", "top", "bottom"] as const) for (const target of ["right", "left", "top", "bottom"] as const) {
    test(`single-edge ${source} to ${target} agrees with independent dense reference`, async () => {
        const e = edge(source, target);
        const scene = makeScene([box("a", 0, 0), box("b", 500, 0), box("obstacle", 250, -40)], e);
        assert.equal(referenceFeasible(scene, e, source, target), true);
        const path = await routeSingle(scene, e, new Work(scene, emptyStats()));
        assert.ok(path, `${source} to ${target} must be present in the support graph`);
        assert.deepEqual(validatePaths(scene, [path]), []);
    });
}

test("stacked nodes use horizontal U routes and preserve fractional negative placement", async () => {
    const nodes = [box("a", -100.25, -50.75), box("b", -100.25, 200.25)];
    const before = structuredClone(nodes); const scene = makeScene(nodes); const stats = emptyStats();
    const path = await routeSingle(scene, scene.edges[0]!, new Work(scene, stats));
    assert.ok(path);
    assert.ok(["right", "left"].includes(path.sourceSide));
    assert.ok(["right", "left"].includes(path.targetSide));
    assert.equal(path.sourceSide, path.targetSide);
    assert.deepEqual(validatePaths(scene, [path]), []);
    assert.deepEqual(nodes, before);
});

test("direct short routes do not acquire terminal-stub backtracking", async () => {
    const scene = makeScene([box("a", 0, 0), box("b", 100, 0)]);
    const path = await routeSingle(scene, scene.edges[0]!, new Work(scene, emptyStats()));
    assert.ok(path); assert.equal(path.points.length, 2);
});

test("nearby offset endpoints do not detour around a distant node", async () => {
    const e = edge("right", "left");
    const scene = makeScene([box("a", 0, 0), box("b", 300, 20), box("distant", 600, 5000)], e);
    const path = await routeSingle(scene, e, new Work(scene, emptyStats()));
    assert.ok(path);
    assert.ok(path.points.every((p) => p.y >= 40 && p.y <= 60), JSON.stringify(path.points));
    assert.deepEqual(validatePaths(scene, [path]), []);
});

test("a horizontal source can reach a pinned bottom port without an expensive grid search", async () => {
    const group = parseDsl("core:group g {\n}").nodes[0]!;
    const nodes = [
        { ...box("g", 1353.5, 5332), symbol: group.symbol, definition: group.definition, width: 320, height: 160 },
        { ...box("b", 1433.5, 5372), width: 160, parentId: "g" },
        { ...box("a", 2309.5, 5374), width: 78, height: 76 },
        box("obstacle", 1753.5, 5372),
    ];
    const before = structuredClone(nodes); const e = edge("left", "bottom");
    const scene = createScene(nodes, [e], { ...DEFAULT_LAYOUT_CONFIG, edgeSpacing: 16 }, { ...ROUTING_POLICY, maxSearchExpansions: 1 });
    const stats = emptyStats(); const path = await routeSingle(scene, e, new Work(scene, stats));
    assert.ok(path);
    assert.equal(path.sourceSide, "left"); assert.equal(path.targetSide, "bottom");
    assert.deepEqual(validatePaths(scene, [path]), []);
    assert.equal(stats.searchExpansions, 0, "the short validated corridor should bypass A*");
    assert.deepEqual(nodes, before);
});

for (const blocked of [false, true]) test(`shared ancestor routing ${blocked ? "leaves only when blocked" : "stays inside despite a shorter outside path"}`, async () => {
    const group = parseDsl("core:group g {\n}").nodes[0]!;
    const container: FlatLayoutNode = { ...box("g", 0, 0), symbol: group.symbol, definition: group.definition, width: 800, height: 600 };
    const nodes = [container,
        { ...box("left", 40, 40), symbol: group.symbol, definition: group.definition, width: 180, height: 180, parentId: "g" },
        { ...box("right", 580, 40), symbol: group.symbol, definition: group.definition, width: 180, height: 180, parentId: "g" },
        { ...box("a", 80, 80), parentId: "left" }, { ...box("b", 620, 80), parentId: "right" },
        { ...box("wall", 330, 0), width: 100, height: blocked ? 600 : 400, parentId: "g" }];
    const e = edge("right", "left"); const scene = makeScene(nodes, e);
    const path = await routeSingle(scene, e, new Work(scene, emptyStats()));
    assert.ok(path);
    assert.equal(path.points.every((p) => p.x >= 0 && p.x <= 800 && p.y >= 0 && p.y <= 600), !blocked, JSON.stringify(path.points));
    assert.deepEqual(validatePaths(scene, [path]), []);
});

test("configured endpoint clearance controls distance to a bend independently of obstacle clearance", async () => {
    const e = edge("right", "right");
    const scene = createScene([box("a", 0, 0), box("b", 0, 300)], [e], { ...DEFAULT_LAYOUT_CONFIG, edgeEndpointClearance: 60 });
    const path = await routeSingle(scene, e, new Work(scene, emptyStats()));
    assert.ok(path);
    assert.ok(Math.abs(path.points[1]!.x - path.points[0]!.x) >= 60);
    assert.ok(Math.abs(path.points.at(-2)!.x - path.points.at(-1)!.x) >= 60);
    assert.deepEqual(validatePaths(scene, [path]), []);
});

test("self-loops have explicit geometry and distinct attachments", async () => {
    const e = { ...edge(), target: "a" }; const scene = makeScene([box("a", 0, 0)], e);
    const path = await routeSingle(scene, e, new Work(scene, emptyStats()));
    assert.ok(path); assert.notDeepEqual(path.points[0], path.points.at(-1));
    assert.deepEqual(validatePaths(scene, [path]), []);
});

test("dynamic packing uses stroke capacity and larger marked footprints", () => {
    const scene = makeScene([box("a", 0, 0), box("b", 400, 0)]);
    assert.deepEqual(packSide(scene, 80, Array(7).fill(2)), [10, 20, 30, 40, 50, 60, 70]);
    assert.deepEqual(packSide(scene, 80, Array(6).fill(4)), [10, 22, 34, 46, 58, 70]);
    assert.deepEqual(packSide(scene, 80, Array(3).fill(16)), [16, 40, 64]);
    assert.equal(packSide(scene, 80, Array(4).fill(16)), undefined);
    assert.ok(singleEdgeTerminals(scene, scene.edges[0]!, "right", "left"));
});

test("blocked explicit terminal access fails without guessed fallback geometry", async () => {
    const e = edge("right", "left"); const scene = makeScene([box("a", 0, 0), box("b", 500, 0), box("blocker", 90, 0)], e);
    assert.equal(referenceFeasible(scene, e, "right", "left"), false);
    const stats = emptyStats();
    assert.equal(await routeSingle(scene, e, new Work(scene, stats)), undefined);
    assert.equal(stats.searchExpansions, 0, "a blocked mandatory access run must fail before searching");
});
