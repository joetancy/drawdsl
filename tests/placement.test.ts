import assert from "node:assert/strict";
import test from "node:test";
import { positionDocument } from "../src/layout/placement.js";
import { parseDsl } from "../src/parser.js";

for (const direction of ["right", "left", "down", "up"]) {
    for (const nested of [false, true]) {
        test(`${direction} placement ${nested ? "inside a container" : "at the root"} preserves declaration order and mixed sizes`, () => {
            const declarations = 'core:box a "A"\ncore:image b "https://example.com/image.png" [sizeMultiplier=2]\ncore:text c "C"';
            const settings = `direction ${direction}\nlayer-spacing ${nested ? 13 : 37}\npadding 11\n`;
            const source = nested ? `layer-spacing 37\ncore:group outer {\n${settings}${declarations}\n}` : settings + declarations;
            const nodes = positionDocument(parseDsl(source));
            const children = nodes.filter((node) => ["a", "b", "c"].includes(node.id));
            const horizontal = direction === "right" || direction === "left";
            const reverse = direction === "left" || direction === "up";
            const main = horizontal ? "x" : "y";
            const cross = horizontal ? "y" : "x";
            const size = horizontal ? "width" : "height";
            const crossSize = horizontal ? "height" : "width";
            const parent = nodes.find((node) => node.id === "outer");
            assert.deepEqual(children.map((node) => node.id), ["a", "b", "c"]);
            for (let i = 1; i < children.length; i++) {
                const before = children[i - 1]!;
                const after = children[i]!;
                assert.equal(reverse ? before[main] - after[main] - after[size] : after[main] - before[main] - before[size], nested ? 13 : 37);
                assert.equal(before[cross] + before[crossSize] / 2, after[cross] + after[crossSize] / 2);
            }
            assert.equal(Math.min(...children.map((node) => node[main])) - (parent?.[main] ?? 0), 11);
            if (parent) {
                assert.equal(parent[size], children.reduce((total, node) => total + node[size], 0) + 26 + 22);
                assert.equal(parent[crossSize], Math.max(...children.map((node) => node[crossSize])) + 22);
            }
            // Reversed edges, a cycle, and a self-loop must not affect placement.
            assert.deepEqual(positionDocument(parseDsl(source + "\nc --> a\na --> b\nb --> c\na --> a")), nodes);
            assert.deepEqual(positionDocument(parseDsl(source)), nodes);
        });
    }
}

test("explicit columns override direction and retain grid spacing and nested coordinates", () => {
    const nodes = positionDocument(parseDsl(`padding 7
layer-spacing 99
core:group outer {
    direction left
    core:layout inner {
        direction up
        col 2
        node-spacing 19
        aws:lambda a
        aws:lambda b
        aws:lambda c
    }
}`));
    const node = (id: string) => nodes.find((item) => item.id === id)!;
    assert.equal(node("outer").x, 7);
    assert.equal(node("inner").x - node("outer").x, 7);
    assert.equal(node("a").x - node("inner").x, 7);
    assert.equal(node("b").x - node("a").x - node("a").width, 19);
    assert.equal(node("c").y - node("a").y - node("a").height, 19);
    assert.equal(node("a").x, node("c").x);
});

test("placement handles an empty document and empty minimum-size containers", () => {
    assert.deepEqual(positionDocument(parseDsl("")), []);
    const [container] = positionDocument(parseDsl('core:group empty "Empty" {\n}'));
    assert.equal(container?.width, 240);
    assert.equal(container?.height, 120);
});
