import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DEFAULT_LAYOUT_CONFIG } from "../src/config.js";
import { parseDsl } from "../src/parser.js";
import { positionDocument } from "../src/layout/placement.js";
import { routeScene, routeSingleEdge } from "../src/layout/router/index.js";
import { createScene } from "../src/layout/router/scene.js";
import { initialChoices, planAllocated, planScene } from "../src/layout/router/planner.js";
import { allocatePorts, portCapacityConflicts, vertical } from "../src/layout/router/ports.js";
import { Work } from "../src/layout/router/search.js";
import { emptyStats, ROUTING_POLICY } from "../src/layout/router/types.js";
import { validatePaths } from "../src/layout/router/validate.js";
import { solutionScore } from "../src/layout/router/refine.js";
import { loadRoutingFixture } from "./router-harness.js";
import { makeDsl } from "../scripts/bench-fixtures.js";

async function trap() {
    const data = JSON.parse(await readFile(new URL("fixtures/routing/joint-repair-stress.json", import.meta.url), "utf8"));
    const definition = parseDsl("core:box a").nodes[0]!.definition;
    // Distant-port alignment would pre-solve this greedy trap, so keep it off to exercise repair.
    return createScene(data.nodes.map((node: object) => ({ ...node, definition })), data.edges, { ...DEFAULT_LAYOUT_CONFIG, edgeSpacing: 10 }, { ...ROUTING_POLICY, alignDistantFacing: false });
}

test("joint repair changes an accepted early route and keeps every automatic endpoint horizontal", async () => {
    const scene = await trap();
    const initial = await planAllocated(scene, initialChoices(scene), new Work(scene, emptyStats()));
    assert.notEqual(initial.kind, "ok");
    const earlier = [...scene.reservations.paths.values()];
    assert.ok(earlier.length > 0, "an earlier route must actually have been accepted");
    const repaired = await planScene(scene, new Work(scene, emptyStats()));
    assert.equal(repaired.kind, "ok", repaired.kind === "ok" ? "" : repaired.reason);
    if (repaired.kind !== "ok") return;
    assert.ok(earlier.some((path) => JSON.stringify(path) !== JSON.stringify(repaired.paths.find((p) => p.edgeId === path.edgeId))));
    assert.equal(solutionScore(scene, repaired.paths)[0], 0);
    assert.deepEqual(validatePaths(scene, repaired.paths), []);
    assert.ok(repaired.stats.rerouteAttempts >= 1);
});

test("a shorter vertical solution cannot replace a complete horizontal result", async () => {
    const fixture = await loadRoutingFixture("stacked"); const config = { ...fixture.ast.layout, edgeSpacing: 10 };
    const horizontal = await routeScene(fixture.nodes, fixture.ast.edges, config);
    const verticalEdge = { ...fixture.ast.edges[0]!, sourceSide: "bottom" as const, targetSide: "top" as const };
    const vertical = await routeSingleEdge(fixture.nodes, verticalEdge, config);
    assert.equal(horizontal.kind, "ok"); assert.equal(vertical.kind, "ok");
    if (horizontal.kind !== "ok" || vertical.kind !== "ok") return;
    const scene = createScene(fixture.nodes, fixture.ast.edges, config);
    assert.equal(solutionScore(scene, horizontal.paths)[0], 0);
    assert.ok(solutionScore(scene, horizontal.paths)[3]! > solutionScore(scene, vertical.paths)[3]!);
    assert.deepEqual(horizontal.stats.verticalFallbacks, []);
    assert.equal(solutionScore(createScene(fixture.nodes, [verticalEdge], config), vertical.paths)[0], 0, "explicit vertical sides have no automatic penalty");
});

