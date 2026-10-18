import { readFile } from "node:fs/promises";
import type { AstEdge, FlatLayoutNode, Point } from "../src/model.js";
import type { LayoutConfig } from "../src/config.js";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";

export async function loadRoutingFixture(name: string) {
    const source = await readFile(new URL(`fixtures/routing/${name}.drawdsl`, import.meta.url), "utf8");
    const ast = parseDsl(source);
    return { source, ast, nodes: positionDocument(ast) };
}

export type CandidateRouter = (nodes: readonly FlatLayoutNode[], edges: readonly AstEdge[], config: LayoutConfig) => Promise<readonly { edgeId: string; points: readonly Point[] }[]>;

/** Calls a candidate directly without changing either production entry point. */
export async function runRouterFixture(name: string, router: CandidateRouter) {
    const fixture = await loadRoutingFixture(name);
    return { ...fixture, paths: await router(fixture.nodes, fixture.ast.edges, { ...fixture.ast.layout, edgeSpacing: 10 }) };
}
