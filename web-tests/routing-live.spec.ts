import { expect, test } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { compileDrawDsl } from "../src/compiler.js";
import { layoutDocument } from "../src/layout/index.js";
import { createScene } from "../src/layout/router/scene.js";
import { serializedGeometry } from "../src/layout/router/serialization.js";
import { validatePaths } from "../src/layout/router/validate.js";
import { simplify } from "../src/layout/router/geometry.js";
import { ROUTED_GEOMETRY_PRECISION } from "../src/render/geometry-policy.js";
import { parseDsl } from "../src/parser.js";
import type { CompletePath } from "../src/layout/router/types.js";

test("native viewer preserves validated paths, nested bounds and hidden layers", async ({ page }, testInfo) => {
    test.skip(process.env.DRAWDSL_LIVE_VIEWER !== "1", "Actual viewer requires network access");
    test.setTimeout(180_000);
    await page.goto("./#dsl=core%3Abox%20starter");
    await expect(page.locator("#preview-status")).toHaveText("Up to date", { timeout: 60_000 });
    const extra: Record<string, string> = {
        "automatic-capacity": await readFile("tests/fixtures/routing/regressions/automatic-capacity.drawdsl", "utf8"),
        example: await readFile("examples/example.drawdsl", "utf8"),
        flows: await readFile("examples/flows.drawdsl", "utf8"),
        "labels-and-styles": 'core:box a "API"\ncore:box b "Store"\nlayer requests "Requests" [color=#2563EB, width=3] {\n a <--> b : Request & response\n}\nlayer hidden "Events" [visible=false] {\n a -.-> b [color=#15803D, width=2] : Notify\n}',
        "cloud-facing": "aws:lambda a\naws:sqs b\na --> b",
        "cloud-container": "aws:vpc group {\n aws:lambda a\n}\naws:sqs b\ngroup --> b\na --> b",
    };
    for (const name of ["facing", "stacked", "repeated", "mixed-fan", "hidden-flow", "self-loops", "nested", "container-endpoint", "explicit-sides", "greedy-trap", "marked-capacity", ...Object.keys(extra)]) {
        const source = extra[name] ?? await readFile(`tests/fixtures/routing/${name}.drawdsl`, "utf8");
        const ast = parseDsl(source, { edgeSpacing: 10 });
        const layout = await layoutDocument(ast);
        const scene = createScene(layout.nodes, ast.edges, ast.layout);
        const planned: CompletePath[] = layout.edges.map((edge) => {
            const side = (source: boolean) => {
                const point = source ? edge.sourcePoint! : edge.targetPoint!; const node = scene.byId.get(source ? edge.source : edge.target)!;
                return Math.abs(point.x - node.x) < 1e-6 ? "left" as const : Math.abs(point.x - node.x - node.width) < 1e-6 ? "right" as const : Math.abs(point.y - node.y) < 1e-6 ? "top" as const : "bottom" as const;
            };
            return { edgeId: edge.id, sourceSide: side(true), targetSide: side(false), points: [edge.sourcePoint!, ...edge.points, edge.targetPoint!] };
        });
        const effective = serializedGeometry(scene, planned, ROUTED_GEOMETRY_PRECISION);
        const xml = await compileDrawDsl(source);
        const captured = await page.evaluate(async ({ xml, edgeIds, nodeIds }) => {
            const element = document.createElement("div"); element.className = "mxgraph";
            element.dataset.mxgraph = JSON.stringify({ xml, nav: true, resize: true, toolbar: "zoom" });
            document.querySelector("#preview")!.replaceChildren(element);
            const viewer = await new Promise<any>((resolve) => window.GraphViewer!.createViewerForElement!(element, resolve));
            const graph = viewer.graph as any; const model = graph.getModel();
            const stored = edgeIds.map((id) => JSON.stringify(model.getCell(id).geometry));
            // Hidden edges must have actual rendered states, not absent-state passes.
            for (const cell of Object.values(model.cells) as any[]) if (cell.parent?.id === "0") model.setVisible(cell, true);
            graph.refresh(); graph.view.validate();
            const view = graph.view;
            const paths = edgeIds.map((id) => {
                const cell = model.getCell(id); const state = view.getState(cell);
                if (!state || !state.absolutePoints?.length) throw new Error(`Missing actual route for ${id}`);
                return { id, points: state.absolutePoints.map((p: { x: number; y: number } | null) => {
                    if (!p) throw new Error(`Null actual point for ${id}`);
                    return { x: p.x / view.scale - view.translate.x, y: p.y / view.scale - view.translate.y };
                }), native: cell.edge && !!cell.source && !!cell.target && cell.geometry.relative, label: cell.value, renderedLabel: state.text?.node.textContent ?? "", parent: cell.parent?.id, style: cell.style };
            });
            const nodes = nodeIds.map((id) => { const state = view.getState(model.getCell(id)); if (!state) throw new Error(`Missing node ${id}`); return { id, x: state.x / view.scale - view.translate.x, y: state.y / view.scale - view.translate.y, width: state.width / view.scale, height: state.height / view.scale }; });
            for (const cell of Object.values(model.cells) as any[]) if (cell.parent?.id === "0" && cell.id !== "1") model.setVisible(cell, false);
            graph.refresh(); graph.view.validate();
            const after = edgeIds.map((id) => JSON.stringify(model.getCell(id).geometry));
            for (const cell of Object.values(model.cells) as any[]) if (cell.parent?.id === "0") model.setVisible(cell, true);
            graph.refresh(); graph.view.validate();
            return { paths, nodes, stored, after, svg: new XMLSerializer().serializeToString(graph.getSvg(null, 1, 10)) };
        }, { xml, edgeIds: ast.edges.map((edge) => edge.id), nodeIds: layout.nodes.filter((node) => node.definition.render !== false && !node.definition.layoutOnly).map((node) => node.id) });
        expect(captured.after, name).toEqual(captured.stored);
        const rendered = effective.paths.map((path) => ({ ...path, points: simplify(captured.paths.find((p) => p.id === path.edgeId)!.points) }));
        for (const path of rendered) {
            const expected = simplify(effective.paths.find((p) => p.edgeId === path.edgeId)!.points);
            expect(path.points.length, `${name} ${path.edgeId} viewer point count`).toBe(expected.length);
            for (let i = 0; i < expected.length; i++) {
                expect(path.points[i]!.x, `${name} ${path.edgeId} x[${i}]`).toBeCloseTo(expected[i]!.x, 6);
                expect(path.points[i]!.y, `${name} ${path.edgeId} y[${i}]`).toBeCloseTo(expected[i]!.y, 6);
            }
        }
        expect(validatePaths(effective.scene, rendered), name).toEqual([]);
        for (const node of captured.nodes) {
            const expected = effective.scene.byId.get(node.id)!;
            for (const key of ["x", "y", "width", "height"] as const) expect(node[key], `${name} ${node.id}.${key}`).toBeCloseTo(expected[key], 6);
        }
        expect(captured.paths.every((p) => p.native), name).toBe(true);
        for (const path of captured.paths) {
            const edge = ast.edges.find((edge) => edge.id === path.id)!;
            expect(path.label, `${name} editable label`).toBe((edge.label ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
            expect(path.renderedLabel, `${name} actual caption`).toContain(edge.label ?? "");
            expect(path.parent).toBe(`layer:${edge.layerId ?? "connections"}`);
            if (edge.color) expect(path.style).toContain(`strokeColor=${edge.color};`);
            expect(path.style).toContain(`strokeWidth=${edge.width ?? 1};`);
            expect(path.style).toContain(`endArrow=${["-->", "-.->", "<-->", "<-.->"].includes(edge.operator) ? "block" : "none"};`);
        }
        if (process.env.DRAWDSL_CAPTURE_CANDIDATE === "1") {
            await mkdir("tests/fixtures/routing/candidate-render", { recursive: true });
            await writeFile(`tests/fixtures/routing/candidate-render/${name}.json`, JSON.stringify(captured, null, 2) + "\n");
            await writeFile(`tests/fixtures/routing/candidate-render/${name}.svg`, captured.svg);
            const render = await page.context().newPage();
            await render.setContent(captured.svg);
            await render.locator("svg").screenshot({ path: `tests/fixtures/routing/candidate-render/${name}.png` });
            await render.close();
        }
        await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    }
});
