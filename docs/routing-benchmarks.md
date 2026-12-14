# Routing benchmarks

Baseline source: `ce2ece060109c03d30ed59d567ddcc7a6d355f53`. The captured legacy baseline is retained for comparison; production now uses the TypeScript router after M6 acceptance.

## Reference machine

- Node: v24.22.0; platform: linux-x64.
- CPU: Intel(R) Core(TM) i5-8365U CPU @ 1.60GHz; 8 logical CPUs; RAM: 7.5 GiB.
- Machine is the current development host. Timing acceptance must use this host without competing benchmark jobs.
- Seed 42; two warm-ups; 30 measured runs per size/mode; nearest-rank p95. Raw data: `tests/fixtures/routing/baseline/benchmarks.json`.
- First WASM initialization: 16.95 ms, measured separately from routing. First routing calls are also retained in raw data.

## Legacy measurements

| Resources | Nodes | Edges | Max degree | Obstacle views | Mode | Parse median | Place median | Route median | Route p95 | Render median |
| ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 25 | 28 | 30 | 4 | 6 | beautiful | 0.2 | 0.07 | 10.23 | 14.57 | 0.45 |
| 25 | 28 | 30 | 4 | 6 | fast | 0.15 | 0.03 | 7.23 | 10.21 | 0.39 |
| 100 | 110 | 124 | 4 | 33 | beautiful | 0.51 | 0.07 | 105.88 | 117.48 | 1.46 |
| 100 | 110 | 124 | 4 | 33 | fast | 0.37 | 0.07 | 37.27 | 38.26 | 1.39 |
| 300 | 330 | 374 | 5 | 122 | beautiful | 1.17 | 0.28 | 4583.12 | 4692.55 | 4.84 |
| 300 | 330 | 374 | 5 | 122 | fast | 1.16 | 0.18 | 169.95 | 171.39 | 4.6 |

All timings are milliseconds. These are observations of legacy output, not valid-contract performance. The full independent contract validator is added in M1. Legacy self-loops have no explicit endpoints or bendpoints; fixed-midpoint side pins and overlapping terminal stubs are known defects. Raw adapter routes, cleaned routes, and separate node snapshots are stored per fixture. Actual native-viewer paths and screenshots are captured for facing, stacked, repeated, nested, hidden-flow, and self-loops. No candidate speedup is claimed.

## Candidate release gates

| Resources | Repeated-routing p95 target |
| ---: | ---: |
| 25 | 100 ms |
| 100 | 250 ms |
| 300 | 1,000 ms |

Targets apply only to complete validated route sets on the reference machine. Every performance report must include validity counts, graph vertices/arcs, search expansions, repair attempts, validation time, failures, deterministic limits, and peak memory where available. A failed or invalid route is not an equivalent fast result. The candidate has not been measured yet; these gates have not passed.

Dense fan, repeated-edge, narrow-passage, nested-container, and actual-diagram fixtures supplement the retained size fixtures. Initial limits are four repair rounds and two refinement passes. Search expansion and total-work limits remain to be fixed by M6 measurements. No defaults or targets have changed in M0. The candidate policy uses 10/8/12/12/40/8 units as specified in the routing contract; production retains its existing values until M7.

## Reproduction

Use Node 24. `npm run bench` measures both legacy modes on every retained size with 30 runs by default. `ROUTING_BENCH_RUNS` may reduce samples for development, but p95 reports require at least 30. `node --import tsx scripts/capture-routing-baseline.ts` captures raw and cleaned routes. `DRAWDSL_CAPTURE_BASELINE=1 npx playwright test web-tests/routing-baseline.spec.ts` captures actual rendered coordinates after showing hidden layers. Browser binaries and shared libraries must be available; the viewer requires network access.

The system dependency installer required a sudo password on this host. Chromium was run with libnspr4 and libnss3 extracted under `/tmp/drawdsl-browser-libs`; no system package was changed.

## M0 implementation report

