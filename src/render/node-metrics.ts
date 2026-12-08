import type { FlatLayoutNode } from "../model.js";

/** Effective outer stroke width uses the same style precedence as drawio.ts. */
export function containerStrokeWidth(node: FlatLayoutNode): number {
    const style = node.definition.drawio;
    let width = 1; let stroke: string | undefined;
    for (const token of [...(style.style?.split(";") ?? []), ...(style.stroke ? [`strokeColor=${style.stroke}`] : []), ...(style.styles ?? [])]) {
        const [key, value] = token.split("=");
        if (key === "strokeWidth" && value !== undefined && Number.isFinite(Number(value))) width = Math.max(0, Number(value));
        if (key === "strokeColor") stroke = value;
    }
    return stroke === "none" ? 0 : width;
}

/** Conservative size of the 12px label drawn below icons (no wrapping). */
export const DEFAULT_LABEL_METRICS = { charWidth: 6.5, lineHeight: 16, gap: 4, padding: 8 } as const;
