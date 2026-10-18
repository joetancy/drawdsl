import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import type { AstEdge, FlatLayoutNode, Point } from "../src/model.js";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";
import { createScene } from "../src/layout/router/scene.js";
import { serializedGeometry } from "../src/layout/router/serialization.js";
import { validatePaths, validateAddition } from "../src/layout/router/validate.js";
import { containerStrokeWidth } from "../src/render/node-metrics.js";
import type { CompletePath, DiagnosticCategory } from "../src/layout/router/types.js";
import { SpatialIndex, segments, intersection, simplify } from "../src/layout/router/geometry.js";

const definition = parseDsl("core:box a").nodes[0]!.definition;
const node = (id: string, x = 0, y = 0, width = 80, height = 80): FlatLayoutNode => ({ id, x, y, width, height, definition, symbol: { namespace: "core", name: "box" }, label: id, declarationOrder: 0 });
const edge = (id = "e", source = "a", target = "b"): AstEdge => ({ id, source, target, operator: "---", width: 2, declarationOrder: 0 });
const path = (edgeId = "e", y = 40): CompletePath => ({ edgeId, sourceSide: "right", targetSide: "left", points: [{ x: 80, y }, { x: 400, y }] });
const scene = (edges = [edge()], nodes = [node("a"), node("b", 400)]) => createScene(nodes, edges, { ...DEFAULT_LAYOUT_CONFIG, edgeSpacing: 10 });
const categories = (paths: readonly CompletePath[], input = scene()): DiagnosticCategory[] => validatePaths(input, paths).map((d) => d.category);

for (const [name, paths, expected] of [
    ["missing", [], "missing"],
    ["duplicate", [path(), path()], "duplicate"],
    ["non-finite", [{ ...path(), points: [{ x: 80, y: NaN }, { x: 400, y: 40 }] }], "non-finite"],
    ["zero segment", [{ ...path(), points: [{ x: 80, y: 40 }, { x: 80, y: 40 }, { x: 400, y: 40 }] }], "zero-length"],
    ["diagonal", [{ ...path(), points: [{ x: 80, y: 40 }, { x: 400, y: 41 }] }], "diagonal"],
    ["wrong side", [{ ...path(), sourceSide: "left" }], "attachment"],
    ["wrong direction", [{ ...path(), points: [{ x: 80, y: 40 }, { x: 40, y: 40 }, { x: 40, y: 140 }, { x: 340, y: 140 }, { x: 340, y: 40 }, { x: 400, y: 40 }] }], "terminal-direction"],
    ["short terminal", [{ ...path(), points: [{ x: 80, y: 40 }, { x: 100, y: 40 }, { x: 100, y: 140 }, { x: 340, y: 140 }, { x: 340, y: 40 }, { x: 400, y: 40 }] }], "terminal-run"],
    ["corner footprint", [path("e", 5)], "capacity"],
    ["repeat section", [{ ...path(), points: [{ x: 80, y: 40 }, { x: 200, y: 40 }, { x: 160, y: 40 }, { x: 400, y: 40 }] }], "self-intersection"],
] as [string, CompletePath[], DiagnosticCategory][]) {
    test(`independent validator rejects ${name}`, () => { assert.ok(categories(paths).includes(expected)); });
}

test("valid direct and short direct routes pass without artificial terminal segmentation", () => {
    assert.deepEqual(categories([path()]), []);
    assert.deepEqual(validatePaths(scene([edge()], [node("a"), node("b", 100)]), [{ ...path(), points: [{ x: 80, y: 40 }, { x: 100, y: 40 }] }]), []);
});

test("shared spans include opposite traversal and short common source stubs", () => {
    const input = scene([edge(), edge("reverse", "b", "a")]);
    const reverse: CompletePath = { edgeId: "reverse", sourceSide: "left", targetSide: "right", points: [...path().points].reverse() };
    assert.ok(categories([path(), reverse], input).includes("shared-span"));
    const second = { ...path("other"), points: [{ x: 80, y: 40 }, { x: 140, y: 40 }, { x: 140, y: 60 }, { x: 400, y: 60 }] };
    assert.ok(categories([path(), second], scene([edge(), edge("other")])).includes("shared-span"));
});

