import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { compileDrawDsl } from "../src/compiler.js";

const SOURCE = 'core:box a "A"\ncore:box b "B"\nlayer hidden "Hidden" [visible=false] {\n a --- b\n}\na --- b';
const VIEWER = "window.GraphViewer={processElements(){},createViewerForElement(element,callback){window.__creates=(window.__creates||0)+1;callback({graph:{getModel(){return {getCell(){return {}},beginUpdate(){},endUpdate(){},setVisible(){}}}}});}};";

test.beforeEach(async ({ page }) => {
    await page.route("https://viewer.diagrams.net/js/viewer-static.min.js", (route) => route.fulfill({ contentType: "application/javascript", body: VIEWER }));
});

test("revision A can finish after B without overwriting current preview or export", async ({ page }) => {
    test.skip(process.env.DRAWDSL_TEST_BUILD !== "1", "Race instrumentation requires the test build");
    await page.addInitScript(() => {
        (window as any).__drawdslRoutingTestCompile = async (source: string, options: unknown, compile: any) => {
            const xml = await compile(source, options);
            if (source.includes("HOLD_A")) return new Promise((resolve) => { (window as any).__releaseA = () => { resolve(xml); (window as any).__releasedA = true; }; });
            return xml;
        };
    });
    await page.goto(`./#dsl=${encodeURIComponent('core:box a "HOLD_A"')}`);
    await expect.poll(() => page.evaluate(() => Boolean((window as any).__releaseA))).toBe(true);
    await page.locator("#source .cm-content").fill('core:box b "CURRENT_B"');
    await expect(page.locator("#preview-status")).toHaveText("Up to date");
    await page.evaluate(() => (window as any).__releaseA());
    await expect.poll(() => page.evaluate(() => Boolean((window as any).__releasedA))).toBe(true);
    await expect(page.locator("#preview-status")).toHaveText("Up to date");
    const xml = await page.locator("#preview .mxgraph").evaluate((element) => JSON.parse((element as HTMLElement).dataset.mxgraph!).xml as string);
    expect(xml).toContain("CURRENT_B"); expect(xml).not.toContain("HOLD_A");
    await page.locator("#export-menu > summary").click();
    const pending = page.waitForEvent("download"); await page.locator("#download-drawio").click();
    const path = await (await pending).path(); expect(await readFile(path!, "utf8")).toContain("CURRENT_B");
});

test("routing retains timing, layer stability and failed-source export rules", async ({ page }) => {
    test.skip(process.env.DRAWDSL_TEST_BUILD !== "1", "Race instrumentation requires the test build");
    await page.addInitScript(() => {
        (window as any).__candidateCompiles = 0;
        (window as any).__drawdslRoutingTestCompile = (source: string, options: unknown, compile: any) => { (window as any).__candidateCompiles++; return compile(source, options); };
    });
    const wasmRequests: string[] = [];
    page.on("request", (request) => { if (request.url().includes(".wasm")) wasmRequests.push(request.url()); });
    await page.goto(`./#dsl=${encodeURIComponent(SOURCE)}`);
    await expect(page.locator("#preview-status")).toHaveText("Up to date");
    await page.locator("#help-menu > summary").click();
    await page.locator("#routing-debug").check();
    await expect(page.locator("#routing-time")).toContainText("Edge routing:");
    const before = await page.locator("#preview .mxgraph").getAttribute("data-mxgraph");
    const creates = await page.evaluate(() => (window as any).__creates);
    const compiles = await page.evaluate(() => (window as any).__candidateCompiles);
    await page.getByRole("checkbox", { name: "Hidden", exact: true }).check();
    expect(await page.evaluate(() => (window as any).__creates)).toBe(creates);
    expect(await page.evaluate(() => (window as any).__candidateCompiles)).toBe(compiles);
    await page.locator("#source .cm-content").fill("invalid {{{");
    await expect(page.locator("#preview-status")).toHaveText("Showing previous successful preview");
    await expect(page.locator("#copy-xml")).toBeDisabled(); await expect(page.locator("#download-drawio")).toBeDisabled();
    await expect(page.locator("#preview .mxgraph")).toHaveCount(1);
    expect(before).toContain("<mxfile"); expect(wasmRequests).toEqual([]);
});

test("browser and CLI compiler produce identical XML", async ({ page }) => {
    await page.goto(`./#dsl=${encodeURIComponent(SOURCE)}`);
    await expect(page.locator("#preview-status")).toHaveText("Up to date");
    await page.locator("#export-menu > summary").click();
    const pending = page.waitForEvent("download"); await page.locator("#download-drawio").click();
    const path = await (await pending).path();
    expect(await readFile(path!, "utf8")).toBe(await compileDrawDsl(SOURCE));
});

test("viewer loading failure still permits export of current XML", async ({ page }) => {
    await page.unroute("https://viewer.diagrams.net/js/viewer-static.min.js");
    await page.route("https://viewer.diagrams.net/js/viewer-static.min.js", (route) => route.abort());
    await page.goto(`./#dsl=${encodeURIComponent(SOURCE)}`);
    await expect(page.locator("#preview-status")).toContainText("XML is ready");
    await expect(page.locator("#download-drawio")).toBeEnabled(); await expect(page.locator("#copy-xml")).toBeEnabled();
});
