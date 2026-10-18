import { layoutDocument, type LayoutOptions } from "./layout/index.js";
import { parseDsl } from "./parser.js";
import { renderDrawio } from "./render/drawio.js";

export type CompileOptions = LayoutOptions;

/** Browser-safe compiler; routing failures never export partial geometry. */
export async function compileDrawDsl(source: string, options: CompileOptions = {}): Promise<string> {
    const result = await layoutDocument(parseDsl(source), options);
    return renderDrawio(result.nodes, result.edges, result.layers, source);
}
