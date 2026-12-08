import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import type { AstEdge, FlatLayoutNode } from "../src/model.js";
import { routeScene } from "../src/layout/router/index.js";
import { hitsRect, segments } from "../src/layout/router/geometry.js";
import { DEFAULT_LABEL_METRICS } from "../src/render/node-metrics.js";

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
