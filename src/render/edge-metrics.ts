import type { AstEdge } from "../model.js";

export const DEFAULT_EDGE_WIDTH = 1;
export const DEFAULT_MARKER_SIZE = 6;

/** Shared effective style metrics; block marker bounds are conservative. */
export function edgeMetrics(edge: AstEdge) {
    const width = edge.width ?? DEFAULT_EDGE_WIDTH;
    const sourceMarked = edge.operator === "<-->" || edge.operator === "<-.->";
    const targetMarked = sourceMarked || edge.operator === "-->" || edge.operator === "-.->";
    const footprint = (marked: boolean): number => marked ? Math.max(width, 2 * (DEFAULT_MARKER_SIZE + width)) : width;
    return { width, sourceMarked, targetMarked, sourceFootprint: footprint(sourceMarked), targetFootprint: footprint(targetMarked), markerLength: DEFAULT_MARKER_SIZE + width };
}