test("fresh runs and reordered input Maps give identical geometry and work counters", async () => {
    const fixture = await loadRoutingFixture("greedy-trap"); const config = { ...fixture.ast.layout, edgeSpacing: 10 };
    const first = await routeScene(fixture.nodes, fixture.ast.edges, config);
    const second = await routeScene([...new Map(fixture.nodes.map((n) => [n.id, n])).values()].reverse(), [...fixture.ast.edges].reverse(), config);
    assert.equal(first.kind, "ok"); assert.equal(second.kind, "ok");
    if (first.kind !== "ok" || second.kind !== "ok") return;
    assert.deepEqual(first.paths, second.paths);
    const counters = ({ validationMs: _time, ...stats }: typeof first.stats) => stats;
    assert.deepEqual(counters(first.stats), counters(second.stats));
});

test("budget exhaustion never exports partial success; stopped refinement preserves a complete solution", async () => {
    const fixture = await loadRoutingFixture("facing"); const config = { ...fixture.ast.layout, edgeSpacing: 10 };
    const scene = createScene(fixture.nodes, fixture.ast.edges, config, { ...ROUTING_POLICY, maxTotalWork: 1 });
    const failed = await planScene(scene, new Work(scene, emptyStats()));
    assert.equal(failed.kind, "budget-exceeded"); assert.ok(!("paths" in failed));
    const enough = createScene(fixture.nodes, fixture.ast.edges, config, { ...ROUTING_POLICY, maxTotalWork: 2 });
    const complete = await planScene(enough, new Work(enough, emptyStats()));
    assert.equal(complete.kind, "ok");
    if (complete.kind === "ok") {
        assert.deepEqual(validatePaths(enough, complete.paths), []);
        assert.match(complete.stats.refinementStopped ?? "", /budget/);
    }
});

test("a real multi-edge search yields to a scheduled task and actively cancels", async () => {
    const ast = parseDsl(makeDsl(100, 42));
    const scene = createScene(positionDocument(ast), ast.edges, { ...ast.layout, edgeSpacing: 10 });
    const controller = new AbortController(); const stats = emptyStats();
    let settled = false; let observedActive = false;
    const pending = planScene(scene, new Work(scene, stats, { signal: controller.signal })).then((result) => { settled = true; return result; });
    const cancel = () => {
        if (stats.searchExpansions > 0 && !settled) { observedActive = true; controller.abort(); } else if (!settled) setTimeout(cancel, 0);
    };
    setTimeout(cancel, 0);
    const result = await pending;
    assert.equal(observedActive, true);
    assert.ok(stats.searchExpansions > 0);
    assert.equal(result.kind, "cancelled"); assert.ok(!("paths" in result));
});

for (const name of ["explicit-sides", "narrow-passage"]) {
    test(`bounded joint search produces valid output or scoped exhaustion for ${name}`, async () => {
        const fixture = await loadRoutingFixture(name); const config = { ...fixture.ast.layout, edgeSpacing: 10 };
        const result = await routeScene(fixture.nodes, fixture.ast.edges, config);
        assert.ok(result.stats.repairRounds <= 4); assert.ok(result.stats.refinementPasses <= 2);
        if (result.kind === "ok") {
            assert.deepEqual(validatePaths(createScene(fixture.nodes, fixture.ast.edges, config), result.paths), []);
            if (solutionScore(createScene(fixture.nodes, fixture.ast.edges, config), result.paths)[0]! > 0) assert.ok(result.stats.verticalFallbacks.every((fallback) => fallback.reason.includes("Horizontal alternatives")));
        } else assert.ok(["search-exhausted", "budget-exceeded"].includes(result.kind));
    });
}

test("five marked AWS endpoints in separate flows do not compete for horizontal capacity", async () => {
    const source = await readFile(new URL("fixtures/routing/regressions/automatic-capacity.drawdsl", import.meta.url), "utf8");
    const ast = parseDsl(source); const nodes = positionDocument(ast);
    const scene = createScene(nodes, ast.edges, ast.layout); const before = structuredClone(nodes);
    assert.ok(portCapacityConflicts(scene, initialChoices(scene)).length, "78-unit sides with markers and pitch 24 must not use a six-endpoint heuristic");
    const result = await routeScene(nodes, ast.edges, ast.layout);
    assert.equal(result.kind, "ok", result.kind === "ok" ? "" : result.reason);
    if (result.kind !== "ok") return;
    assert.equal(result.paths.length, 5);
    assert.equal(solutionScore(scene, result.paths)[0], 0, "each independent layer fits on left/right");
    assert.equal(result.stats.verticalFallbacks.length, 0);
    assert.deepEqual(validatePaths(scene, result.paths), []);
    assert.deepEqual(nodes, before);
    for (const layer of ast.layers) layer.visible = !layer.visible;
    const toggled = await routeScene(nodes, ast.edges, ast.layout);
    assert.equal(toggled.kind, "ok");
    if (toggled.kind === "ok") assert.deepEqual(toggled.paths, result.paths);
});

