// Temporary internal CLI harness for parity checks before production cutover.
import { main } from "../src/cli.js";
import { compileCandidateDrawDsl } from "../src/layout/router/compiler.js";

main(process.argv.slice(2), compileCandidateDrawDsl).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
