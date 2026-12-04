import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listPulsars, runPulsarCli, scheduleHint } from "./engine";

// End-to-end Tier-2 check: a real workspace + a real local server + the NDJSON store on disk.
// Mirrors what a cron/Task-Scheduler invocation does, and confirms the app would read the result.

let server: Server;
let base = "";
let dir = "";
let workspaceFile = "";
let storeDir = "";

function makeWorkspace(url: string) {
  return {
    version: 3,
    activeEnvironmentId: "env-1",
    globals: [],
    environments: [
      { id: "env-1", name: "Local", variables: [{ id: "v", key: "base", value: url, enabled: true }] }
    ],
    collections: [
      {
        id: "c1",
        name: "Health",
        variables: [],
        requests: [
          {
            id: "r1",
            name: "Ping",
            method: "GET",
            url: "{{base}}/ok",
            headers: [],
            query: [],
            bodyType: "none",
            body: "",
            formRows: [],
            auth: { type: "none", addTo: "header" },
            preRequestScript: "",
            testScript: 'ot.test("is 200", () => ot.expect(ot.response.status).toBe(200));'
          }
        ]
      }
    ],
    pulsars: [
      {
        id: "pulsar-test",
        name: "Prod health",
        collectionId: "c1",
        schedule: { everyMs: 300000, enabled: true },
        alerts: { onAssertionFail: true, channels: [{ kind: "desktop" }] },
        createdAt: ""
      }
    ],
    history: []
  };
}

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  base = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}` : "";
  dir = mkdtempSync(join(tmpdir(), "pulsar-cli-"));
  storeDir = join(dir, "store");
  workspaceFile = join(dir, "workspace.json");
  writeFileSync(workspaceFile, JSON.stringify(makeWorkspace(base)));
});

afterAll(() => {
  server?.close();
});

describe("runPulsarCli", () => {
  it("lists monitors from a workspace", () => {
    const monitors = listPulsars(workspaceFile);
    expect(monitors).toHaveLength(1);
    expect(monitors[0].name).toBe("Prod health");
  });

  it("runs the monitor against a live server and appends a passing run to the NDJSON store", async () => {
    const { run, storeDir: used } = await runPulsarCli({
      workspacePath: workspaceFile,
      pulsarId: "pulsar-test",
      storeDir
    });
    expect(run.ok).toBe(true);
    expect(run.requests).toBe(1);
    expect(run.statuses).toEqual([200]);
    expect(run.passedAssertions).toBe(1);
    expect(run.source).toBe("cli");

    const file = join(used, "pulsar-test.ndjson");
    expect(existsSync(file)).toBe(true);
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    const persisted = JSON.parse(lines[0]);
    expect(persisted.ok).toBe(true);
    expect(persisted.source).toBe("cli");
  });

  it("resolves a monitor by name too", async () => {
    const { run } = await runPulsarCli({ workspacePath: workspaceFile, pulsarId: "Prod health", storeDir });
    expect(run.requests).toBe(1);
  });

  it("throws for an unknown monitor", async () => {
    await expect(runPulsarCli({ workspacePath: workspaceFile, pulsarId: "nope", storeDir })).rejects.toThrow(
      /not found/i
    );
  });
});

describe("scheduleHint", () => {
  it("builds a run command and an OS scheduler line", () => {
    const hint = scheduleHint({
      pulsarId: "pulsar-test",
      workspacePath: "C:/ws.json",
      storeDir: "C:/store",
      everyMs: 300000,
      exe: "node",
      script: "orbittest.cjs"
    });
    expect(hint.runCommand).toContain("pulsar run");
    expect(hint.runCommand).toContain("--workspace");
    expect(hint.scheduler.length).toBeGreaterThan(0);
    if (process.platform === "win32") expect(hint.scheduler).toContain("schtasks");
  });
});
