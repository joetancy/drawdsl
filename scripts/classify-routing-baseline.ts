import { readdir, readFile, writeFile } from "node:fs/promises";
import { createScene } from "../src/layout/router/scene.js";
import { validatePaths } from "../src/layout/router/validate.js";
import type { CompletePath } from "../src/layout/router/types.js";
import type { NodeSide, RoutedEdge } from "../src/model.js";
import { loadRoutingFixture } from "../tests/router-harness.js";

const folder = new URL("../tests/fixtures/routing/", import.meta.url);
const results = [];
for (const file of (await readdir(folder)).filter((name) => name.endsWith(".drawdsl")).sort()) {
    const name = file.slice(0, -8);
    const { nodes, ast } = await loadRoutingFixture(name);
    const scene = createScene(nodes, ast.edges, { ...ast.layout, edgeSpacing: 10 });
    for (const mode of ["fast", "beautiful"]) {
        const snapshot = JSON.parse(await readFile(new URL(`baseline/${name}.${mode}.json`, folder), "utf8"));
        for (const stage of ["raw", "cleaned"]) {
            const paths: CompletePath[] = (snapshot[stage] as RoutedEdge[]).map((edge) => {
                const side = (source: boolean): NodeSide => {
                    const fixed = source ? edge.sourceSide : edge.targetSide;
                    if (fixed) return fixed;
                    const p = source ? edge.sourcePoint : edge.targetPoint;
                    const node = scene.byId.get(source ? edge.source : edge.target)!;
                    if (!p) return "right";
                    const candidates: [NodeSide, number][] = [["left", Math.abs(p.x - node.x)], ["right", Math.abs(p.x - node.x - node.width)], ["top", Math.abs(p.y - node.y)], ["bottom", Math.abs(p.y - node.y - node.height)]];
                    return candidates.sort((a, b) => a[1] - b[1])[0]![0];
                };
                return { edgeId: edge.id, sourceSide: side(true), targetSide: side(false), points: edge.sourcePoint && edge.targetPoint ? [edge.sourcePoint, ...edge.points, edge.targetPoint] : [] };
            });
            const diagnostics = validatePaths(scene, paths);
            results.push({ fixture: name, mode, stage, edges: ast.edges.length, validSet: diagnostics.length === 0, categories: Object.fromEntries([...new Set(diagnostics.map((d) => d.category))].sort().map((category) => [category, diagnostics.filter((d) => d.category === category).length])) });
        }
    }
}
await writeFile(new URL("baseline/validity.json", folder), JSON.stringify({ contract: "M1 candidate policy; default edge-spacing 10; geometry only, excludes planner preference", results }, null, 2) + "\n");
console.log(`${results.filter((r) => r.validSet).length}/${results.length} legacy route sets pass independent candidate geometry validation`);
