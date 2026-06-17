import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runCli, type RunOptions } from "./engine";
import { humanReport, jsonReport, junitReport } from "./reporters";

const HELP = `Orbittest CLI — run a workspace's requests + assertions in CI.

Usage:
  orbittest run <workspace.json> [options]

Options:
  -c, --collection <name|id>   Only run this collection (default: all)
      --folder <name>          Only run requests in this folder
  -e, --env <name|id>          Environment to use (default: workspace active)
  -d, --data <file.csv|json>   Data-driven run: one iteration per row
  -n, --iterations <n>         Repeat the run n times (ignored with --data)
  -r, --reporters <list>       Comma list: human,json,junit (default: human)
  -o, --out <dir>              Output dir for json/junit reports (default: cwd)
      --timeout <ms>           Per-request timeout override
      --insecure               Skip TLS certificate verification
      --bail                   Stop on the first failure
  -h, --help                   Show this help

Exit codes: 0 = all passed, 1 = test/assertion failures, 2 = fatal error.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      collection: { type: "string", short: "c" },
      folder: { type: "string" },
      env: { type: "string", short: "e" },
      data: { type: "string", short: "d" },
      iterations: { type: "string", short: "n" },
      reporters: { type: "string", short: "r" },
      out: { type: "string", short: "o" },
      timeout: { type: "string" },
      insecure: { type: "boolean" },
      bail: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });

  if (values.help || positionals[0] !== "run" || !positionals[1]) {
    console.log(HELP);
    process.exit(values.help ? 0 : 2);
  }

  const opts: RunOptions = {
    workspacePath: positionals[1],
    collection: values.collection,
    folder: values.folder,
    environment: values.env,
    dataFile: values.data,
    iterations: values.iterations ? Number(values.iterations) : undefined,
    timeoutMs: values.timeout ? Number(values.timeout) : undefined,
    insecure: Boolean(values.insecure),
    bail: Boolean(values.bail)
  };

  const report = await runCli(opts);
  const reporters = (values.reporters || "human").split(",").map((r) => r.trim());
  const outDir = values.out || process.cwd();

  if (reporters.includes("human")) console.log(humanReport(report));
  if (reporters.includes("json")) {
    const file = join(outDir, "orbittest-report.json");
    writeFileSync(file, jsonReport(report));
    console.log(`JSON report written: ${file}`);
  }
  if (reporters.includes("junit")) {
    const file = join(outDir, "orbittest-junit.xml");
    writeFileSync(file, junitReport(report));
    console.log(`JUnit report written: ${file}`);
  }

  const failed = report.summary.failedAssertions + report.summary.failedRequests;
  // Set exitCode and let the event loop drain (avoids a libuv teardown race that process.exit
  // can trigger on Windows while sockets are closing). A safety net forces exit if anything lingers.
  process.exitCode = failed > 0 ? 1 : 0;
  setTimeout(() => process.exit(process.exitCode), 2000).unref();
}

main().catch((error) => {
  console.error(`\nError: ${error && error.message ? error.message : error}`);
  if (process.env.ORBIT_DEBUG) console.error(error);
  process.exit(2);
});
