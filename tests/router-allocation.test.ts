import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import type { AstEdge, FlatLayoutNode } from "../src/model.js";
import { parseDsl } from "../src/parser.js";
import { routeAllocated } from "../src/layout/router/index.js";
import { createScene } from "../src/layout/router/scene.js";
import { LaneReservations } from "../src/layout/router/lanes.js";
import { initialChoices } from "../src/layout/router/planner.js";
import { allocatePorts } from "../src/layout/router/ports.js";
import { validatePaths } from "../src/layout/router/validate.js";
import { loadRoutingFixture } from "./router-harness.js";

for (const name of ["repeated", "mixed-fan", "width-2-capacity", "width-4-capacity", "marked-capacity", "shared-gap", "shared-bend", "hidden-flow", "self-loops", "wide-strokes", "nested", "container-endpoint"]) {
    test(`global slots and lanes validate ${name}`, async () => {
        const fixture = await loadRoutingFixture(name);
        const config = { ...fixture.ast.layout, edgeSpacing: 10 };
        const before = structuredClone(fixture.nodes);
        const outcome = await routeAllocated(fixture.nodes, fixture.ast.edges, config);
        assert.equal(outcome.kind, "ok", outcome.kind === "ok" ? "" : outcome.reason);
        if (outcome.kind !== "ok") return;
        assert.equal(outcome.paths.length, fixture.ast.edges.length);
        assert.deepEqual(validatePaths(createScene(fixture.nodes, fixture.ast.edges, config), outcome.paths), []);
        assert.deepEqual(fixture.nodes, before);
    });
}

function passage(count: number) {
    const definition = parseDsl("core:box a").nodes[0]!.definition;
    const node = (id: string, x: number, y: number, width = 80, height = 80): FlatLayoutNode => ({ id, x, y, width, height, definition, symbol: { namespace: "core", name: "box" }, label: "", declarationOrder: 0 });
    const nodes = [node("a", -200, 0), node("b", 600, 0), node("upper", 0, -80, 400), node("lower", 0, 80, 400)];
    const edges: AstEdge[] = Array.from({ length: count }, (_, i) => ({ id: `e${i}`, source: "a", target: "b", sourceSide: "right", targetSide: "left", operator: "---", width: 2, declarationOrder: i }));
    return { nodes, edges, config: { ...DEFAULT_LAYOUT_CONFIG, edgeSpacing: 10 } };
}

test("an 80-unit passage holds six width-2 lines and a seventh uses another passage", async () => {
    for (const count of [6, 7]) {
        const fixture = passage(count);
        const result = await routeAllocated(fixture.nodes, fixture.edges, fixture.config);
        assert.equal(result.kind, "ok", result.kind === "ok" ? "" : result.reason);
        if (result.kind !== "ok") continue;
        const inside = result.paths.filter((path) => path.points.slice(1).some((point, i) => {
            const previous = path.points[i]!;
            return point.y === previous.y && point.y >= 13 && point.y <= 67 && Math.min(point.x, previous.x) <= 200 && Math.max(point.x, previous.x) >= 200;
        }));
        assert.ok(inside.length <= 6);
        if (count === 6) assert.equal(inside.length, 6);
        else assert.ok(result.paths.some((path) => path.points.some((point) => point.y < -80 || point.y > 160)));
        assert.deepEqual(validatePaths(createScene(fixture.nodes, fixture.edges, fixture.config), result.paths), []);
    }
});

test("fixed-side capacity failure is demonstrated rather than silently reducing pitch", async () => {
    const fixture = await loadRoutingFixture("impossible-demand");
    const outcome = await routeAllocated(fixture.nodes, fixture.ast.edges, { ...fixture.ast.layout, edgeSpacing: 10 });
    assert.equal(outcome.kind, "blocked");
    assert.match(outcome.reason, /capacity/); assert.ok(outcome.edgeId);
});

test("mixed incoming/outgoing endpoints and hidden layers share one slot model", async () => {
    const fixture = await loadRoutingFixture("mixed-fan");
    const scene = createScene(fixture.nodes, fixture.ast.edges, { ...fixture.ast.layout, edgeSpacing: 10 });
    const allocation = allocatePorts(scene, initialChoices(scene));
    assert.equal(allocation.ok, true);
    const incident = [...scene.reservations.endpoints.values()].flat().filter((endpoint) => endpoint.nodeId === "a");
    assert.equal(incident.length, 4);
    assert.equal(new Set(incident.map((p) => `${p.point.x}:${p.point.y}`)).size, 4);
    const hidden = await loadRoutingFixture("hidden-flow");
    const first = await routeAllocated(hidden.nodes, hidden.ast.edges, { ...hidden.ast.layout, edgeSpacing: 10 });
    hidden.ast.layers.forEach((layer) => { layer.visible = !layer.visible; });
    const second = await routeAllocated(hidden.nodes, hidden.ast.edges, { ...hidden.ast.layout, edgeSpacing: 10 });
    assert.equal(first.kind, "ok"); assert.equal(second.kind, "ok");
    if (first.kind === "ok" && second.kind === "ok") assert.deepEqual(first.paths, second.paths);
});

test("invalid lane transactions never replace existing valid paths", async () => {
    const fixture = passage(2); const scene = createScene(fixture.nodes, fixture.edges, fixture.config);
    const lanes = new LaneReservations(scene);
    const first = { edgeId: "e0", sourceSide: "right" as const, targetSide: "left" as const, points: [{ x: -120, y: 30 }, { x: 600, y: 30 }] };
    assert.equal(lanes.accept(first), true);
    const before = structuredClone(lanes.paths());
    assert.equal(lanes.accept({ ...first, edgeId: "e1" }), false);
    assert.deepEqual(lanes.paths(), before);
});

test("short repeated marked connections align individual slots despite different terminal footprints", async () => {
    const fixture = passage(2);
    fixture.nodes = fixture.nodes.slice(0, 2).map((node, i) => ({ ...node, x: i * 160 }));
    fixture.edges = fixture.edges.map((edge) => ({ ...edge, operator: "-->" as const, width: 1 }));
    const result = await routeAllocated(fixture.nodes, fixture.edges, fixture.config);
    assert.equal(result.kind, "ok");
    if (result.kind !== "ok") return;
    assert.ok(result.paths.every((path) => path.points.length === 2));
    assert.deepEqual(validatePaths(createScene(fixture.nodes, fixture.edges, fixture.config), result.paths), []);
});

for (const operator of ["-->", "<-->", "-.->", "<-.->"] as const) {
    test(`repeated marked self-loops reserve both terminal envelopes for ${operator}`, async () => {
        const fixture = await loadRoutingFixture("self-loops");
        const edges = fixture.ast.edges.map((edge) => ({ ...edge, operator }));
        const result = await routeAllocated(fixture.nodes, edges, { ...fixture.ast.layout, edgeSpacing: 10 });
        assert.equal(result.kind, "ok");
        if (result.kind === "ok") assert.deepEqual(validatePaths(createScene(fixture.nodes, edges, { ...fixture.ast.layout, edgeSpacing: 10 }), result.paths), []);
    });
}