Added the measurable contract, twenty DSL fixtures plus fixed-geometry descriptions, independent placement snapshots, raw and cleaned snapshots in both modes, six actual-viewer coordinate captures and screenshots, a direct candidate-router test harness, and reproducible capture/benchmark scripts. Production behavior is unchanged. All 111 unit/integration tests passed on Node 24; type checking and lint passed; production build passed; actual-viewer baseline capture passed (one browser test, six diagrams). Both modes were measured at every retained size with 30 samples.

Next: M1 adds read-only scene construction, a shared internal policy, independent full-set geometry validation, marker metrics, and effective-serialization validation. Baseline routes will then be classified against that validator. No runtime improvement is claimed and no release performance target has passed.

## M1 implementation report

Added internal types and one policy, deterministic read-only scene construction, cached obstacle views and spatial lookup, independent geometry predicates and full-route-set validation, shared renderer width/marker metrics, and effective XML coordinate reconstruction. Scene reservations are global across views. Production still uses the legacy router; its default widths are unchanged.

Twenty targeted validator tests pass, including missing/duplicate/non-finite geometry, diagonal and zero segments, wrong attachments/directions, short terminal runs, reversed shared spans, repeated sections, insufficient pitch/capacity, endpoint re-entry, forbidden touches and crossings, ancestor borders, self-loops, negative/fractional coordinates, and post-serialization invalidity. Actual-viewer marker verification passes for widths 1/2/4/12; production build, type checking and lint pass. The validator accepts 26 of 80 captured raw/cleaned legacy sets under the new geometry policy (not a horizontal-preference assessment); detailed categories are saved in baseline/validity.json.

Next: M2 adds movable ports, sparse visibility tracks and independent single-edge path search, plus a dense-grid reference feasibility checker. Global allocation and repair remain M3/M4. Candidate defaults and performance gates are unchanged; provisional operation limits are documented in the contract and must be finalized in M6.

## M2 implementation report

Added dynamic side packing, horizontal-first candidate enumeration (including same-side pairs), terminal escape geometry, lazy orthogonal visibility tracks with obstacle projections, parallel support tracks and expanding outer tracks, a direction-aware A* heap with stable ties, and a candidate-only single-edge outcome boundary. The Manhattan heuristic excludes nonnegative bend costs and is admissible. Search does not publish guessed fallback routes; exhausted alternatives are reported as search-exhausted, without an impossibility claim.

Twenty-one search/port tests pass. All sixteen explicit side pairs in a bounded obstacle scene agree on feasibility with an independent dense-lattice BFS that constructs its own graph and collision tests. Other tests cover stacked horizontal U paths, negative fractional placement, direct short paths, self-loops, blocked terminal access and the exact stroke/marker capacity examples. Every successful path passes the independent M1 validator. No production entry point has switched.

Next: M3 allocates incident slots and passage lanes globally, rather than independently per edge. M4 then adds joint repair, complete-set scoring and cancellation acceptance. Defaults, provisional effort limits and performance targets remain unchanged. M1's full suite passed 131 tests before its commit.

## M3 implementation report

Added joint incident-slot packing (incoming and outgoing endpoints together, loops twice), global interval reservations shared by every obstacle view, early reservation of future terminal runs, stroke-aware lane support tracks, isolated-crossing checks, and atomic route transactions. Passage coordinates can be reused by disjoint intervals; a physical gap is not reserved for one edge. Slot and side choices remain reversible for M4. The old cleanup function is never applied to candidate output.

Sixteen allocation tests pass, including the full mixed fan, repeated connections, exact seven-width-2/six-width-4 side capacities, marked capacity, shared gaps and bends, wide strokes, hidden layers, repeated loops, nested views, container endpoints and rollback. A fixed 80-unit passage carries six width-2 lines at pitch 10; adding a seventh routes outside the passage without moving any node. Impossible explicitly fixed side demand reports a capacity failure with an edge ID.

The passage test exposed a shortest-path jog only three units long. Search state now tracks capped straight-run length in addition to incoming direction, so an invalid tiny jog cannot displace a valid outer detour. No geometry rule or release target was weakened. Next: M4 adds joint repair, horizontal-first complete-set scoring, deterministic limits and observable cancellation; production remains unchanged.

## M4 implementation report

