import type { Insets, LayoutConfig } from "../config.js";
import { isContainer, isLayoutOnly, type AstNode, type DocumentAst, type FlatLayoutNode } from "../model.js";
import { byDeclarationOrder, dimensions } from "./common.js";

type PositionedNode = {
    ast: AstNode;
    children: PositionedNode[];
    x: number;
    y: number;
    width: number;
    height: number;
};

type LocalLayout = {
    children: PositionedNode[];
    width: number;
    height: number;
};

const allSides = (value: number): Insets => ({ top: value, right: value, bottom: value, left: value });

function insets(node: AstNode, config: LayoutConfig): Insets {
    if (node.layout?.padding !== undefined) return allSides(node.layout.padding);
    return isLayoutOnly(node) ? config.padding.layoutOnly : config.padding.container;
}

function nodeSpacing(container: AstNode | undefined, children: PositionedNode[], config: LayoutConfig, inheritedSpacing?: number): number {
    if (container?.layout?.nodeSpacing !== undefined) return container.layout.nodeSpacing;
    if (inheritedSpacing !== undefined) return inheritedSpacing;
    if (!container) return config.nodeSpacing.root;
    return children.every((child) => isContainer(child.ast)) ? config.nodeSpacing.container : config.nodeSpacing.resource;
}

function layoutGrid(container: AstNode, children: PositionedNode[], config: LayoutConfig, inheritedSpacing?: number): LocalLayout {
    const columnCount = Math.min(container.layout?.gridColumns ?? Math.ceil(Math.sqrt(children.length)), children.length);
    const rowCount = Math.ceil(children.length / columnCount);
    const spacing = nodeSpacing(container, children, config, inheritedSpacing);
    const columnWidths = Array.from({ length: columnCount }, () => 0);
    const rowHeights = Array.from({ length: rowCount }, () => 0);
    for (const [index, child] of children.entries()) {
        const column = index % columnCount;
        const row = Math.floor(index / columnCount);
        columnWidths[column] = Math.max(columnWidths[column]!, child.width);
        rowHeights[row] = Math.max(rowHeights[row]!, child.height);
    }
    const xOffsets: number[] = [];
    const yOffsets: number[] = [];
    for (let column = 0, offset = 0; column < columnCount; column += 1) {
        xOffsets.push(offset);
        offset += columnWidths[column]! + spacing;
    }
    for (let row = 0, offset = 0; row < rowCount; row += 1) {
        yOffsets.push(offset);
        offset += rowHeights[row]! + spacing;
    }
    const inset = insets(container, config);
    for (const [index, child] of children.entries()) {
        const column = index % columnCount;
        const row = Math.floor(index / columnCount);
        child.x = inset.left + xOffsets[column]! + (columnWidths[column]! - child.width) / 2;
        child.y = inset.top + yOffsets[row]! + (rowHeights[row]! - child.height) / 2;
    }
    return {
        children,
        width: inset.left + columnWidths.reduce((total, width) => total + width, 0) + (columnCount - 1) * spacing + inset.right,
        height: inset.top + rowHeights.reduce((total, height) => total + height, 0) + (rowCount - 1) * spacing + inset.bottom,
    };
}

function layoutChildren(container: AstNode | undefined, children: PositionedNode[], config: LayoutConfig, inheritedSpacing?: number): LocalLayout {
    if (!children.length) return { children, width: container ? dimensions(container).width : 0, height: container ? dimensions(container).height : 0 };
    if (container && (container.layout?.gridColumns || container.layout?.direction === undefined)) return layoutGrid(container, children, config, inheritedSpacing);
    const direction = container?.layout?.direction ?? config.direction;
    const horizontal = direction === "right" || direction === "left";
    const reverse = direction === "left" || direction === "up";
    const spacing = container?.layout?.layerSpacing ?? config.layerSpacing;
    const inset = container ? insets(container, config) : config.padding.root;
    const mainSize = children.reduce((total, child) => total + (horizontal ? child.width : child.height), 0) + (children.length - 1) * spacing;
    const crossSize = Math.max(...children.map((child) => horizontal ? child.height : child.width));
    let offset = 0;
    for (const child of children) {
        const size = horizontal ? child.width : child.height;
        const main = reverse ? mainSize - offset - size : offset;
        const cross = (crossSize - (horizontal ? child.height : child.width)) / 2;
        child.x = inset.left + (horizontal ? main : cross);
        child.y = inset.top + (horizontal ? cross : main);
        offset += size + spacing;
    }
    return {
        children,
        width: inset.left + (horizontal ? mainSize : crossSize) + inset.right,
        height: inset.top + (horizontal ? crossSize : mainSize) + inset.bottom,
    };
}

function positionNode(node: AstNode, config: LayoutConfig, inheritedSpacing?: number): PositionedNode {
    const childSpacing = node.layout?.nodeSpacing ?? inheritedSpacing;
    const children = byDeclarationOrder(node.children).map((child) => positionNode(child, config, childSpacing));
    if (!children.length) return { ast: node, children, x: 0, y: 0, ...dimensions(node) };
    const local = layoutChildren(node, children, config, inheritedSpacing);
    const size = dimensions(node);
    return { ast: node, children, x: 0, y: 0, width: Math.max(size.width, local.width), height: Math.max(size.height, local.height) };
}

function flatten(nodes: PositionedNode[]): FlatLayoutNode[] {
    const result: FlatLayoutNode[] = [];
    const visit = (node: PositionedNode, ox: number, oy: number, parentId?: string): void => {
        const x = ox + node.x;
        const y = oy + node.y;
        result.push({ id: node.ast.id, symbol: node.ast.symbol, definition: node.ast.definition, label: node.ast.label, displayLabel: node.ast.displayLabel, sizeMultiplier: node.ast.sizeMultiplier, customShape: node.ast.customShape, textAlign: node.ast.textAlign, textVerticalAlign: node.ast.textVerticalAlign, backgroundColor: node.ast.backgroundColor, borderStyle: node.ast.borderStyle, rounded: node.ast.rounded, layerId: node.ast.layerId, parentId, x, y, width: node.width, height: node.height, declarationOrder: node.ast.declarationOrder });
        node.children.forEach((child) => visit(child, x, y, node.ast.id));
    };
    nodes.forEach((node) => visit(node, 0, 0));
    return byDeclarationOrder(result);
}

/** Places subtrees in declaration order; connections never affect placement. */
export function positionDocument(ast: DocumentAst, config: LayoutConfig = ast.layout): FlatLayoutNode[] {
    const positioned = byDeclarationOrder(ast.nodes).map((node) => positionNode(node, config));
    layoutChildren(undefined, positioned, config);
    return flatten(positioned);
}
