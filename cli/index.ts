import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runCli, runPulsarCli, listPulsars, scheduleHint, type RunOptions } from "./engine";
import { humanReport, jsonReport, junitReport } from "./reporters";

const HELP = `Orbittest CLI — run a workspace's requests + assertions in CI.

Usage:
  orbittest run <workspace.json> [options]
  orbittest run <collection.json> -e <environment.json>   (Newman-style: loose files)
  orbittest pulsar list <workspace.json>
  orbittest pulsar run <id|name> --workspace <file> [--store <dir>] [--insecure]
  orbittest pulsar schedule <id|name> --workspace <file> [--store <dir>]

Options:
  -c, --collection <name|id>   Only run this collection (default: all)
      --folder <name>          Only run requests in this folder
  -e, --env <name|id|file>     Environment: a name/id (workspace) or a file path (collection)
  -d, --data <file.csv|json>   Data-driven run: one iteration per row
  -n, --iterations <n>         Repeat the run n times (ignored with --data)
  -r, --reporters <list>       Comma list: human,json,junit (default: human)
  -o, --out <dir>              Output dir for json/junit reports (default: cwd)
  -w, --workspace <file>       Workspace file (for the pulsar subcommands)
      --store <dir>            Pulsar run-results store dir (default: app data dir)
      --timeout <ms>           Per-request timeout override
      --insecure               Skip TLS certificate verification
      --bail                   Stop on the first failure
  -h, --help                   Show this help

Exit codes: 0 = all passed, 1 = test/assertion failures, 2 = fatal error.`;

async function pulsarCommand(
  sub: string,
  selector: string,
  values: { workspace?: string; store?: string; insecure?: boolean }
) {
  if (sub === "list") {
    const ws = selector || values.workspace;
    if (!ws) throw new Error("Provide a workspace file: orbittest pulsar list <workspace.json>");
    const monitors = listPulsars(ws);
    if (!monitors.length) {
      console.log("No monitors defined in this workspace.");
      return 0;
    }
    for (const m of monitors) {
      const every = Math.round(m.schedule.everyMs / 60000);
      console.log(`${m.id}  ${m.schedule.enabled ? "●" : "○"}  every ${every}m  ${m.name}`);
    }
    return 0;
  }

  if (!values.workspace) throw new Error("--workspace <file> is required for this command.");
  if (!selector)
    throw new Error(`Provide a monitor id or name: orbittest pulsar ${sub} <id> --workspace <file>`);

  if (sub === "run") {
    const { run, pulsar, storeDir } = await runPulsarCli({
      workspacePath: values.workspace,
      pulsarId: selector,
      storeDir: values.store,
      insecure: Boolean(values.insecure)
    });
    const verdict = run.ok ? "OK" : "FAIL";
    console.log(
      `[${verdict}] ${pulsar.name}: ${run.requests} request(s), ${run.failedRequests} failed, ${run.failedAssertions} assertion failure(s), ${run.durationMs}ms`
    );
    if (run.error) console.log(`  error: ${run.error}`);
    console.log(`  appended to ${storeDir}`);
    return run.ok ? 0 : 1;
  }

  if (sub === "schedule") {
    const monitor = listPulsars(values.workspace).find(
      (p) => p.id === selector || p.name.toLowerCase() === selector.toLowerCase()
    );
    if (!monitor) throw new Error(`Monitor "${selector}" not found.`);
    const hint = scheduleHint({
      pulsarId: monitor.id,
      workspacePath: values.workspace,
      storeDir: values.store || "<app-data>/pulsar",
      everyMs: monitor.schedule.everyMs,
      exe: process.execPath,
      script: process.argv[1] || "orbittest"
    });
    console.log(`Run-once command:\n  ${hint.runCommand}\n`);
    console.log(`Schedule it (${hint.platform}):\n  ${hint.scheduler}`);
    return 0;
  }

  throw new Error(`Unknown pulsar subcommand "${sub}". Use list | run | schedule.`);
}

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
      workspace: { type: "string", short: "w" },
      store: { type: "string" },
      timeout: { type: "string" },
      insecure: { type: "boolean" },
      bail: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });

  if (!values.help && positionals[0] === "pulsar") {
    const code = await pulsarCommand(positionals[1] || "", positionals[2] || "", values);
    process.exitCode = code;
    setTimeout(() => process.exit(process.exitCode), 2000).unref();
    return;
  }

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
  if (reporters.includes("json") || reporters.includes("junit")) mkdirSync(outDir, { recursive: true });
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
  // Drain, then exit, as a finished run does: exiting at once can abort on Windows while the
  // run's sockets are still closing.
  process.exitCode = 2;
  setTimeout(() => process.exit(2), 2000).unref();
});
