import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import { DslError } from "../src/model.js";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";
import { routeDiagram } from "../src/layout/routing.js";
import { routeScene } from "../src/layout/router/index.js";
import { createScene } from "../src/layout/router/scene.js";
import { validatePaths } from "../src/layout/router/validate.js";

test("the public router validates complete pinned and loop routes across fresh sessions", async () => {
    const ast = parseDsl("core:box a\ncore:box b\ncore:box obstacle\nR:a --> L:b\na --> a");
    const nodes = positionDocument(ast);
    Object.assign(nodes[0]!, { x: 0, y: 0 }); Object.assign(nodes[1]!, { x: 500, y: 0 }); Object.assign(nodes[2]!, { x: 250, y: -50, height: 180 });
    const first = await routeDiagram(nodes, ast.edges, ast.layout);
    assert.equal(first.length, ast.edges.length);
    assert.deepEqual(await routeDiagram(nodes, ast.edges, ast.layout), first);
    assert.equal(first[0]!.sourcePoint!.x, nodes[0]!.width);
    assert.equal(first[0]!.targetPoint!.x, 500);
    await assert.rejects(routeDiagram(nodes, [{ ...ast.edges[0]!, target: "missing", line: 4 }], ast.layout), (error: unknown) => error instanceof DslError && error.line === 4 && /missing routing endpoint/.test(error.message));
});

test("explicit edge-spacing is an enforced minimum for the sole production router", async () => {
    const ast = parseDsl("edge-spacing 30\ncore:box a\ncore:box b\na --- b\na --- b\na --- b");
    assert.equal(DEFAULT_LAYOUT_CONFIG.edgeSpacing, 10);
    const nodes = positionDocument(ast); const edges = await routeDiagram(nodes, ast.edges, ast.layout);
    const positions = edges.map((edge) => edge.sourcePoint!.y).sort((a, b) => a - b);
    assert.ok(positions.slice(1).every((value, i) => value - positions[i]! >= 30));
    assert.deepEqual(validatePaths(createScene(nodes, ast.edges, ast.layout), edges.map((edge) => ({ edgeId: edge.id, sourceSide: "right", targetSide: "left", points: [edge.sourcePoint!, ...edge.points, edge.targetPoint!] }))), []);
});

test("a failed layer never publishes partial success from earlier layers", async () => {
    const ast = parseDsl("core:box a\ncore:box b\nlayer good {\na --> b\n}\nlayer bad {\n" + Array(5).fill("a --> R:b").join("\n") + "\n}");
    const nodes = positionDocument(ast); let reports = 0;
    const outcome = await routeScene(nodes, ast.edges, ast.layout, { onStats() { reports++; } });
    assert.equal(outcome.kind, "blocked");
    assert.ok(!("paths" in outcome));
    assert.match(outcome.reason, /Layer bad:/);
    assert.equal(reports, 1);
    await assert.rejects(routeDiagram(nodes, ast.edges, ast.layout), (error: unknown) => error instanceof DslError && !!error.line && /Layer bad:/.test(error.message));
});