for (const [count, verticalEndpoints] of [[5, 0], [7, 1], [8, 2], [10, 4]] as const) {
    test(`joint capacity repair routes ${count} marked endpoints with ${verticalEndpoints} automatic vertical endpoints`, async () => {
        const ast = parseDsl(["core:box hub", ...Array.from({ length: count }, (_, i) => `core:box n${i}`), ...Array.from({ length: count }, (_, i) => `n${i} <--> hub`)].join("\n"));
        const nodes = positionDocument(ast); const scene = createScene(nodes, ast.edges, ast.layout);
        const result = await routeScene(nodes, ast.edges, ast.layout);
        assert.equal(result.kind, "ok", result.kind === "ok" ? "" : result.reason);
        if (result.kind !== "ok") return;
        assert.equal(solutionScore(scene, result.paths)[0], verticalEndpoints);
        assert.equal(result.paths.length, count);
        assert.deepEqual(validatePaths(scene, result.paths), []);
        if (verticalEndpoints) assert.ok(result.stats.verticalFallbacks.every((fallback) => fallback.reason.includes("Horizontal alternatives")));
    });
}

test("capacity repair never changes fixed sides or weakens marker spacing", async () => {
    const ast = parseDsl(["core:box hub", ...Array.from({ length: 5 }, (_, i) => `core:box n${i}`), ...Array.from({ length: 5 }, (_, i) => `n${i} --> R:hub`)].join("\n"));
    const result = await routeScene(positionDocument(ast), ast.edges, ast.layout);
    assert.equal(result.kind, "blocked");
    if (result.kind === "blocked") assert.match(result.reason, /hub:right.*5 incident endpoints/);
    assert.ok(!("paths" in result));
});

test("automatic overflow balances top/bottom while preserving explicitly pinned endpoints", () => {
    const ast = parseDsl(["core:box hub", ...Array.from({ length: 11 }, (_, i) => `core:box n${i}`),
        "n0 <--> T:hub", "L:n1 <--> R:hub", ...Array.from({ length: 9 }, (_, i) => `n${i + 2} <--> hub`)].join("\n"));
    const scene = createScene(positionDocument(ast), ast.edges, ast.layout);
    const choices = initialChoices(scene, true);
    assert.equal(choices.get(ast.edges[0]!.id)!.target, "top");
    assert.deepEqual(choices.get(ast.edges[1]!.id), { source: "left", target: "right" });
    const sides = ast.edges.map((edge) => choices.get(edge.id)!.target);
    assert.equal(sides.filter(vertical).length, 5, "six hub endpoints still use left/right");
    assert.ok(Math.abs(sides.filter((side) => side === "top").length - sides.filter((side) => side === "bottom").length) <= 1);
    assert.deepEqual(portCapacityConflicts(scene, choices), []);
    assert.equal(allocatePorts(scene, choices).ok, true);
    assert.equal(ast.edges.at(-1)!.targetSide, undefined, "automatic choices do not rewrite the DSL");
});

test("automatic overflow counts both self-loop endpoints", () => {
    const ast = parseDsl(["core:box hub", ...Array(6).fill("hub <--> hub")].join("\n"));
    const scene = createScene(positionDocument(ast), ast.edges, ast.layout);
    const choices = initialChoices(scene, true);
    const sides = [...choices.values()].flatMap((choice) => [choice.source, choice.target]);
    for (const side of ["left", "right", "top", "bottom"]) assert.equal(sides.filter((value) => value === side).length, 3);
    assert.deepEqual(portCapacityConflicts(scene, choices), []);
    assert.equal(allocatePorts(scene, choices).ok, true);
});

