# Orthogonal routing contract

This migration starts at ce2ece060109c03d30ed59d567ddcc7a6d355f53 (18 October 2026). The production router remains unchanged until M0–M6 and the M7 release gates pass. There is no user-facing backend switch. Baseline coordinates are observations, not desired waypoint snapshots.

## Hard requirements

Routing never changes node placement, dimensions, or hierarchy. Every edge, including hidden-layer edges and self-loops, has a complete validated path or compilation fails with a source-aware diagnostic. Paths contain only horizontal and vertical segments. Internally paths include both attachments; only the public boundary separates endpoints from interior waypoints.

Within each connection layer, all endpoints on one side, incoming and outgoing together, use distinct dynamically allocated slots. Self-loops count twice. Several edges can use a physical gap if its stroke capacity permits separate lanes. No shared spans, reverse shared spans, common terminal stubs, T-junctions, corner touches, or coincident crossings are permitted within a layer. Isolated perpendicular crossings are allowed inside both maximal straight runs, subject to the local clearance rules below. Different layers route independently and may reuse ports and lanes, so overlays may overlap. The implicit Connections layer is independent too. Visibility never changes these routing groups.

Explicit T/R/B/L selectors fix sides, not midpoint positions. Automatic sides follow relative position and are ranked by crossings, then bends, then length; there is no horizontal or vertical preference. Defaults: horizontally disjoint nodes exit toward each other (right then left); horizontally overlapping nodes face top/bottom when the gap between them is clear, otherwise use the same side on both ends. A grid row-wrap default applies only when the target is fully below and horizontally disjoint. For vertically stacked pairs the fallback search is limited to facing or same-side pairs; mixed sides are never chosen. A full side spills to the adjacent side nearest the remote node, then the opposite side. Search tries the default sides first and reconsiders slots, sides, lanes and earlier conflicting routes after. When the first complete attempt fails, rip-up passes route the failed edge first (each pass has its own work cap) and rotate that edge's side pair if it fails even first. A bounded failed search is not evidence of impossibility.

Non-rendered and layout-only nodes are traversable. Unrelated visible containers and ordinary resource/annotation boxes block routes. Endpoint ancestor containers are traversable. Containers may themselves be endpoints. Endpoint access is restricted to the assigned terminal segments; the rest of the route must avoid the endpoint box. Routes search inside their smallest shared container, then its ancestors, before unrestricted fallback; this is a preference, not hard confinement. Nearby passage levels are tried before whole-diagram outside tracks. Parallel segments stay clear of all visible container borders, including traversable ancestors; perpendicular crossings and container terminal access are permitted. Every obstacle view within a connection layer shares slot and lane reservations. Every layer retains the full architecture as obstacles.

Native editable draw.io edges, arrowheads, labels, styles, layers, and source embedding must survive export. Viewer validation uses rendered absolutePoints transformed back to diagram coordinates, not only stored geometry. Hidden edges must be made visible for this check. Visibility changes cannot change geometry or rerun routing. Labels retain existing behavior; general edge-label collision avoidance is outside this contract. Node labels drawn below icons and boxes are different: the router treats a conservative strip under each non-endpoint resource node (4 units gap, 16 per line, 6.5 per character plus 8, centred) as part of that node's obstacle. An edge's own endpoint nodes keep their plain box, so bottom-side ports still work.

## Units and footprints

All values are diagram units. The candidate router uses these initial values; production retains its old defaults until M7:

| Value | Initial setting |
| --- | ---: |
| Default edge-spacing (minimum centre pitch) | 10 |
| Empty gap between stroke boundaries | 8 |
| Empty gap from stroke to obstacle | 12 |
| Empty gap from stroke to parallel visible container border | 12 |
| Terminal distance before/after a bend | 40 |
| Empty gap from endpoint stroke to port corner | 8 |

Effective stroke width includes layer defaults and otherwise equals the renderer default of 1. For widths wi and wj, requiredPitch = max(edgeSpacing, (wi + wj)/2 + 8). Obstacle inflation is 12 + wi/2. Terminal length is independent of obstacle inflation. A direct short connection does not require two artificial 40-unit stubs.

Side capacity for an ordered endpoint group is:

    2*cornerClearance + firstFootprint/2
      + sum(adjacentRequiredPitch) + lastFootprint/2 <= sideLength

