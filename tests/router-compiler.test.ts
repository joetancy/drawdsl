import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { DslError } from "../src/model.js";
import { compileCandidateDrawDsl, layoutCandidateDocument } from "../src/layout/router/compiler.js";
import { parseDsl } from "../src/parser.js";
import { loadRoutingFixture } from "./router-harness.js";
import { ROUTED_GEOMETRY_PRECISION } from "../src/render/geometry-policy.js";
import { serializedGeometry } from "../src/layout/router/serialization.js";
import { createScene } from "../src/layout/router/scene.js";
import { validatePaths } from "../src/layout/router/validate.js";

for (const name of ["facing", "stacked", "repeated", "mixed-fan", "self-loops", "hidden-flow", "nested", "container-endpoint", "greedy-trap", "marked-capacity"]) {
    test(`candidate compiler preserves baseline placement and exports complete geometry: ${name}`, async () => {
        const fixture = await loadRoutingFixture(name);
        let routingTime = -1;
        const layout = await layoutCandidateDocument(parseDsl(fixture.source, { edgeSpacing: 10 }), { onRoutingTime: (time) => { routingTime = time; } });
        const baseline = JSON.parse(await readFile(new URL(`fixtures/routing/baseline/${name}.placement.json`, import.meta.url), "utf8"));
        assert.deepEqual(JSON.parse(JSON.stringify(layout.nodes.map(({ id, x, y, width, height, parentId }) => ({ id, x, y, width, height, parentId })))), baseline);
        assert.ok(routingTime >= 0);
        assert.ok(layout.edges.every((edge) => edge.sourcePoint && edge.targetPoint));
        const xml = await compileCandidateDrawDsl(fixture.source);
        assert.equal((xml.match(/edge="1"/g) ?? []).length, fixture.ast.edges.length);
        assert.equal((xml.match(/entryX=/g) ?? []).length, fixture.ast.edges.length);
        assert.equal((xml.match(/exitX=/g) ?? []).length, fixture.ast.edges.length);
        assert.match(xml, /drawdslSource=/);
    });
}

test("routing failures retain the edge ID and source line and never export partial XML", async () => {
    const fixture = await loadRoutingFixture("impossible-demand");
    await assert.rejects(compileCandidateDrawDsl(fixture.source), (error: unknown) => error instanceof DslError && !!error.line && error.message.includes("capacity") && error.message.includes("edge:"));
});

test("candidate spacing defaults to ten while explicit values and legacy defaults stay intact", () => {
    assert.equal(parseDsl("core:box a", { edgeSpacing: 10 }).layout.edgeSpacing, 10);
    assert.equal(parseDsl("edge-spacing 24\ncore:box a", { edgeSpacing: 10 }).layout.edgeSpacing, 24);
    assert.equal(parseDsl("core:box a").layout.edgeSpacing, 20);
});

test("candidate precision fixes normalized-attachment drift without relaxing tolerance", () => {
    const ast = parseDsl("core:box a\ncore:box b\na --- b"); const nodes = loadGeometry();
    function loadGeometry() {
        const definition = ast.nodes[0]!.definition;
        return [0, 1].map((i) => ({ id: i ? "b" : "a", x: i * 400, y: i * 0.004, width: 80, height: 83.3333, symbol: { namespace: "core", name: "box" }, definition, label: "", declarationOrder: i }));
    }
    const path = { edgeId: ast.edges[0]!.id, sourceSide: "right" as const, targetSide: "left" as const, points: [{ x: 80, y: 30.0049 }, { x: 400, y: 30.0049 }] };
    const scene = createScene(nodes, ast.edges, ast.layout);
    const legacy = serializedGeometry(scene, [path]); const candidate = serializedGeometry(scene, [path], ROUTED_GEOMETRY_PRECISION);
    assert.ok(validatePaths(legacy.scene, legacy.paths).some((diagnostic) => diagnostic.category === "diagonal"));
    assert.deepEqual(validatePaths(candidate.scene, candidate.paths), []);
});