Added constrained initial ordering, reversible side/slot/order alternatives, complete-set lexicographic scoring, four bounded repair rounds (twelve attempts each), two bounded refinement attempts, deterministic work accounting and scheduled-task cancellation. Slots can move away from their centered positions during repair, including singleton sides. Pending marker envelopes are reserved as well as pending strokes. The candidate records why it used any automatic vertical endpoint and never substitutes a shorter vertical path for an already complete horizontal solution.

Seven planner acceptance tests pass. The fixed joint-repair scene records a real accepted early route that blocks a later edge; repair changes that early route and preserves horizontal ports for every edge. Tests also cover the shorter-vertical trap, identical geometry/counters under reversed input insertion order, controlled total-budget failure, preservation of a valid result when optional refinement runs out of work, and active cancellation of a real 100-resource calculation after search has started. Explicit-side and narrow-passage results are checked independently. No production cutover occurred.

Next: M5 integrates the candidate through internal test injection, verifies effective XML and actual viewer paths, and tests browser revision/cancellation behavior. The old production router and both legacy modes remain until the release gates pass. No performance target has been accepted; M6 still must measure and finalize effort controls.

## M5 implementation report

Added a Promise-based candidate boundary exported through routing.ts, source-aware failure conversion, options-based candidate layout/compiler calls, canonical CLI injection and browser-only candidate build injection. Candidate output is independently validated again after effective serialization. The production route path and quality controls remain unchanged. Browser jobs now abort obsolete calculations and check job identity as well as source revision.

Validation: all 189 unit/integration tests passed on Node 24; type checking, lint and production build passed; 31 production browser tests passed (nine opt-in/pre-existing skips); four internal candidate browser tests passed; all three live-viewer tests passed. The routing live test checks fourteen candidate scenes, rendered paths and nested node bounds, native cell editability, visible captions/styles/markers, and hidden-layer geometry. CLI subprocess tests verify canonical parity and preservation of previous output on failure. The candidate build made no request for routing WASM. Production build was restored after candidate tests.

The precision policy intentionally changed from legacy 2/4 decimal places to candidate 8/12 because a measured serialization fixture became diagonal under normalized attachment rounding. Tolerance and spacing were not weakened. Actual viewer paths match without changing orthogonalEdgeStyle or perimeter behavior. Marker sizes are explicit in candidate XML.

Representative render comparisons (all flows shown):

| Scene | Legacy | Candidate |
| --- | --- | --- |
| Facing | [baseline](../tests/fixtures/routing/baseline/facing.png) | [candidate](../tests/fixtures/routing/candidate-render/facing.png) |
| Stacked | [baseline](../tests/fixtures/routing/baseline/stacked.png) | [candidate](../tests/fixtures/routing/candidate-render/stacked.png) |
| Repeated | [baseline](../tests/fixtures/routing/baseline/repeated.png) | [candidate](../tests/fixtures/routing/candidate-render/repeated.png) |
| Nested | [baseline](../tests/fixtures/routing/baseline/nested.png) | [candidate](../tests/fixtures/routing/candidate-render/nested.png) |
| Hidden flow | [baseline](../tests/fixtures/routing/baseline/hidden-flow.png) | [candidate](../tests/fixtures/routing/candidate-render/hidden-flow.png) |
| Self-loops | [baseline](../tests/fixtures/routing/baseline/self-loops.png) | [candidate](../tests/fixtures/routing/candidate-render/self-loops.png) |

Captured candidate JSON includes actual paths, stored geometry before/after layer toggles, effective node bounds, labels and styles. Next: M6 profiles retained-size and stress cases, finalizes deterministic work limits, and measures valid complete results over thirty runs. No candidate release latency target has passed. M7 is blocked until those gates pass; legacy routing and WASM remain intentionally present.

## M6 implementation and measurement procedure

The first M6 implementation commit adds local access preparation, joint short-gap attachment alignment, reversible blocker rip-up, outside-passage candidates, cached obstacle/segment lookup, coarse-to-expanded local support tracks, and incremental validation of changed routes. Full-set validation and effective-serialization validation remain mandatory. Profiling identified repeated spatial-index rebuilding, repeated style resolution, and unnecessary complete-set restarts as bottlenecks. No spacing default or hard rule was weakened.

