import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { edgeMetrics } from "../src/render/edge-metrics.js";

test("native block markers fit the shared conservative terminal footprints", async ({ page }) => {
    test.skip(process.env.DRAWDSL_LIVE_VIEWER !== "1", "Actual viewer requires network access");
    test.setTimeout(90_000);
    await page.route("https://viewer.diagrams.net/js/viewer-static.min.js", async (route) => {
        const response = await route.fetch({ timeout: 60_000 });
        await route.fulfill({ response, body: (await response.text()) + `\n;(() => {
            const create = window.GraphViewer.createViewerForElement;
            window.GraphViewer.createViewerForElement = function(element, callback) {
                return create.call(this, element, function(viewer) { window.__markerViewer = viewer; callback(viewer); });
            };
        })();` });
    });
    const records = [];
    for (const width of [1, 2, 4, 12]) {
        const source = `core:box a\ncore:box b\na <--> b [width=${width}]`;
        await page.goto(`./#dsl=${encodeURIComponent(source)}`);
        await expect(page.locator("#preview-status")).toHaveText("Up to date", { timeout: 60_000 });
        const measured = await page.evaluate(() => {
            const graph = (window as any).__markerViewer.graph;
            const edge = Object.values(graph.getModel().cells).find((cell: any) => cell.edge) as any;
            const state = graph.view.getState(edge);
            if (!state) throw new Error("Missing marker viewer state");
            const rect = state.shape.node.getBBox();
            return { height: rect.height, startSize: Number(state.style.startSize ?? (window as any).mxConstants.DEFAULT_MARKERSIZE), endSize: Number(state.style.endSize ?? (window as any).mxConstants.DEFAULT_MARKERSIZE) };
        });
        const metrics = edgeMetrics({ id: "e", source: "a", target: "b", operator: "<-->", declarationOrder: 0, width });
        expect(measured.startSize).toBe(6);
        expect(measured.endSize).toBe(6);
        expect(measured.height).toBeLessThanOrEqual(metrics.targetFootprint);
        records.push({ width, ...measured, reservedFootprint: metrics.targetFootprint });
    }
    if (process.env.DRAWDSL_CAPTURE_BASELINE === "1") await writeFile("tests/fixtures/routing/baseline/marker-metrics.json", JSON.stringify(records, null, 2) + "\n");
});