Use the larger marker footprint where applicable; explicit shared marker metrics and native-viewer evidence are required before marked-edge acceptance. Seven unmarked width-2 endpoints fit on an 80-unit side at 10,20,...,70. Six unmarked width-4 endpoints fit at 10,22,...,70. A passage needs obstacle clearance on both sides: six width-2 lanes at pitch 10 require 76 units, seven require 86. Never widen gaps to create capacity.

Merge equivalent collinear segments before crossing analysis. A crossing must lie strictly inside both maximal runs, at least requiredPitch along each run from a bend or terminal. Crossing points on a common run must be separated by at least the larger pitch of the two crossing pairs. Check other segments, corners, short runs, and terminal marker envelopes independently.

Geometry will be validated both before and after effective export serialization. Initial numerical policy: coordinates at 0.01 diagram-unit resolution, attachment fractions at 0.0001 resolution, tolerance 0.000001 for arithmetic comparisons only. Tolerance must not erase a visible spacing defect. M1 must resolve and test the exact endpoint reconstruction policy against draw.io.

## Outcomes and deterministic effort

Internal outcomes: ok, blocked (demonstrated constraint failure), search-exhausted (alternatives searched without proof), budget-exceeded, invalid, cancelled. Never return partial routes. Public failures become DslError with edge ID and source line where available. Optional refinement stopping preserves the best complete validated result.

Initial effort ceiling: four global repair rounds and two refinement passes. Search and graph limits will be measured and fixed in M6. Limits count work rather than wall time. Deterministic ties use declaration order and edge IDs, independent of Map insertion order. Active cancellation requires scheduled-task yields or a cooperatively cancelled/terminated worker; resolved Promises alone are insufficient.

## Fixture traceability and milestone gates

DSL files live in tests/fixtures/routing/. Fixed geometry fixtures supplement DSL cases when placement cannot express a specific passage or rounding boundary.

