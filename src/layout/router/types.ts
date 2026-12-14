import type { AstEdge, FlatLayoutNode, NodeSide, Point } from "../../model.js";
import type { LayoutConfig } from "../../config.js";

export type Rect = { x: number; y: number; width: number; height: number };
export type Segment = { a: Point; b: Point; horizontal: boolean; edgeId: string; index: number };
export type Endpoint = { nodeId: string; side: NodeSide; point: Point; footprint: number; source: boolean; edgeId: string };
export type CompletePath = { edgeId: string; points: readonly Point[]; sourceSide: NodeSide; targetSide: NodeSide };
export type Policy = {
    minVisibleGap: number;
    obstacleClearance: number;
    borderClearance: number;
    cornerClearance: number;
    terminalRun: number;
    coordinateStep: number;
    attachmentStep: number;
    epsilon: number;
    maxRepairRounds: number;
    maxPortRepairPasses: number;
    maxCandidatesPerRound: number;
    maxRefinementPasses: number;
    /** Failed-edge-first reroute passes tried after the first candidate fails. */
    maxRipUpPasses: number;
    /** Work cap for one rip-up pass; a pass hitting it counts as failing at the edge being routed. */
    maxRipUpPassWork: number;
    maxRefinementWork: number;
    /** Align facing ports across longer unobstructed gaps so edges run straight. */
    alignDistantFacing: boolean;
    maxSearchExpansions: number;
    maxOuterTracks: number;
    maxTotalWork: number;
    batchSize: number;
};
export const ROUTING_POLICY: Readonly<Policy> = Object.freeze({
    minVisibleGap: 8, obstacleClearance: 12, borderClearance: 12, cornerClearance: 8,
    terminalRun: 40, coordinateStep: 0.01, attachmentStep: 0.0001, epsilon: 0.000001,
    maxRepairRounds: 4, maxPortRepairPasses: 8, maxCandidatesPerRound: 12, maxRefinementPasses: 2, maxRipUpPasses: 40, maxRipUpPassWork: 250_000, maxRefinementWork: 512, alignDistantFacing: true,
    maxSearchExpansions: 50_000, maxOuterTracks: 128, maxTotalWork: 2_000_000, batchSize: 1024,
});
export type DiagnosticCategory = "missing" | "duplicate" | "non-finite" | "zero-length" | "diagonal" | "attachment" | "terminal-direction" | "terminal-run" | "capacity" | "obstacle" | "border" | "shared-span" | "pitch" | "self-intersection" | "touch" | "crossing" | "marker";
export type Diagnostic = { category: DiagnosticCategory; reason: string; edgeId?: string; otherEdgeId?: string; line?: number };
export type RoutingStats = {
    graphVertices: number; graphArcs: number; searchExpansions: number; graphExpansions: number;
    rerouteAttempts: number; repairRounds: number; refinementPasses: number;
    validationMs: number; work: number; verticalFallbacks: { edgeId: string; reason: string }[];
    refinementStopped?: string;
};
export function emptyStats(): RoutingStats {
    return { graphVertices: 0, graphArcs: 0, searchExpansions: 0, graphExpansions: 0, rerouteAttempts: 0, repairRounds: 0, refinementPasses: 0, validationMs: 0, work: 0, verticalFallbacks: [] };
}
export type RoutingOptions = { signal?: AbortSignal; onStats?: (stats: RoutingStats) => void };
export type FailureKind = "blocked" | "search-exhausted" | "budget-exceeded" | "invalid" | "cancelled";
export type Outcome = { kind: "ok"; paths: readonly CompletePath[]; stats: RoutingStats } | { kind: FailureKind; reason: string; edgeId?: string; diagnostics?: Diagnostic[]; conflictingEdges?: string[]; stats: RoutingStats };
export type SceneNode = Readonly<FlatLayoutNode>;
export type Scene = {
    nodes: readonly SceneNode[];
    byId: ReadonlyMap<string, SceneNode>;
    edges: readonly AstEdge[];
    edgeById: ReadonlyMap<string, AstEdge>;
    config: Readonly<LayoutConfig>;
    policy: Readonly<Policy>;
    bounds: Rect;
    obstacleViews: Map<string, readonly SceneNode[]>;
    obstacles(edge: AstEdge): readonly SceneNode[];
    /** Label strips under non-endpoint resource nodes that this edge must also avoid. */
    queryLabels(edge: AstEdge, rect: Rect): readonly (Rect & { id: string })[];
    queryObstacles(edge: AstEdge, rect: Rect): readonly SceneNode[];
    reservations: { paths: Map<string, CompletePath>; endpoints: Map<string, Endpoint[]> };
};
