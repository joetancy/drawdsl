import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import type { AstEdge, FlatLayoutNode } from "../src/model.js";
import { routeScene } from "../src/layout/router/index.js";
import { hitsRect, segments } from "../src/layout/router/geometry.js";
import { DEFAULT_LABEL_METRICS } from "../src/render/node-metrics.js";
import { stepCandidates } from "../src/layout/router/straighten.js";

const definition = { role: "resource", drawio: { shape: "rectangle" } } as const;
const node = (id: string, x: number, label: string): FlatLayoutNode => ({ id, x, y: 0, width: 80, height: 80, definition, symbol: { namespace: "aws", name: "lambda" }, label, declarationOrder: x });

test("routes avoid the label drawn below a node they pass", async () => {
    const label = "a-very-long-middle-node-label";
    // The wide blocker above leaves only the lane below b, where its label hangs.
    const nodes = [node("a", 0, "a"), node("b", 240, label), node("c", 480, "c"), { ...node("up", 100, ""), x: 100, y: -140, width: 500, height: 120 }];
    const edge: AstEdge = { id: "e", source: "a", target: "c", sourceSide: "right", targetSide: "left", operator: "-->", declarationOrder: 0 };
    const result = await routeScene(nodes, [edge], DEFAULT_LAYOUT_CONFIG);
    assert.equal(result.kind, "ok", result.kind === "ok" ? "" : result.reason);
    if (result.kind !== "ok") return;
    const { charWidth, lineHeight, gap, padding } = DEFAULT_LABEL_METRICS;
    const width = label.length * charWidth + padding;
    const strip = { x: 280 - width / 2, y: 80 + gap, width, height: lineHeight };
    for (const segment of segments(result.paths[0]!.points, "e")) assert.equal(hitsRect(segment, strip), false);
});

test("facing ports across a long clear gap align so the edge runs straight", async () => {
    const nodes = [node("a", 0, "a"), { ...node("b", 400, "b"), y: 30 }];
    const edge: AstEdge = { id: "e", source: "a", target: "b", operator: "-->", declarationOrder: 0 };
    const result = await routeScene(nodes, [edge], DEFAULT_LAYOUT_CONFIG);
    assert.equal(result.kind, "ok", result.kind === "ok" ? "" : result.reason);
    if (result.kind === "ok") assert.equal(result.paths[0]!.points.length, 2);
});

test("one-lane steps are offered as straighter candidates with endpoints unchanged", () => {
    const points = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 50 }, { x: 56, y: 50 }, { x: 56, y: 120 }, { x: 100, y: 120 }];
    const found = stepCandidates({ edgeId: "e", sourceSide: "right", targetSide: "left", points }, 64);
    assert.ok(found.length >= 1);
    for (const candidate of found) {
        assert.ok(candidate.points.length < points.length);
        assert.deepEqual(candidate.points[0], points[0]);
        assert.deepEqual(candidate.points.at(-1), points.at(-1));
        assert.ok(candidate.points.every((p, i) => !i || p.x === candidate.points[i - 1]!.x || p.y === candidate.points[i - 1]!.y));
    }
    assert.deepEqual(stepCandidates({ edgeId: "e", sourceSide: "right", targetSide: "left", points }, 8), []);
});