| Requirement | Named fixture |
| --- | --- |
| Fixed placement, deterministic output, CLI/browser parity | facing; separate baseline/*.placement.json snapshots |
| Orthogonal direct short route, horizontal preference | facing |
| Stacked same-side U route (when the gap is blocked) | stacked |
| Fixed selected side with dynamic slots | explicit-sides |
| Distinct ports, lanes, stubs, reverse spans | repeated |
| Incoming/outgoing combined allocation | mixed-fan |
| Shared physical passage, passage capacity | shared-gap; narrow-passage |
| Lane order through bend and split | shared-bend |
| Repair earlier route | greedy-trap |
| Joint repair before vertical fallback | horizontal-choice-trap |
| Stroke-aware visible separation | wide-strokes; width-2-capacity; width-4-capacity |
| Marker footprint and marked capacity | marked-capacity |
| Ancestors traversable, unrelated groups blocking | nested |
| Renderable container endpoint access | container-endpoint |
| Hidden layers route independently with stable geometry | hidden-flow; layer-export tests |
| Explicit self-loops with distinct slots | self-loops |
| Isolated crossing, no forbidden touches | necessary-crossing |
| Demonstrable selected-side capacity failure | impossible-demand |
| Negative/fractional coordinates and export rounding | geometry fixtures added in M1 |
| Controlled work limit, cancellation, no partial/stale output | planner fixtures added in M4 |

M0 captures both legacy modes, raw/cleaned/viewer paths and machine data. M1 independently validates deliberately invalid geometry and hand-authored valid sets. M2 adds graph search and an independent dense reference feasibility solver. M3 enforces global ports and passage reservations. M4 proves repair, horizontal preference, bounded refinement, determinism, and active cancellation. M5 validates compiler, serialization, and actual viewer paths using internal injection, while production stays legacy. M6 measures valid integrated results over at least 30 samples. M7 alone switches defaults, removes libavoid/WASM and both modes, regenerates examples, and passes every repository gate.

Scope excludes node movement, a new layout engine, edge bundling, guaranteed zero crossings, mathematical global optimality, and automatic edge-label placement. Performance misses or invalid candidate routes block cutover; they do not justify weakening geometry rules.

## M1 numerical and marker decisions

The independent validator consumes full paths and checks effective XML geometry through `serializedGeometry`: two decimal places for relative node coordinates, dimensions and waypoints, and four for normalized attachments. It reconstructs nested rendered-parent origins before checking endpoints. Epsilon is 0.000001 for arithmetic comparisons; it is not a spacing allowance. A fixture valid before serialization becomes diagonal after normalized attachment rounding and is rejected.

Current native block marker default size is 6, verified in the actual viewer at stroke widths 1, 2, 4 and 12. Shared `edgeMetrics` reserves a conservative transverse footprint `2*(6+width)` for marked terminals, otherwise the stroke width. The marker length reservation is `6+width`. Measured SVG bounds are in baseline/marker-metrics.json. This conservative footprint intentionally reduces marked-side capacity; three width-2 target markers fit an 80-unit side at pitch 24. Explicit marker-size emission and final rendered-path validation remain M5 gates. No production spacing defaults changed.

Initial development work limits in the candidate policy are 50,000 expansions per path search and 2,000,000 total counted operations, with scheduled batches of 1,024 operations. These are provisional controls, not measured release limits; M6 must fix them with validity/performance evidence before cutover.

## M4 bounded planning decisions

Allocation first rejects proven whole-node capacity failures across all four sides within each connection layer. It uses optimistic slot counts based on the smallest incident footprint, plus a lower bound on total footprint/gap demand against the usable perimeter. These checks apply equally to visible and hidden layers and include both self-loop endpoints, do not depend on candidate side choices, and report every overloaded node in that layer before repair search. They prove only failures; passing a bound does not establish routability.

When horizontal port capacity is exceeded, a fast allocation attempt keeps the endpoints that fit on left/right and spreads overflow across top/bottom, preferring the less occupied side and then the remote node's direction. Explicit selectors are preserved, including slots reserved before automatic endpoints. Hidden flows and both self-loop endpoints count toward capacity. The complete candidate still passes normal geometry validation; failed greedy allocation or routing falls back to bounded joint repair. No DSL rewrite or increased total work budget is required.

The candidate searches up to four repair rounds with at most twelve complete-set attempts per round, then at most two refinement attempts. Each attempt can change horizontal sides, incident slot order/offsets, and earlier route order. Horizontal alternatives are searched first; the final bounded round can explore vertical candidates. Complete solutions are compared lexicographically by automatic vertical endpoints, isolated crossings, bends, then length. Explicit vertical selectors never increase the first term. A vertical result records the bounded-horizontal-search reason; no global impossibility is inferred.

Search counts expansions and graph construction inputs toward a deterministic work budget shared across connection layers. Layers are processed in first-edge declaration order, with independent reservations and per-layer repair/refinement. Statistics aggregate work and attempts, retain all vertical fallback reasons, and report the maximum repair-round count across layers. Batches of at most 1,024 counted units yield through a scheduled timer task. Cancellation or any failed layer returns no partial paths. Work-limit termination during optional refinement preserves that layer's best complete valid solution with refinementStopped statistics; every other layer must still succeed before publication. These remain development limits pending M6 measurements.

## M5 export and viewer decisions

Candidate XML now uses eight decimal places for node-relative coordinates, dimensions and waypoints, and twelve for normalized attachments. This replaces the candidate's initial legacy 2/4 serialization policy after a fractional-height fixture demonstrated an otherwise orthogonal direct route becoming diagonal during export. Arithmetic tolerance remains 0.000001. Both raw and reconstructed serialized geometry are independently validated; no defect is rounded away. Production serialization remains legacy until cutover.

Actual draw.io absolutePoints match candidate geometry on fourteen scenes, including AWS symbols, nested and container endpoints, repeated connections, same-side U paths, repeated self-loops, captions, arrows, widths, colors, and hidden layers. Equivalent duplicate/collinear points are removed for comparison. Hidden layers are shown to obtain real states, then toggled to confirm stored geometry stability. Existing orthogonalEdgeStyle and perimeter behavior preserved those routes, so neither noEdgeStyle nor a perimeter override was introduced. Candidate marker sizes are emitted explicitly as 6.

Internal injection uses a routing-candidate build mode and a temporary CLI harness; it is not a user-facing backend switch. Normal production still uses only the legacy router. Candidate browser jobs abort obsolete work and retain revision and job guards. Delayed completed output cannot overwrite a newer successful preview or canonical export.

## M6 measured-work implementation

The candidate now caps each A* invocation at 5,000 expansions. It permits eight deterministic local terminal-repair passes, four global rounds of twelve complete-set alternatives, and up to two local rip-up attempts involving at most three blocking routes. Outer horizontal passages use at most 128 levels on either side, with separate local stem coordinates. Local graph track windows never restrict collision queries: obstacles and reservations outside the window still block every tested segment. Short facing connections can align individual attachment positions when marker footprints give their two side groups different pitches.

Optional refinement has at most two passes and 512 additional counted work units after a complete result exists. The total work ceiling remains 2,000,000; scheduled-task batches remain 1,024. Work includes graph inputs and search queue processing; graphVertices counts the potential vertices of each lazy Cartesian graph plus explicit outer-path vertices, and graphArcs counts considered search transitions and template segments. These counters measure effort, not unique geometry across the whole calculation. No limit depends on elapsed time.

Parallel visible-container clearance includes half the effective container stroke width as well as half the edge width. This implements the specified empty ink gap, including custom border widths. Renderer style precedence determines the effective border width. The 12-unit empty gap itself is unchanged.

Spatial lookup caches equivalent obstacle views, accepted segments and terminal envelopes. Incremental route acceptance checks the changed route and its spatially interacting reservations, including pre-existing crossing events; publication still independently validates the complete route set and its effective serialized geometry. Search treats its own source and target access segments as occupied geometry to prevent a middle path crossing its final approach.

## M7 production policy and native geometry

One TypeScript router now serves both CLI and browser. The public async boundary is `routeDiagram(nodes, edges, config, { signal, onStats })`; `compileDrawDsl(source, { onRoutingTime, signal })` and `layoutDocument(ast, options)` preserve timing and cancellation. The default edge-spacing is 10; explicit values override it and remain enforced minimum centreline spacing. Node placement and container dimensions are unchanged. Terminal distance uses the existing edgeEndpointClearance setting (default 40), separately from obstacle clearance.

Expanded actual-viewer tests reproduced two defects outside the initial fourteen scenes. In the bundled example, the internet stencil changed the source x coordinate from 118 to 116.07842930834825 because its perimeter bounds are narrower than its layout box; Perimeter=0 alone did not prevent that. Explicit attachments now use normalized centre coordinates (0.5,0.5), diagram-unit Dx/Dy offsets, and Perimeter=0. Centred stencil scaling leaves that centre unchanged. Coordinates and offsets use eight decimals; normalized centre fractions use twelve. `serializedGeometry` independently reconstructs that exact encoding, including parent-relative nodes.

In the flows example, native OrthConnector changed an interior y coordinate from 108.25 to 108.3. Explicit native edges therefore emit noEdgeStyle=1 to preserve supplied polylines. These changes are covered by actual absolutePoints assertions on both examples, alongside the existing fixtures. They follow reproduced mismatches; tolerance was not increased. Native edge cells, source/target associations, labels, styles, arrowheads and layers remain editable. Full-diagram SVG/PNG captures show every hidden flow before comparison.

The obsolete WASM adapter, initialization, quality type/branches, cleanup and Beautify UI are removed. Valid cleanup behavior is covered by independent validator, port/allocation, planner, and public-boundary tests: shared/reversed spans, negative/fractional geometry, fixed sides, mixed fan-in/out, obstacles and ancestor borders, direct short routes and explicit pitch. Old assertions that merely preferred a pitch or preserved invalid overlaps are superseded by enforced capacity and complete-set validation. Test-only race instrumentation uses the same compiler and is stripped from the production build; it is not another routing policy.

## Automatic side-capacity repair

Capacity ranking uses the actual ordered stroke/marker footprints, corner clearance, side length and configured edge-spacing. It must not estimate capacity by counting a fixed number of endpoints. For example, three width-2 target markers at pitch 24 require 80 units including corner margins, so a 78-unit AWS side carries only two. Five such incoming connections require more than the two horizontal sides.

After the bounded horizontal alternatives, the planner can repair several automatic endpoint sides together before the final routing round. It retains only changes that strictly reduce measured side-capacity excess and keeps at most twelve frontier states, with up to eight passes per initially crowded node. These reuse the existing local-repair and candidate limits and count toward total work. Capacity-invalid vertical candidates cannot crowd valid joint assignments out of the final beam. Complete-route scoring still counts automatic vertical endpoints first, explicit selectors remain fixed, and all geometry/marker/spacing validation remains mandatory. Strictly decreasing capacity repair is bounded search, not a completeness proof.

## Pinned-side routing effort

Before A*, the router checks mandatory terminal accesses and tries short validated orthogonal corridors, including mixed horizontal/vertical endpoints near container borders. A blocked mandatory access cannot be repaired by searching the middle of the path. The current per-search expansion limit is 50,000; the shared total work limit remains 2,000,000. The former 5,000-expansion cutoff repeatedly abandoned feasible paths and triggered expensive whole-layer restarts in a 334-node, 273-edge layered diagram. That complete unchanged input now validates and exports within the original total budget. No node movement, fixed-side override, or clearance relaxation is introduced.
