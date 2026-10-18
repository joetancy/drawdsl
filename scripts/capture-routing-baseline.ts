import { readFile, readdir, writeFile } from "node:fs/promises";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";
import { captureRawRoutes, routeDiagram } from "../src/layout/routing.js";

const folder = new URL("../tests/fixtures/routing/", import.meta.url);
for (const file of (await readdir(folder)).filter((name) => name.endsWith(".drawdsl")).sort()) {
    const ast = parseDsl(await readFile(new URL(file, folder), "utf8"));
    const nodes = positionDocument(ast);
    const name = file.slice(0, -8);
    await writeFile(new URL(`baseline/${name}.placement.json`, folder), JSON.stringify(nodes.map(({ id, x, y, width, height, parentId }) => ({ id, x, y, width, height, parentId })), null, 2) + "\n");
    for (const quality of ["fast", "beautiful"] as const) {
        const raw = await captureRawRoutes(nodes, ast.edges, ast.layout, quality);
        const cleaned = await routeDiagram(nodes, ast.edges, ast.layout, quality);
        await writeFile(new URL(`baseline/${name}.${quality}.json`, folder), JSON.stringify({ raw, cleaned }, null, 2) + "\n");
    }
}