`npm run bench` measures the integrated candidate boundary, including final serialized-geometry validation. It records first routing separately, two warmups, thirty measured runs by default, stage timing, individual statistics, outcomes, and observed heap/RSS. Set ROUTING_BENCH_OUTPUT to save JSON. Smaller ROUTING_BENCH_RUNS values are diagnostics and cannot establish p95 acceptance. Retained fixture generation is shared in scripts/bench-fixtures.ts and remains seed 42. Legacy comparison data is retained in baseline/benchmarks.json.

At the pre-cutover checkpoint the full suite passed 192 tests and four additional marked-loop regressions passed. The 80-unit passage again carries six lines, with excess demand using an outside passage. The candidate also checks different source/target marker pitches and effective container stroke width. Timing acceptance remains pending thirty-sample runs; production remains legacy.

## M6 acceptance results

Tested implementation: `662359cd8dc6e4fd2f584674bd805ac06dfa502a` (clean checkout at measurement). Same reference host and Node v24.22.0 as M0. Thirty measured runs after two warmups; routing includes scene construction, planned-set validation, and effective serialized-geometry validation. No competing benchmark or test jobs ran during measurement. Raw samples, first calls, memory observations and work counters are in [candidate-benchmarks.json](../tests/fixtures/routing/candidate-benchmarks.json).

| Fixture | Nodes | Edges | Max degree | Views | Median ms | p95 ms | Valid sets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| retained-25 | 28 | 30 | 4 | 30 | 23.87 | 33.11 | 30/30 |
| retained-100 | 110 | 124 | 4 | 123 | 113.24 | 133.73 | 30/30 |
| retained-300 | 330 | 374 | 5 | 373 | 817.28 | 863.85 | 30/30 |
| example | 23 | 12 | 4 | 12 | 15.62 | 18.37 | 30/30 |
| flows | 8 | 7 | 4 | 7 | 14.70 | 17.30 | 30/30 |
| mixed-fan | 3 | 4 | 4 | 2 | 5.13 | 5.86 | 30/30 |
| width-2-capacity | 2 | 7 | 7 | 1 | 0.99 | 1.15 | 30/30 |
| width-4-capacity | 2 | 6 | 6 | 1 | 0.91 | 1.03 | 30/30 |
| repeated | 2 | 3 | 3 | 1 | 0.52 | 0.59 | 30/30 |
| narrow-passage | 4 | 3 | 3 | 1 | 12.80 | 13.60 | 30/30 |
| nested | 7 | 1 | 1 | 1 | 1.15 | 1.60 | 30/30 |
| impossible-demand | 2 | 8 | 8 | 1 | — | — | 0/30 (expected capacity failure) |

All three release targets pass with complete raw and serialized geometry validation. Eleven successful fixtures produced 330/330 valid sets; the explicit impossible-demand fixture produced 30/30 capacity failures with edge/source context and no partial result. Historical legacy modes remain comparison observations, not equivalent valid solutions. The candidate is slower than legacy fast mode and the small beautiful cases; its 300-resource result is faster than legacy beautiful mode.

| Retained size | Search expansions | Potential graph vertices | Considered arcs | Counted work | Planned-set validation median ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 25 | 1468 | 14525 | 4992 | 2690 | 0.65 |
| 100 | 5206 | 37288 | 19618 | 17425 | 4.15 |
| 300 | 13164 | 121670 | 67049 | 121068 | 28.37 |

validationMs measures independent planned-set validation; effective-serialization validation is additionally included in routing stage time. Peak memory fields are observed process heap/RSS samples, not an isolated allocator high-water mark. First calls and parsing/placement/rendering stages are retained separately in JSON. All retained runs ended optional refinement at its 512-work budget while preserving a complete valid solution. Work counters are deterministic at the recorded policy.

Limits: 5,000 expansions per search; 2,000,000 total work; eight local terminal-repair passes; four global rounds with twelve alternatives each; local rip-up of up to three blockers; at most 128 outside track levels; two refinement passes with 512 extra work. Dense fixed-side demand fails by demonstrated capacity rather than weakened spacing. Separate tests cover forced total-budget failure, stopped refinement preserving success, and active cancellation of an actual large calculation. No worker was added; scheduled-task yields preserve cooperative cancellation. The bounded planner can still report search exhaustion for feasible unsearched arrangements and does not promise optimal length or crossings.

