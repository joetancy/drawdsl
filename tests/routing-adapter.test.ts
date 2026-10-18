import assert from "node:assert/strict";
import test from "node:test";
import { AvoidLib } from "libavoid-js";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import { initRouter, routeEdges } from "../src/layout/libavoid.js";
import { positionDocument } from "../src/layout/placement.js";
import type { AstEdge } from "../src/model.js";
import { parseDsl } from "../src/parser.js";

test("router initialization shares pending loads and retries after a failed load", async () => {
    const load = AvoidLib.load;
    let rejectLoad!: (error: Error) => void;
    let loads = 0;
    AvoidLib.load = () => {
        loads++;
        return new Promise<void>((_resolve, reject) => { rejectLoad = reject; });
    };
    try {
        const first = initRouter();
        assert.equal(initRouter(), first);
        assert.equal(loads, 1);
        rejectLoad(new Error("WASM unavailable"));
        await assert.rejects(first, /WASM unavailable/);
    } finally {
        AvoidLib.load = load;
    }
    await initRouter();
});

for (const quality of ["fast", "beautiful"] as const) {
    test(`direct ${quality} routing preserves pinned sides and obstacles across repeated sessions`, async () => {
        const ast = parseDsl("core:box source\ncore:box target\ncore:box blocker\nR:source --> L:target\nsource --> source");
        const nodes = positionDocument(ast);
        Object.assign(nodes[0]!, { x: 0, y: 0, width: 80, height: 80 });
        Object.assign(nodes[1]!, { x: 500, y: 0, width: 80, height: 80 });
        Object.assign(nodes[2]!, { x: 250, y: -50, width: 80, height: 180 });
        const routes = await routeEdges(nodes, ast.edges, DEFAULT_LAYOUT_CONFIG, quality);
        assert.equal(routes.size, 1);
        const route = routes.get(ast.edges[0]!.id)!;
        assert.equal(route.sourcePoint.x, 80);
        assert.equal(route.targetPoint.x, 500);
        const points = [route.sourcePoint, ...route.bendPoints, route.targetPoint];
        for (let i = 1; i < points.length; i++) {
            const start = points[i - 1]!;
            const end = points[i]!;
            assert.ok(start.x === end.x || start.y === end.y);
            const crosses = start.x === end.x
                ? start.x > 250 && start.x < 330 && Math.max(start.y, end.y) > -50 && Math.min(start.y, end.y) < 130
                : start.y > -50 && start.y < 130 && Math.max(start.x, end.x) > 250 && Math.min(start.x, end.x) < 330;
            assert.equal(crosses, false);
        }
        const invalid: AstEdge = { ...ast.edges[0]!, target: "missing" };
        await assert.rejects(routeEdges(nodes, [invalid], DEFAULT_LAYOUT_CONFIG, quality), /Missing routing endpoint/);
        assert.deepEqual(await routeEdges(nodes, ast.edges, DEFAULT_LAYOUT_CONFIG, quality), routes);
    });
}