test("cross-layer overlap is allowed, but geometry and obstacles are still validated", () => {
    const edges = [edge(), { ...edge("other"), layerId: "flow" }];
    assert.deepEqual(categories([path(), path("other")], scene(edges)), []);
    assert.deepEqual(validateAddition(scene(edges), [path()], path("other")), []);
    assert.ok(categories([path(), path("other")], scene([edges[0]!, { ...edges[1]!, layerId: "connections" }])).includes("shared-span"));
    assert.ok(categories([path()], scene(edges)).includes("missing"));
    assert.ok(categories([path(), path("other")], scene(edges, [node("a"), node("b", 400), node("obstacle", 200)])).includes("obstacle"));
    assert.ok(categories([path(), { ...path("other"), points: [{ x: 80, y: 40 }, { x: 400, y: 41 }] }], scene(edges)).includes("diagonal"));
});

test("parallel pitch, corner proximity, and marked terminal capacity are enforced", () => {
    assert.ok(categories([path(), path("other", 49)], scene([edge(), edge("other")])).includes("pitch"));
    const marked = { ...edge(), operator: "-->" as const };
    assert.ok(categories([path(), path("other", 55)], scene([marked, { ...marked, id: "other" }])).includes("capacity"));
});

test("endpoint icons block all non-terminal segments and unrelated boxes block routes", () => {
    const obstacle = scene([edge()], [node("a"), node("b", 400), node("obstacle", 200)]);
    assert.ok(categories([path()], obstacle).includes("obstacle"));
    const backtrack = { ...path(), points: [{ x: 80, y: 40 }, { x: 140, y: 40 }, { x: 140, y: -40 }, { x: 40, y: -40 }, { x: 40, y: 40 }, { x: 400, y: 40 }] };
    assert.ok(categories([backtrack]).includes("obstacle"));
});

test("isolated perpendicular crossings pass; near bends, T-junctions and coincident crossings fail", () => {
    const vertical: CompletePath = { edgeId: "v", sourceSide: "bottom", targetSide: "top", points: [{ x: 240, y: -220 }, { x: 240, y: 300 }] };
    const input = scene([edge(), edge("v", "c", "d")], [node("a"), node("b", 400), node("c", 200, -300), node("d", 200, 300)]);
    assert.deepEqual(categories([path(), vertical], input), []);
    const touching = { ...vertical, points: [{ x: 80, y: -220 }, { x: 80, y: 300 }] };
    assert.ok(categories([path(), touching], input).includes("touch"));
    const nearBend = { ...vertical, points: [{ x: 85, y: -220 }, { x: 85, y: 300 }] };
    assert.ok(categories([path(), nearBend], input).includes("crossing"));
    const third = { ...vertical, edgeId: "third" };
    assert.ok(categories([path(), vertical, third], scene([...input.edges, edge("third", "c", "d")], [...input.nodes])).includes("crossing"));
});

test("explicit self-loop geometry with two slots passes; repeated sections fail", () => {
    const loop: CompletePath = { edgeId: "loop", sourceSide: "right", targetSide: "left", points: [{ x: 80, y: 20 }, { x: 140, y: 20 }, { x: 140, y: 140 }, { x: -60, y: 140 }, { x: -60, y: 60 }, { x: 0, y: 60 }] };
    assert.deepEqual(categories([loop], scene([edge("loop", "a", "a")], [node("a")])), []);
});

test("negative fractional geometry passes, and effective serialized geometry is checked independently", () => {
    const a = node("a", -100.25, -50.75); const b = node("b", 200.25, -50.75);
    const direct: CompletePath = { ...path(), points: [{ x: -20.25, y: -10.75 }, { x: 200.25, y: -10.75 }] };
    const input = scene([edge()], [a, b]);
    assert.deepEqual(categories([direct], input), []);
    const effective = serializedGeometry(input, [direct]);
    assert.deepEqual(validatePaths(effective.scene, effective.paths), []);
    const fractional = scene([edge()], [node("a", 0, 0, 80, 83.3333), node("b", 400, 0.004, 80, 83.3333)]);
    const before = path("e", 30.0049);
    assert.deepEqual(categories([before], fractional), []);
    const rounded = serializedGeometry(fractional, [before], { coordinateDigits: 2, attachmentDigits: 4 });
    assert.ok(validatePaths(rounded.scene, rounded.paths).some((d) => d.category === "diagonal"));
});