M6 completion: type checking and lint passed; full suite passed 192 tests before four added marked-loop cases (all four passed); three actual-viewer tests passed, including fourteen routing scenes. Updated representative renders are tracked alongside M5 comparisons. No node geometry changed. Next: M7 makes this pipeline production, removes the legacy dependency/modes/assets and temporary comparison adapters, then runs every repository gate.

## M7 cutover implementation

The production boundary, compiler, layout and renderer now use the accepted router with options objects. The default pitch is 10 and explicit pitch remains enforced. Removed the routing WASM adapter/declarations/dependency, quality branches/UI/initialization and temporary runtime comparison adapters. Historical raw data remains. The benchmark now runs the sole production boundary. Runtime and built assets are checked for legacy names and WASM; the dependency tree is checked separately.

Sixteen actual-viewer scenes now include the bundled architecture and flows examples. Their tests reproduced stencil-bound attachment projection and native waypoint rounding; centre-relative offsets and explicit native polylines fix both without relaxing validation. See the contract for exact observations. The tracked example was regenerated and its complete actual-viewer render reviewed. Caption placement remains unchanged and caption collisions are outside this migration.

Representative final renders: [example PNG](../tests/fixtures/routing/candidate-render/example.png), [example SVG](../tests/fixtures/routing/candidate-render/example.svg), [flows PNG](../tests/fixtures/routing/candidate-render/flows.png), [loops PNG](../tests/fixtures/routing/candidate-render/self-loops.png). Stored viewer paths, effective node geometry and layer-toggle invariance are retained as JSON. Final repository gates and a repeat production benchmark are recorded below when complete.

M7 repository validation before the final measurement: `npm ci`, `npm run check`, `npm run lint:ts`, `npm test` (186 passed), and `npm run web:build` passed. Production browser acceptance passed 32 tests with six conditional/pre-existing skips; the instrumented browser run passed all four routing revision/export cases. Actual live viewer validation passed all three tests, including sixteen full routing scenes. The final production build was restored after the instrumented build. The system dependency installer required sudo on this host; the same downloaded Chromium and locally extracted libnspr4/libnss3 used for M0–M6 ran all browser gates successfully. CI installs those dependencies normally with the requested Playwright command.

The dependency tree contains no legacy router package. Case-insensitive inspection of runtime source, package files and production assets found no legacy router, quality type/control, initialization promise, or routing WASM. Production browser requests are checked for WASM; test instrumentation is stripped from production output. All input edges on successful compilations receive explicit attachments and paths; missing endpoint input and insufficient side capacity produce source-aware DslError failures.

## Final production acceptance

Tested commit: `3f0e4e46d195d2c2b0741341a58ebcf933225c2d`, clean at measurement. `npm run bench` completed thirty samples per fixture on the same Intel Core i5-8365U / eight-logical-CPU Linux x64 reference host with Node v24.22.0 and 7.5 GiB RAM. Two warmups precede measured runs. [Production raw data](../tests/fixtures/routing/production-benchmarks.json) contains every sample, separate stages, work counters, first calls, outcomes and observed memory.

| Resources | Edges | Parse median ms | Place median ms | Routing median ms | Routing p95 ms | Target ms | Render median ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 25 | 30 | 0.23 | 0.07 | 24.96 | 30.48 | 100 | 0.42 |
| 100 | 124 | 0.53 | 0.10 | 113.46 | 140.56 | 250 | 1.67 |
| 300 | 374 | 1.15 | 0.28 | 810.25 | 874.98 | 1000 | 4.92 |

All three targets pass with independent complete-set and serialized-geometry validation enabled. The eleven successful fixtures produced **330/330 valid complete route sets**, including the two bundled examples; impossible explicitly fixed demand produced **30/30 expected capacity failures**, with no partial output. First routing calls for 25/100/300 resources were 85.35, 124.48, 852.44 ms. There is no routing runtime or WASM initialization. Peak observed process RSS during those groups was 205.6, 318.5, 458.3 MiB; these are process observations, not isolated router allocation peaks.

