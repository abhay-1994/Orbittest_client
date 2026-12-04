import { describe, it, expect } from "vitest";
import {
  runTestScript,
  runPreRequestScript,
  flattenWrites,
  emptyWrites,
  overlayEnvironment
} from "./tests";
import type { Environment, HistoryItem } from "../vite-env";

const item = (over: Partial<HistoryItem> = {}): HistoryItem => ({
  id: "h1",
  requestId: "r1",
  requestName: "req",
  url: "https://example.test",
  method: "GET",
  status: 200,
  statusText: "OK",
  ok: true,
  durationMs: 120,
  sizeBytes: 42,
  headers: { "content-type": "application/json" },
  body: { token: "abc", items: [1, 2, 3] },
  rawBody: '{"token":"abc"}',
  schema: null,
  schemaDiff: [],
  secretFindings: [],
  createdAt: "",
  ...over
});

describe("runTestScript", () => {
  it("records a passing assertion", async () => {
    const { results } = await runTestScript(
      `ot.test("status is 200", () => { ot.expect(ot.response.status).toBe(200); });`,
      item(),
      null
    );
    expect(results).toHaveLength(1);
    expect(results[0].passed).toBe(true);
  });

  it("records a failing assertion with a message", async () => {
    const { results } = await runTestScript(
      `ot.test("wrong", () => { ot.expect(ot.response.status).toBe(404); });`,
      item(),
      null
    );
    expect(results[0].passed).toBe(false);
    expect(results[0].error).toContain("404");
  });

  it("exposes the parsed JSON body and supports toContain", async () => {
    const { results } = await runTestScript(
      `ot.test("has items", () => { ot.expect(ot.response.json.items).toContain(2); });`,
      item(),
      null
    );
    expect(results[0].passed).toBe(true);
  });

  it("captures a value to the environment scope via setEnvVar", async () => {
    const { writes } = await runTestScript(`ot.setEnvVar("token", ot.response.json.token);`, item(), null);
    expect(writes.environment).toEqual({ token: "abc" });
  });

  it("records an explicit { secret: true } mark per persisted scope", async () => {
    const { writes } = await runTestScript(
      `ot.setEnvVar("token", "t", { secret: true });
       ot.setCollectionVar("colKey", "c", { secret: true });
       ot.setGlobalVar("plain", "g");`,
      item(),
      null
    );
    expect(writes.secrets?.environment).toEqual(["token"]);
    expect(writes.secrets?.collection).toEqual(["colKey"]);
    expect(writes.secrets?.global).toEqual([]);
  });

  it("ignores { secret: true } on setVar — local writes never persist", async () => {
    const { writes } = await runTestScript(`ot.setVar("temp", "x", { secret: true });`, item(), null);
    expect(writes.local).toEqual({ temp: "x" });
    expect(writes.secrets).toEqual({ environment: [], collection: [], global: [] });
  });

  it("reports a script syntax error as a failed result rather than throwing", async () => {
    const { results } = await runTestScript(`this is not valid js (((`, item(), null);
    expect(results[0].passed).toBe(false);
    expect(results[0].name).toBe("Script error");
  });

  it("returns nothing for an empty script", async () => {
    const { results, writes } = await runTestScript("   ", item(), null);
    expect(results).toEqual([]);
    expect(writes).toEqual(emptyWrites());
  });
});

describe("runPreRequestScript", () => {
  it("stages a local variable via setVar", async () => {
    const { writes } = await runPreRequestScript(`ot.setVar("requestId", "fixed-id");`, null);
    expect(writes.local).toEqual({ requestId: "fixed-id" });
  });

  it("reads existing environment variables via env.get", async () => {
    const env: Environment = { id: "e", name: "Dev", variables: [{ id: "v", key: "host", value: "x" }] };
    const { writes, error } = await runPreRequestScript(`ot.setVar("copy", ot.env.get("host"));`, env);
    expect(error).toBeUndefined();
    expect(writes.local.copy).toBe("x");
  });

  it("returns an error string when the script throws", async () => {
    const { error } = await runPreRequestScript(`throw new Error("boom");`, null);
    expect(error).toContain("boom");
  });
});

describe("flattenWrites precedence", () => {
  it("resolves local > environment > collection > global", () => {
    const writes = emptyWrites();
    writes.global.x = "g";
    writes.collection.x = "c";
    writes.environment.x = "e";
    writes.local.x = "l";
    expect(flattenWrites(writes).x).toBe("l");
  });
});

describe("overlayEnvironment", () => {
  it("returns the original environment when there are no overrides", () => {
    const env: Environment = { id: "e", name: "Dev", variables: [] };
    expect(overlayEnvironment(env, {})).toBe(env);
  });

  it("overlays values without mutating the source environment", () => {
    const env: Environment = { id: "e", name: "Dev", variables: [{ id: "v", key: "a", value: "1" }] };
    const next = overlayEnvironment(env, { a: "2", b: "3" });
    expect(next?.variables.find((v) => v.key === "a")?.value).toBe("2");
    expect(next?.variables.find((v) => v.key === "b")?.value).toBe("3");
    expect(env.variables[0].value).toBe("1"); // original untouched
  });
});
