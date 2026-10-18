import { readFile, writeFile } from "node:fs/promises";
import { cpus, totalmem } from "node:os";
import { execFileSync } from "node:child_process";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";
import { routeCandidateDiagram } from "../src/layout/router/boundary.js";
import { ROUTING_POLICY, type RoutingStats } from "../src/layout/router/types.js";
import { createScene } from "../src/layout/router/scene.js";
import { renderDrawio } from "../src/render/drawio.js";
import { makeDsl } from "./bench-fixtures.js";

const percentile = (values: number[], fraction: number): number => [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]!;
const runs = Number(process.env.ROUTING_BENCH_RUNS ?? 30);
if (!Number.isInteger(runs) || runs < 1) throw new Error("ROUTING_BENCH_RUNS must be a positive integer");
const fixtures = [
    ...[25, 100, 300].map((resources) => ({ name: `retained-${resources}`, source: makeDsl(resources, 42), resources, seed: 42 })),
    ...await Promise.all(["example", "flows"].map(async (name) => ({ name, source: await readFile(new URL(`../examples/${name}.drawdsl`, import.meta.url), "utf8"), resources: undefined, seed: undefined }))),
    ...await Promise.all(["mixed-fan", "width-2-capacity", "width-4-capacity", "repeated", "narrow-passage", "nested", "impossible-demand"].map(async (name) => ({ name, source: await readFile(new URL(`../tests/fixtures/routing/${name}.drawdsl`, import.meta.url), "utf8"), resources: undefined, seed: undefined }))),
];
const results = [];
for (const fixture of fixtures) {
    const ast = parseDsl(fixture.source, { edgeSpacing: 10 });
    const nodes = positionDocument(ast); const scene = createScene(nodes, ast.edges, ast.layout);
    ast.edges.forEach((edge) => scene.obstacles(edge));
    const degree = new Map<string, number>();
    for (const edge of ast.edges) for (const id of [edge.source, edge.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const attempt = async () => {
        const stages = { parse: 0, placement: 0, routing: 0, render: 0 };
        let stats: RoutingStats | undefined; let failure: string | undefined;
        let start = performance.now();
        const document = parseDsl(fixture.source, { edgeSpacing: 10 }); stages.parse = performance.now() - start;
        start = performance.now(); const positioned = positionDocument(document); stages.placement = performance.now() - start;
        start = performance.now();
        try {
            const edges = await routeCandidateDiagram(positioned, document.edges, document.layout, { onStats(value) { stats = value; } });
            stages.routing = performance.now() - start;
            start = performance.now(); renderDrawio(positioned, edges, document.layers, fixture.source, { explicitRouting: true }); stages.render = performance.now() - start;
        } catch (error) { stages.routing = performance.now() - start; failure = String(error); }
        return { stages, stats, failure, heapUsed: process.memoryUsage().heapUsed, rss: process.memoryUsage().rss };
    };
    const first = await attempt();
    for (let i = 0; i < 2; i++) await attempt();
    const samples = [];
    for (let i = 0; i < runs; i++) samples.push(await attempt());
    const valid = samples.filter((sample) => !sample.failure);
    const result = {
        name: fixture.name, resources: fixture.resources, seed: fixture.seed, nodes: nodes.length, edges: ast.edges.length,
        maxDegree: Math.max(0, ...degree.values()), obstacleGroups: scene.obstacleViews.size, runs, warmups: 2,
        first, valid: valid.length, failed: samples.length - valid.length,
        stages: Object.fromEntries(Object.keys(first.stages).map((key) => {
            const values = valid.map((sample) => sample.stages[key as keyof typeof sample.stages]);
            return [key, values.length ? { medianMs: percentile(values, .5), p95Ms: percentile(values, .95) } : null];
        })),
        peakObservedHeapBytes: Math.max(...samples.map((sample) => sample.heapUsed)), peakObservedRssBytes: Math.max(...samples.map((sample) => sample.rss)), samples,
    };
    results.push(result);
    console.error(`${fixture.name}: ${result.valid}/${runs} valid; ${JSON.stringify(result.stages.routing)}`);
}
const report = { sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), dirty: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim().length > 0, node: process.version, platform: `${process.platform}-${process.arch}`, cpu: cpus()[0]?.model, logicalCpus: cpus().length, memoryBytes: totalmem(), policy: ROUTING_POLICY, results };
if (process.env.ROUTING_BENCH_OUTPUT) await writeFile(process.env.ROUTING_BENCH_OUTPUT, JSON.stringify(report, null, 2) + "\n");
else console.log(JSON.stringify(report, null, 2));
