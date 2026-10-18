import assert from "node:assert/strict";
import test from "node:test";
import { makeDsl } from "../scripts/bench-fixtures.js";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";
import { routeDiagram, type RoutingStats } from "../src/layout/routing.js";

// Shared-container searches and nearby passage candidates use 23,369 units at 100 resources.
for (const [resources, workCeiling] of [[25, 5_000], [100, 25_000], [300, 150_000]]) {
    test(`retained ${resources}-resource routes remain complete within deterministic acceptance work`, async () => {
        const ast = parseDsl(makeDsl(resources!, 42));
        let stats: RoutingStats | undefined;
        const edges = await routeDiagram(positionDocument(ast), ast.edges, ast.layout, { onStats(value) { stats = value; } });
        assert.equal(edges.length, ast.edges.length);
        assert.ok(stats && stats.work <= workCeiling!, `Routing work ${stats?.work} exceeded ${workCeiling}`);
        assert.equal(stats.repairRounds, 1, "local slot allocation must avoid a full restart on retained fixtures");
        assert.deepEqual(stats.verticalFallbacks, []);
    });
}