test("scene preserves hierarchy, cached obstacle views, and node geometry", () => {
    const ast = parseDsl("core:group outer {\n core:box a\n}\ncore:group blocked {\n core:box hiddenChild\n}\ncore:box b\na --- b\na --- b");
    const nodes = positionDocument(ast); const before = structuredClone(nodes);
    const input = createScene(nodes, ast.edges, ast.layout);
    const obstacles = input.obstacles(ast.edges[0]!);
    assert.equal(input.obstacles(ast.edges[1]!), obstacles);
    assert.ok(!obstacles.some((n) => n.id === "outer"));
    assert.ok(obstacles.some((n) => n.id === "blocked"));
    assert.ok(!obstacles.some((n) => n.id === "hiddenChild"));
    assert.deepEqual(nodes, before);
    const a = input.byId.get("a")!;
    assert.ok(input.queryObstacles(ast.edges[0]!, a).some((n) => n.id === "a"));
});

test("parallel ancestor borders are checked even when the container is traversable", () => {
    const group = { ...node("group", -100, -100, 700, 200), definition: { ...definition, role: "container" as const } };
    const input = scene([edge()], [group, { ...node("a"), parentId: "group" }, node("b", 400)]);
    const close = { ...path(), points: [{ x: 80, y: 40 }, { x: 140, y: 40 }, { x: 140, y: 90 }, { x: 340, y: 90 }, { x: 340, y: 40 }, { x: 400, y: 40 }] };
    assert.ok(categories([close], input).includes("border"));
});

test("container border clearance includes effective stroke width and renderer style precedence", () => {
    const group = { ...node("group", -100, -100, 700, 200), definition: { ...definition, role: "container" as const, drawio: { ...definition.drawio, style: "strokeWidth=6;strokeColor=none", stroke: "#000000", styles: ["strokeWidth=8"] } } };
    assert.equal(containerStrokeWidth(group), 8);
    const input = scene([edge()], [group, { ...node("a"), parentId: "group" }, node("b", 400)]);
    const route = (y: number) => ({ ...path(), points: [{ x: 80, y: 40 }, { x: 140, y: 40 }, { x: 140, y }, { x: 340, y }, { x: 340, y: 40 }, { x: 400, y: 40 }] });
    assert.ok(categories([route(84)], input).includes("border"));
    assert.deepEqual(categories([route(83)], input), []);
    assert.equal(containerStrokeWidth({ ...group, definition: { ...group.definition, drawio: { ...group.definition.drawio, styles: ["strokeColor=none"] } } }), 0);
});

test("incremental validation still checks new crossings against existing crossing events", () => {
    const horizontal = path();
    const vertical: CompletePath = { edgeId: "v", sourceSide: "bottom", targetSide: "top", points: [{ x: 240, y: -220 }, { x: 240, y: 300 }] };
    const near: CompletePath = { ...vertical, edgeId: "near", points: [{ x: 249, y: -220 }, { x: 249, y: 300 }] };
    const input = scene([edge(), edge("v", "c", "d"), edge("near", "c", "d")], [node("a"), node("b", 400), node("c", 200, -300), node("d", 200, 300)]);
    assert.deepEqual(validatePaths(input, [horizontal, vertical], false), []);
    assert.ok(validateAddition(input, [horizontal, vertical], near).some((diagnostic) => diagnostic.category === "crossing"));
});

test("geometry handles negative buckets and merges equivalent collinear runs", () => {
    const index = new SpatialIndex<string>(); index.add({ x: -2, y: -2, width: 4, height: 4 }, "near"); index.add({ x: 300, y: 300, width: 1, height: 1 }, "far");
    assert.deepEqual(index.query({ x: -1, y: -1, width: 2, height: 2 }), ["near"]);
    const points: Point[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }];
    assert.equal(simplify(points).length, 2);
    assert.deepEqual(intersection(segments(points, "a")[0]!, segments([{ x: 5, y: -5 }, { x: 5, y: 5 }], "b")[0]!), { x: 5, y: 0 });
});
