import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { loadRoutingFixture } from "./router-harness.js";

test("baseline fixtures keep placement snapshots separate from both route modes", async () => {
    const folder = new URL("fixtures/routing/", import.meta.url);
    const names = (await readdir(folder)).filter((file) => file.endsWith(".drawdsl")).sort();
    assert.equal(names.length, 20);
    for (const file of names) {
        const name = file.slice(0, -8);
        const { nodes, ast } = await loadRoutingFixture(name);
        const placement = JSON.parse(await readFile(new URL(`baseline/${name}.placement.json`, folder), "utf8"));
        assert.deepEqual(JSON.parse(JSON.stringify(nodes.map(({ id, x, y, width, height, parentId }) => ({ id, x, y, width, height, parentId })))), placement);
        for (const mode of ["fast", "beautiful"]) {
            const routes = JSON.parse(await readFile(new URL(`baseline/${name}.${mode}.json`, folder), "utf8"));
            assert.equal(routes.raw.length, ast.edges.length);
            assert.equal(routes.cleaned.length, ast.edges.length);
        }
    }
});

test("historical benchmark p95 has at least thirty samples in both modes at all retained sizes", async () => {
    const data = JSON.parse(await readFile(new URL("fixtures/routing/baseline/benchmarks.json", import.meta.url), "utf8"));
    assert.equal(data.results.length, 6);
    for (const result of data.results) assert.ok(result.runs >= 30);
    for (const name of ["facing", "stacked", "repeated", "nested", "hidden-flow", "self-loops"]) {
        const paths = JSON.parse(await readFile(new URL(`fixtures/routing/baseline/${name}.viewer.json`, import.meta.url), "utf8"));
        assert.ok(paths.length > 0);
        assert.ok(paths.every((path: { absolutePoints: unknown[] }) => path.absolutePoints.length >= 2));
    }
});
