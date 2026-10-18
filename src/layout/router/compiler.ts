import type { LayoutResult, DocumentAst } from "../../model.js";
import { parseDsl } from "../../parser.js";
import { renderDrawio } from "../../render/drawio.js";
import { positionDocument } from "../placement.js";
import { routeCandidateDiagram } from "../routing.js";
import type { RoutingOptions } from "./types.js";

export type CompileOptions = RoutingOptions & { onRoutingTime?: (milliseconds: number) => void };

export async function layoutCandidateDocument(ast: DocumentAst, options: CompileOptions = {}): Promise<LayoutResult> {
    const nodes = positionDocument(ast);
    const start = performance.now();
    const edges = await routeCandidateDiagram(nodes, ast.edges, ast.layout, options);
    options.onRoutingTime?.(performance.now() - start);
    return { nodes, edges, layers: ast.layers };
}

/** Test/build injection only: default spacing changes for this candidate alone. */
export async function compileCandidateDrawDsl(source: string, options: CompileOptions = {}): Promise<string> {
    const layout = await layoutCandidateDocument(parseDsl(source, { edgeSpacing: 10 }), options);
    return renderDrawio(layout.nodes, layout.edges, layout.layers, source, { explicitRouting: true });
}
