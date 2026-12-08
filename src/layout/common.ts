import { DRAWING_DEFAULTS } from "../config.js";
import type { AstNode } from "../model.js";

export function dimensions(node: AstNode): { width: number; height: number } {
    if (node.definition.layoutOnly) return { width: 1, height: 1 };
    if (node.definition.role === "container") return { width: DRAWING_DEFAULTS.container.minWidth, height: DRAWING_DEFAULTS.container.minHeight };
    if (node.definition.role === "annotation") {
        const lines = node.label.split("\n");
        const longest = Math.max(...lines.map((line) => line.length), 1);
        return {
            width: node.textWidth ?? Math.min(DRAWING_DEFAULTS.textBox.maxWidth, Math.max(DRAWING_DEFAULTS.textBox.minWidth, longest * 7 + DRAWING_DEFAULTS.textBox.horizontalPadding)),
            height: node.textHeight ?? lines.length * DRAWING_DEFAULTS.textBox.lineHeight + DRAWING_DEFAULTS.textBox.verticalPadding,
        };
    }
    if (node.customSize) {
        const scale = DRAWING_DEFAULTS.iconSize / Math.max(node.customSize.width, node.customSize.height);
        return { width: node.customSize.width * scale, height: node.customSize.height * scale };
    }
    const sizeMultiplier = node.sizeMultiplier ?? 1;
    return { width: (node.definition.width ?? DRAWING_DEFAULTS.iconSize * (node.definition.widthScale ?? 1)) * sizeMultiplier, height: (node.definition.height ?? DRAWING_DEFAULTS.iconSize * (node.definition.heightScale ?? 1)) * sizeMultiplier };
}

export function byDeclarationOrder<T extends { declarationOrder: number }>(items: T[]): T[] {
    return [...items].sort((a, b) => a.declarationOrder - b.declarationOrder);
}
