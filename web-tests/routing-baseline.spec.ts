import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";

test("capture actual native-viewer baseline paths", async ({ page }) => {
    test.skip(process.env.DRAWDSL_CAPTURE_BASELINE !== "1", "Historical baseline capture only");
    test.setTimeout(180_000);
    await page.route("https://viewer.diagrams.net/js/viewer-static.min.js", async (route) => {
        const response = await route.fetch({ timeout: 60_000 });
        await route.fulfill({ response, body: (await response.text()) + `\n;(() => {
            const create = window.GraphViewer.createViewerForElement;
            window.GraphViewer.createViewerForElement = function(element, callback) {
                return create.call(this, element, function(viewer) {
                    window.__routingViewer = viewer;
                    callback(viewer);
                });
            };
        })();` });
    });
    for (const name of ["facing", "stacked", "repeated", "nested", "hidden-flow", "self-loops"]) {
        const source = await readFile(`tests/fixtures/routing/${name}.drawdsl`, "utf8");
        await page.goto(`./#dsl=${encodeURIComponent(source)}`);
        await expect(page.locator("#preview-status")).toHaveText("Up to date", { timeout: 60_000 });
        await expect.poll(() => page.evaluate(() => Boolean((window as any).__routingViewer))).toBe(true);
        const captured = await page.evaluate(() => {
            const graph = (window as any).__routingViewer.graph;
            const model = graph.getModel();
            const edges = Object.values(model.cells).filter((cell: any) => cell.edge) as any[];
            for (const cell of Object.values(model.cells) as any[]) if (cell.parent?.id === "0") model.setVisible(cell, true);
            graph.refresh();
            graph.view.validate();
            const view = graph.view;
            return edges.map((edge) => {
                const state = view.getState(edge);
                if (!state) throw new Error(`Missing rendered state: ${edge.id}`);
                return {
                    id: edge.id,
                    storedPoints: edge.geometry.points ?? [],
                    absolutePoints: state.absolutePoints.map((p: { x: number; y: number } | null) => {
                        if (!p) throw new Error(`Missing rendered point: ${edge.id}`);
                        return { x: p.x / view.scale - view.translate.x, y: p.y / view.scale - view.translate.y };
                    }),
                };
            });
        });
        await writeFile(`tests/fixtures/routing/baseline/${name}.viewer.json`, JSON.stringify(captured, null, 2) + "\n");
        await page.screenshot({ path: `tests/fixtures/routing/baseline/${name}.png` });
    }
});
