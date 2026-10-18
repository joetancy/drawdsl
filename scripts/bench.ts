import { performance } from "node:perf_hooks";
import process from "node:process";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";
import { routeDiagram } from "../src/layout/routing.js";
import { renderDrawio } from "../src/render/drawio.js";

function mulberry32(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state |= 0;
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

export function makeDsl(resources: number, seed: number): string {
    const random = mulberry32(seed);
    const lines = ["direction right", ""];
    const perGroup = 10;
    const groups = Math.max(1, Math.ceil(resources / perGroup));
    const ids: string[] = [];
    let made = 0;
    for (let group = 0; group < groups && made < resources; group += 1) {
        lines.push(`core:group g${group} "Group ${group}" {`);
        const count = Math.min(perGroup, resources - made);
        for (let i = 0; i < count; i += 1) {
            const id = `n${made}`;
            ids.push(id);
            lines.push(`    aws:lambda ${id} "Node ${made}"`);
            made += 1;
        }
        lines.push("}", "");
    }
    for (let i = 1; i < ids.length; i += 1) lines.push(`${ids[i - 1]} --> ${ids[i]}`);
    for (let i = 0; i < Math.floor(ids.length / 4); i += 1) {
        const from = ids[Math.floor(random() * ids.length)]!;
        const to = ids[Math.floor(random() * ids.length)]!;
        if (from !== to) lines.push(`${from} -.-> ${to} : cross`);
    }
    return `${lines.join("\n")}\n`;
}

function percentile(values: number[], fraction: number): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(fraction * sorted.length) - 1]!;
}

export async function benchmark(resources: number, quality: "beautiful" | "fast", runs = 30) {
    const source = makeDsl(resources, 42);
    const ast = parseDsl(source);
    const positioned = positionDocument(ast);
    const degree = new Map<string, number>();
    for (const edge of ast.edges) for (const id of [edge.source, edge.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const ancestors = (id: string): string[] => {
        const result: string[] = [];
        for (let node = positioned.find((n) => n.id === id); node; node = positioned.find((n) => n.id === node!.parentId)) {
            if (node.definition.role === "container" && !node.definition.layoutOnly) result.push(node.id);
        }
        return result;
    };
    const obstacleGroups = new Set(ast.edges.map((edge) => [...new Set([...ancestors(edge.source), ...ancestors(edge.target)])].sort().join("|"))).size;
    const firstStart = performance.now();
    await routeDiagram(positioned, ast.edges, ast.layout, quality);
    const firstRoutingMs = performance.now() - firstStart;
    for (let i = 0; i < 2; i++) await routeDiagram(positioned, ast.edges, ast.layout, quality);
    const samples = { parse: [] as number[], placement: [] as number[], routing: [] as number[], render: [] as number[] };
    for (let i = 0; i < runs; i++) {
        let start = performance.now();
        const document = parseDsl(source);
        samples.parse.push(performance.now() - start);
        start = performance.now();
        const nodes = positionDocument(document);
        samples.placement.push(performance.now() - start);
        start = performance.now();
        const edges = await routeDiagram(nodes, document.edges, document.layout, quality);
        samples.routing.push(performance.now() - start);
        start = performance.now();
        renderDrawio(nodes, edges, document.layers);
        samples.render.push(performance.now() - start);
    }
    return { resources, nodes: positioned.length, edges: ast.edges.length, maxDegree: Math.max(...degree.values()), obstacleGroups, quality, seed: 42, runs, warmups: 2, firstRoutingMs, stages: Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, { medianMs: percentile(values, 0.5), p95Ms: percentile(values, 0.95) }])) };
}

if (process.argv[1]?.endsWith("bench.ts")) {
    const { cpus, totalmem } = await import("node:os");
    const { execFileSync } = await import("node:child_process");
    const { initRouter } = await import("../src/layout/libavoid.js");
    const start = performance.now();
    await initRouter();
    const initializationMs = performance.now() - start;
    const results: unknown[] = [];
    for (const resources of [25, 100, 300]) for (const quality of ["beautiful", "fast"] as const) {
        const result = await benchmark(resources, quality, Number(process.env.ROUTING_BENCH_RUNS ?? 30));
        results.push(result);
        console.error(`${resources} ${quality}: ${JSON.stringify(result.stages.routing)}`);
    }
    console.log(JSON.stringify({ sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), node: process.version, platform: `${process.platform}-${process.arch}`, cpu: cpus()[0]?.model, logicalCpus: cpus().length, memoryBytes: totalmem(), initializationMs, results }, null, 2));
}