The retained fixture work counts remain 2,690 / 17,425 / 121,068, with one global repair round and no automatic vertical fallback in each. CI checks deterministic work ceilings of 5,000 / 20,000 / 150,000 for those fixtures and checks real cancellation and controlled total-budget failure separately. CI has no absolute latency assertion. Optional refinement stopped at its recorded budget while retaining a validated solution. The M6 work limits and capacity constraints remain unchanged; feasible arrangements outside the bounded alternatives can still report search exhaustion. Automatic caption placement remains outside scope.

### Changed file groups

| Milestone | Files and purpose |
| --- | --- |
| M0 | docs/routing-contract.md, routing-benchmarks.md, tests/fixtures/routing/, capture and benchmark scripts: measurable rules, independent placement and legacy observations |
| M1 | router/types.ts, geometry.ts, scene.ts, validate.ts, serialization.ts, render/edge-metrics.ts: independent scene, policy, geometry and render-aware validation |
| M2 | router/ports.ts, visibility.ts, search.ts, single.ts: dynamic ports, support tracks and deterministic single-edge search |
| M3 | router/ports.ts, lanes.ts, planner.ts: joint incident slots, separated passage lanes and validated transactions |
| M4 | router/planner.ts, refine.ts, search.ts: reversible repairs, lexicographic preference, budgets and observable cancellation |
| M5 | router/boundary.ts, compiler integration, drawio.ts, web.ts and CLI/browser/live tests: candidate integration and native-viewer acceptance before cutover |
| M6 | router/access.ts, outer.ts, ports.ts, scene.ts, lanes.ts, geometry.ts, visibility.ts, search.ts, validate.ts and benchmark scripts: profiled caching, joint slot alignment, local repair and measured work controls |
| M7 | layout/routing.ts, compiler.ts, layout/index.ts, config.ts, render files, web.ts, index.html, web.css, package files, tests and pages.yml: sole production pipeline, exact native encoding, dependency/mode removal, canonical browser/CLI acceptance; README.md, SKILL.md, layers.md and example.drawio: current usage and regenerated output |

M0–M7 are complete. No required implementation milestone remains. The production build was restored, the generated example reviewed as a full actual-viewer SVG/PNG, and runtime/package/build inspection confirms removal of the legacy dependency and modes. Local system-package installation remains an environment setup limitation documented above; provisioned Chromium libraries allowed all browser and real-viewer validation to execute.

## Follow-up: automatic terminal-capacity repair

A reported search-exhausted capacity error exposed a planner defect: candidate ranking used a six-endpoint heuristic even when effective markers, pitch and icon size allowed fewer terminals. A reproduced five-edge AWS fan at width 2 and pitch 24 needs one automatic vertical endpoint because each 78-unit horizontal side carries two target markers. The previous bounded beam could discard useful vertical choices and could not jointly move several over-capacity endpoints.

The planner now ranks actual ordered footprint capacity and performs bounded joint side reassignment before the final fallback round. Explicit sides and hard geometry rules are retained. Regression tests cover five AWS endpoints with hidden layers, 5/7/8/10 marked fan endpoints, minimum vertical endpoint counts in these scenes, and a genuinely blocked five-edge fixed side. The full suite passes 192 tests; the real viewer passes seventeen scenes, including the reproduced case. Retained-size deterministic work gates remain passing. The benchmark includes the new regression alongside retained fixtures; historical recorded timing tables remain observations of their listed commits.

## Follow-up: position-based automatic sides and rip-up retry

The horizontal-first policy was replaced by position-based default sides (see the routing contract). Automatic endpoints no longer carry a vertical penalty, `solutionScore` is now crossings, bends, length, and `verticalFallbacks` is always empty. The retained 300-resource fixture now uses about 189,000 work units, so its CI ceiling is 200,000 (25 and 100 resources are unchanged). Dense diagrams that exhausted the greedy search are retried with the failed edge routed first (up to 40 passes, 250,000 work each, at most half the total budget); two large real diagrams that previously failed with budget-exceeded now route. The full suite passes 213 tests. Work figures for the large diagrams were measured with the CLI only, not in the real viewer.
