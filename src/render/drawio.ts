import { ROUTED_GEOMETRY_PRECISION, type GeometryPrecision } from "./geometry-policy.js";
import { DEFAULT_MARKER_SIZE, edgeMetrics } from "./edge-metrics.js";
import { CONNECTIONS_LAYER_ID, isRenderable, type AstLayer, type FlatLayoutNode, type NodeSide, type Point, type RoutedEdge } from "../model.js";

function xmlEscape(value: string): string {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;").replaceAll("\r", "&#xd;").replaceAll("\n", "&#xa;").replaceAll("\t", "&#x9;");
}

// Labels render with html=1, so escape HTML first so XML-decoded text displays literally.
function labelForXml(value: string): string {
    return xmlEscape(value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
}
function styleString(tokens: readonly string[]): string { return `${tokens.join(";")};`; }

function nodeStyle(node: FlatLayoutNode): string {
    const drawio = node.definition.drawio;
    if (node.symbol.namespace === "core" && node.symbol.name === "image") {
        if (node.label.includes(";")) throw new Error(`image URL must not contain ";": ${node.id}`);
        return styleString(["shape=image", "imageAspect=1", "aspect=fixed", "html=1", "verticalLabelPosition=bottom", "verticalAlign=top", "align=center", `image=${node.label}`, ...(drawio.styles ?? [])]);
    }
    if (node.customShape) {
        return styleString(["sketch=0", "aspect=fixed", "pointerEvents=1", "shadow=0", "dashed=0", "html=1", "strokeColor=none", "labelPosition=center", "verticalLabelPosition=bottom", "verticalAlign=top", "align=center", `fillColor=${node.backgroundColor ?? "#00188D"}`, `shape=${node.customShape}`]);
    }
    if (node.definition.role === "container") {
        const fill = node.backgroundColor ?? drawio.fill;
        const coreGroup = node.symbol.namespace === "core" && node.symbol.name === "group";
        return styleString([
            "points=[[0,0],[0.25,0],[0.5,0],[0.75,0],[1,0],[1,0.25],[1,0.5],[1,0.75],[1,1],[0.75,1],[0.5,1],[0.25,1],[0,1],[0,0.75],[0,0.5],[0,0.25]]",
            "outlineConnect=0", "gradientColor=none", "html=1", "whiteSpace=wrap", "fontSize=12", "fontStyle=0", "container=1", "pointerEvents=0", "collapsible=0", "recursiveResize=0", `shape=${drawio.shape}`, "verticalAlign=top", "align=left", "spacingLeft=30",
            ...(drawio.style?.split(";").filter(Boolean) ?? []),
            ...(fill ? [`fillColor=${fill}`] : []), ...(drawio.stroke ? [`strokeColor=${drawio.stroke}`] : []), ...(drawio.styles ?? []), ...(coreGroup && node.borderStyle ? [`dashed=${node.borderStyle === "solid" ? "0" : "1"}`, ...(node.borderStyle === "dotted" ? ["dashPattern=1 1"] : [])] : []), ...(coreGroup ? [`rounded=${node.rounded ? "1" : "0"}`] : []),
        ]);
    }
    if (drawio.style) return drawio.style;
    if (node.definition.role === "annotation") {
        return styleString([`shape=${drawio.shape}`, ...(drawio.styles ?? []).map((token) => node.rounded && token === "rounded=0" ? "rounded=1" : node.textAlign && token.startsWith("align=") ? `align=${node.textAlign}` : node.textVerticalAlign && token.startsWith("verticalAlign=") ? `verticalAlign=${node.textVerticalAlign}` : token), ...(drawio.fill ? [`fillColor=${drawio.fill}`] : []), ...(drawio.stroke ? [`strokeColor=${drawio.stroke}`] : [])]);
    }
    return styleString(["sketch=0", "outlineConnect=0", "fontColor=#232F3E", "gradientColor=none", `fillColor=${drawio.fill ?? "#527FFF"}`, `strokeColor=${drawio.stroke ?? "#ffffff"}`, "dashed=0", "verticalLabelPosition=bottom", "verticalAlign=top", "align=center", "html=1", "fontSize=12", "fontStyle=0", "aspect=fixed", "pointerEvents=1", `shape=${drawio.shape}`, ...(drawio.resIcon ? [`resIcon=${drawio.resIcon}`] : []), ...(drawio.styles ?? [])]);
}

function attachment(prefix: "exit" | "entry", point: Point | undefined, node: FlatLayoutNode | undefined, side?: NodeSide, precision: GeometryPrecision = ROUTED_GEOMETRY_PRECISION): string[] {
    if (!node) return [];
    const sidePoint = side === "top" ? { x: 0.5, y: 0 }
        : side === "right" ? { x: 1, y: 0.5 }
            : side === "bottom" ? { x: 0.5, y: 1 }
                : side === "left" ? { x: 0, y: 0.5 }
                    : undefined;
    if (!sidePoint && !point) return [];
    // Stencils can shrink their perimeter bounds even with Perimeter=0.
    // Their centre stays fixed: use it plus offsets in diagram units.
    const x = (point ? 0.5 : sidePoint!.x).toFixed(precision.attachmentDigits);
    const y = (point ? 0.5 : sidePoint!.y).toFixed(precision.attachmentDigits);
    return [`${prefix}X=${x}`, `${prefix}Y=${y}`, ...(point ? [
        `${prefix}Dx=${(point.x - node.x - node.width / 2).toFixed(precision.coordinateDigits)}`,
        `${prefix}Dy=${(point.y - node.y - node.height / 2).toFixed(precision.coordinateDigits)}`,
    ] : []), `${prefix}Perimeter=${point ? 0 : 1}`];
}

function edgeStyle(edge: RoutedEdge, nodes: Map<string, FlatLayoutNode>): string {
    const precision = ROUTED_GEOMETRY_PRECISION;
    const { operator } = edge;
    const directed = operator === "-->" || operator === "-.->" || operator === "<-->" || operator === "<-.->";
    const bidirectional = operator === "<-->" || operator === "<-.->";
    const dashed = operator === "-.->" || operator === "-.-" || operator === "<-.->";
    // Native OrthConnector rounds some supplied waypoints to tenths. Explicit
    // polylines avoid that rewrite while retaining editable native edge cells.
    return styleString(["edgeStyle=orthogonalEdgeStyle", "noEdgeStyle=1", "rounded=0", "orthogonalLoop=1", "jettySize=auto", "html=1", `startSize=${DEFAULT_MARKER_SIZE}`, `endSize=${DEFAULT_MARKER_SIZE}`, `strokeWidth=${edgeMetrics(edge).width}`, ...(edge.color ? [`strokeColor=${edge.color}`] : []), `endArrow=${directed ? "block" : "none"}`, `endFill=${directed ? "1" : "0"}`, `startArrow=${bidirectional ? "block" : "none"}`, `startFill=${bidirectional ? "1" : "0"}`, `dashed=${dashed ? "1" : "0"}`, ...attachment("exit", edge.sourcePoint, nodes.get(edge.source), edge.sourceSide, precision), ...attachment("entry", edge.targetPoint, nodes.get(edge.target), edge.targetSide, precision)]);
}

export function renderMxGraphModel(nodes: FlatLayoutNode[], edges: RoutedEdge[], layers: readonly AstLayer[] = [], source?: string): string {
    const precision = ROUTED_GEOMETRY_PRECISION;
    const connectionLayers = [...layers];
    if (!connectionLayers.some((layer) => layer.id === CONNECTIONS_LAYER_ID)) {
        connectionLayers.unshift({ id: CONNECTIONS_LAYER_ID, label: "Connections", visible: true, declarationOrder: -1 });
    }
    connectionLayers.sort((a, b) => a.declarationOrder - b.declarationOrder);
    const layerIds = new Set(connectionLayers.map((layer) => layer.id));
    if (layerIds.size !== connectionLayers.length) throw new Error("Duplicate connection layer ID");
    for (const edge of edges) {
        if (!layerIds.has(edge.layerId ?? CONNECTIONS_LAYER_ID)) throw new Error(`Unknown edge layer: ${edge.layerId}`);
    }
    const lines = [
        '<mxGraphModel grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="827" math="0" shadow="0">',
        "  <root>", '    <mxCell id="0"/>',
        source === undefined
            ? '    <mxCell id="1" value="Architecture" parent="0"/>'
            : `    <object id="1" label="Architecture" drawdslSource="${xmlEscape(source)}"><mxCell parent="0"/></object>`,
    ];
    for (const layer of connectionLayers) {
        lines.push(`    <mxCell id="${xmlEscape(`layer:${layer.id}`)}" value="${xmlEscape(layer.label)}" parent="0" visible="${layer.visible ? "1" : "0"}"/>`);
    }
    const ordered = nodes.filter(isRenderable).sort((a, b) => Number(b.definition.role === "container") - Number(a.definition.role === "container") || a.declarationOrder - b.declarationOrder);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const parentFor = (node: FlatLayoutNode): FlatLayoutNode | undefined => {
        let parent = node.parentId ? byId.get(node.parentId) : undefined;
        while (parent && !isRenderable(parent)) parent = parent.parentId ? byId.get(parent.parentId) : undefined;
        return parent;
    };
    for (const node of ordered) {
        const parentNode = parentFor(node); const parent = parentNode?.id ?? (node.layerId ? `layer:${node.layerId}` : "1");
        const x = parentNode ? node.x - parentNode.x : node.x; const y = parentNode ? node.y - parentNode.y : node.y;
        const value = node.symbol.namespace === "core" && node.symbol.name === "image" ? node.displayLabel ?? "" : node.label;
        lines.push(`    <mxCell id="${xmlEscape(node.id)}" value="${labelForXml(value)}" style="${xmlEscape(nodeStyle(node))}" vertex="1" parent="${xmlEscape(parent)}">`);
        lines.push(`      <mxGeometry x="${x.toFixed(precision.coordinateDigits)}" y="${y.toFixed(precision.coordinateDigits)}" width="${node.width.toFixed(precision.coordinateDigits)}" height="${node.height.toFixed(precision.coordinateDigits)}" as="geometry"/>`, "    </mxCell>");
    }
    for (const edge of edges) {
        const parent = `layer:${edge.layerId ?? CONNECTIONS_LAYER_ID}`;
        lines.push(`    <mxCell id="${xmlEscape(edge.id)}" value="${labelForXml(edge.label ?? "")}" style="${xmlEscape(edgeStyle(edge, byId))}" edge="1" parent="${xmlEscape(parent)}" source="${xmlEscape(edge.source)}" target="${xmlEscape(edge.target)}">`, '      <mxGeometry relative="1" as="geometry">');
        if (edge.points.length) {
            lines.push('        <Array as="points">');
            for (const point of edge.points) lines.push(`          <mxPoint x="${point.x.toFixed(precision.coordinateDigits)}" y="${point.y.toFixed(precision.coordinateDigits)}"/>`);
            lines.push("        </Array>");
        }
        lines.push("      </mxGeometry>", "    </mxCell>");
    }
    lines.push("  </root>", "</mxGraphModel>");
    return `${lines.join("\n")}\n`;
}

export function renderDrawio(nodes: FlatLayoutNode[], edges: RoutedEdge[], layers: readonly AstLayer[] = [], source?: string): string {
    const model = renderMxGraphModel(nodes, edges, layers, source);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="app.diagrams.net" agent="drawdsl" version="26.0.0" type="device">\n  <diagram id="drawdsl" name="Architecture">\n${model.trimEnd().split("\n").map((line) => `    ${line}`).join("\n")}\n  </diagram>\n</mxfile>\n`;
}
