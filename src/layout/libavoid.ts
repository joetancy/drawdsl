import { AvoidLib } from "libavoid-js";
import type { LayoutConfig } from "../config.js";
import type { AstEdge, FlatLayoutNode, NodeSide, Point } from "../model.js";
import type { Route, RoutingQuality } from "./routing.js";

let initialization: Promise<void> | undefined;

/** Browsers supply a WASM URL; Node resolves the package's adjacent WASM file. */
export function initRouter(wasmPath?: string): Promise<void> {
    initialization ??= AvoidLib.load(wasmPath).catch((error: unknown) => {
        initialization = undefined;
        throw error;
    });
    return initialization;
}

// libavoid connection direction masks and proportional positions on each side.
const sides: Record<NodeSide, { x: number; y: number; direction: number }> = {
    top: { x: 0.5, y: 0, direction: 1 },
    bottom: { x: 0.5, y: 1, direction: 2 },
    left: { x: 0, y: 0.5, direction: 4 },
    right: { x: 1, y: 0.5, direction: 8 },
};

/** Route positioned obstacles directly, with absolute coordinates throughout. */
export async function routeEdges(nodes: FlatLayoutNode[], edges: AstEdge[], config: LayoutConfig, quality: RoutingQuality): Promise<Map<string, Route>> {
    const routes = new Map<string, Route>();
    // Preserve the existing policy: self-loops have no computed bendpoints.
    const connections = edges.filter((edge) => edge.source !== edge.target);
    if (!connections.length) return routes;
    await initRouter();
    const avoid = AvoidLib.getInstance();
    const router = new avoid.Router(avoid.RouterFlag.OrthogonalRouting.value);
    try {
        router.setRoutingParameter(avoid.RoutingParameter.shapeBufferDistance, config.edgeEndpointClearance);
        router.setRoutingParameter(avoid.RoutingParameter.idealNudgingDistance, config.edgeSpacing);
        for (const option of [
            avoid.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes,
            avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments,
            avoid.RoutingOption.nudgeSharedPathsWithCommonEndPoint,
            avoid.RoutingOption.performUnifyingNudgingPreprocessingStep,
        ]) router.setRoutingOption(option, quality === "beautiful");
        const shapes = new Map<string, InstanceType<typeof avoid.ShapeRef>>();
        const pins = new Map<string, Map<NodeSide, number>>();
        for (const node of nodes) {
            const topLeft = new avoid.Point(node.x, node.y);
            const bottomRight = new avoid.Point(node.x + node.width, node.y + node.height);
            try {
                const rectangle = new avoid.Rectangle(topLeft, bottomRight);
                try { shapes.set(node.id, new avoid.ShapeRef(router, rectangle)); } finally { rectangle.delete(); }
            } finally {
                topLeft.delete();
                bottomRight.delete();
            }
            const shape = shapes.get(node.id)!;
            const pinnedSides = new Map<NodeSide, number>();
            let automatic = false;
            for (const edge of connections) {
                for (const [id, side] of [[edge.source, edge.sourceSide], [edge.target, edge.targetSide]] as const) {
                    if (id !== node.id) continue;
                    if (side) pinnedSides.set(side, 0);
                    else automatic = true;
                }
            }
            if (automatic) {
                for (const offset of [0.2, 0.4, 0.6, 0.8]) {
                    for (const pin of [
                        { x: 0, y: offset, direction: sides.left.direction },
                        { x: 1, y: offset, direction: sides.right.direction },
                        { x: offset, y: 0, direction: sides.top.direction },
                        { x: offset, y: 1, direction: sides.bottom.direction },
                    ]) new avoid.ShapeConnectionPin(shape, 1, pin.x, pin.y, true, 0, pin.direction).setExclusive(false);
                }
            }
            let classId = 2;
            for (const side of pinnedSides.keys()) {
                const pin = sides[side];
                pinnedSides.set(side, classId);
                new avoid.ShapeConnectionPin(shape, classId++, pin.x, pin.y, true, 0, pin.direction).setExclusive(false);
            }
            pins.set(node.id, pinnedSides);
        }
        const connectors = new Map<string, InstanceType<typeof avoid.ConnRef>>();
        for (const edge of connections) {
            const source = shapes.get(edge.source);
            const target = shapes.get(edge.target);
            if (!source || !target) throw new Error(`Missing routing endpoint for edge ${edge.id}`);
            const start = new avoid.ConnEnd(source, edge.sourceSide ? pins.get(edge.source)!.get(edge.sourceSide)! : 1);
            try {
                const end = new avoid.ConnEnd(target, edge.targetSide ? pins.get(edge.target)!.get(edge.targetSide)! : 1);
                try { connectors.set(edge.id, new avoid.ConnRef(router, start, end)); } finally { end.delete(); }
            } finally { start.delete(); }
        }
        router.processTransaction();
        for (const [id, connector] of connectors) {
            const polyline = connector.displayRoute();
            try {
                const points: Point[] = [];
                for (let i = 0; i < polyline.size(); i++) {
                    const point = polyline.at(i);
                    try { points.push({ x: point.x, y: point.y }); } finally { point.delete(); }
                }
                if (points.length >= 2) routes.set(id, { sourcePoint: points[0]!, targetPoint: points.at(-1)!, bendPoints: points.slice(1, -1) });
            } finally { polyline.delete(); }
        }
        return routes;
    } finally {
        // The router owns and frees its shapes, pins, and connectors.
        router.delete();
    }
}
