import type { DocumentAst, LayoutResult } from "../model.js";
import { positionDocument } from "./placement.js";
import { routeDiagram, type RoutingOptions } from "./routing.js";

export type LayoutOptions = RoutingOptions & { onRoutingTime?: (milliseconds: number) => void };

export async function layoutDocument(ast: DocumentAst, options: LayoutOptions = {}): Promise<LayoutResult> {
    // Hidden flows reserve ports and lanes; visibility is presentation state.
    const nodes = positionDocument(ast, ast.layout);
    const start = performance.now();
    const edges = await routeDiagram(nodes, ast.edges, ast.layout, options);
    options.onRoutingTime?.(performance.now() - start);
    return { nodes, edges, layers: ast.layers };
}
