import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { compileDrawDsl } from "../src/compiler.js";

const execute = promisify(execFile);
test("CLI matches canonical compilation and preserves failure context", async () => {
    const folder = await mkdtemp(join(tmpdir(), "drawdsl-cli-"));
    try {
        const source = 'core:box a "CLI"\ncore:box b\na --> b';
        const input = join(folder, "input.drawdsl"); const output = join(folder, "output.drawio");
        await writeFile(input, source);
        const result = await execute(process.execPath, ["--import", "tsx", "src/drawdsl.ts", input, output]);
        assert.match(result.stdout, /Created/);
        assert.equal(await readFile(output, "utf8"), await compileDrawDsl(source));
        const impossible = "core:box a\ncore:box b\n" + Array(8).fill("R:a --- L:b [width=20]").join("\n");
        await writeFile(input, impossible);
        await assert.rejects(execute(process.execPath, ["--import", "tsx", "src/drawdsl.ts", input, output]), (error: unknown) => {
            const failure = error as { code: number; stderr: string };
            return failure.code === 1 && /Line 3: Routing edge edge:/.test(failure.stderr) && /capacity/.test(failure.stderr);
        });
        assert.equal(await readFile(output, "utf8"), await compileDrawDsl(source));
    } finally { await rm(folder, { recursive: true, force: true }); }
});