test("impossible all-side capacity names every overloaded service before searching", async () => {
    const ast = parseDsl(["edge-spacing 16", "aws:client client", "aws:tgw gen_tgw", "aws:cloudfront rental_domain",
        "layer hidden [width=2, visible=false] {",
        ...Array(11).fill("client --- client"), ...Array(12).fill("gen_tgw --- gen_tgw"), ...Array(10).fill("rental_domain --- rental_domain"), "}"].join("\n"));
    const nodes = positionDocument(ast);
    const result = await routeScene(nodes, ast.edges, ast.layout);
    assert.equal(result.kind, "blocked");
    if (result.kind !== "blocked") return;
    for (const [id, count] of [["client", 22], ["gen_tgw", 24], ["rental_domain", 20]]) assert.ok(result.reason.includes(`${id}: ${count} incident endpoints exceed capacity of at most 16`), result.reason);
    assert.match(result.reason, /within this routing layer consume ports/);
    assert.ok(result.edgeId && ast.edges.some((edge) => edge.id === result.edgeId && edge.line));
    assert.equal(result.stats.searchExpansions, 0);
    assert.equal(result.stats.rerouteAttempts, 0);
    assert.equal(result.stats.work, 0);
});

test("all-side capacity accepts exact fits and rejects only proven overflow", () => {
    for (const count of [16, 17]) {
        const ast = parseDsl(["edge-spacing 16", "aws:client hub", "aws:client peer", ...Array(count).fill("hub --- peer")].join("\n"));
        const scene = createScene(positionDocument(ast), ast.edges, ast.layout);
        const allocation = allocatePorts(scene, initialChoices(scene, true));
        assert.equal(allocation.ok, count === 16);
        if (!allocation.ok) assert.equal(allocation.proven, true);
    }
});

test("mixed arrowhead footprints can exhaust the perimeter even below the slot-count bound", async () => {
    const ast = parseDsl(["edge-spacing 10", "aws:client client", "aws:client peer",
        ...Array(9).fill("peer --> client"), ...Array(13).fill("client --- peer")].join("\n"));
    const nodes = positionDocument(ast);
    const result = await routeScene(nodes, ast.edges, ast.layout);
    assert.equal(result.kind, "blocked");
    if (result.kind === "blocked") assert.match(result.reason, /client: 22 incident endpoints exceed marker\/clearance capacity/);
    assert.equal(result.stats.searchExpansions, 0);
});

test("capacity repair handles more than eight independently crowded services", async () => {
    const source = ["edge-spacing 24", "node-spacing 160", ...Array.from({ length: 9 }, (_, group) => [
        `core:layout g${group} {`,
        `aws:lambda hub${group}`,
        ...Array.from({ length: 5 }, (_, i) => `aws:lambda n${group}_${i}`),
        "}",
        `layer flow${group} [width=2, visible=false] {`,
        ...Array.from({ length: 5 }, (_, i) => `n${group}_${i} --> hub${group}`),
        "}",
    ].join("\n"))].join("\n");
    const ast = parseDsl(source); const nodes = positionDocument(ast);
    const scene = createScene(nodes, ast.edges, ast.layout);
    assert.equal(new Set(portCapacityConflicts(scene, initialChoices(scene)).map((conflict) => conflict.nodeId)).size, 9);
    const result = await routeScene(nodes, ast.edges, ast.layout);
    assert.equal(result.kind, "ok", result.kind === "ok" ? "" : result.reason);
    if (result.kind !== "ok") return;
    assert.equal(result.paths.length, 45);
    assert.equal(result.stats.repairRounds, 1, "automatic overflow bypasses whole-scene capacity repair");
    assert.ok(result.stats.work < 50_000, `Overflow routing used ${result.stats.work} work units`);
    assert.deepEqual(validatePaths(scene, result.paths), []);
    assert.equal(solutionScore(scene, result.paths)[0], 9);
});
