import { describe, it, expect } from "vitest";
import { effectiveEnvironment, upsertVariables } from "./variables";
import type { KeyValueRow, Workspace } from "../vite-env";

const row = (key: string, value: string): KeyValueRow => ({ id: `id-${key}`, key, value });

function workspace(): Workspace {
  return {
    version: 1,
    workspacePath: "",
    activeEnvironmentId: "env-1",
    globals: [row("baseUrl", "https://global.example"), row("apiVersion", "v1")],
    collections: [
      { id: "col-1", name: "API", requests: [], variables: [row("baseUrl", "https://collection.example")] }
    ],
    environments: [],
    history: [],
    createdAt: "",
    updatedAt: ""
  };
}

describe("effectiveEnvironment", () => {
  it("layers global < collection < environment so the narrowest scope wins", () => {
    const env = { id: "env-1", name: "Dev", variables: [row("baseUrl", "https://env.example")] };
    const merged = effectiveEnvironment(workspace(), "col-1", env);
    // Later entries override earlier ones when resolved (last write wins).
    const resolved = Object.fromEntries(merged.variables.map((v) => [v.key, v.value]));
    expect(resolved.baseUrl).toBe("https://env.example");
    expect(resolved.apiVersion).toBe("v1");
  });

  it("falls back to collection value when environment lacks the key", () => {
    const merged = effectiveEnvironment(workspace(), "col-1", null);
    const resolved = Object.fromEntries(merged.variables.map((v) => [v.key, v.value]));
    expect(resolved.baseUrl).toBe("https://collection.example");
  });

  it("handles a null workspace without throwing", () => {
    const merged = effectiveEnvironment(null, undefined, null);
    expect(merged.name).toBe("No Environment");
    expect(merged.variables).toEqual([]);
  });

  it("excludes disabled rows so a disabled higher scope does not shadow a lower one", () => {
    const ws = workspace();
    // Disable the environment's baseUrl — resolution should fall back to the collection value.
    const env = { id: "env-1", name: "Dev", variables: [{ ...row("baseUrl", "https://env.example"), enabled: false }] };
    const merged = effectiveEnvironment(ws, "col-1", env);
    const resolved = Object.fromEntries(merged.variables.map((v) => [v.key, v.value]));
    expect(resolved.baseUrl).toBe("https://collection.example");
    expect(merged.variables.some((v) => v.value === "https://env.example")).toBe(false);
  });

  it("drops blank-key rows", () => {
    const env = { id: "env-1", name: "Dev", variables: [{ id: "x", key: "", value: "ghost" }] };
    const merged = effectiveEnvironment(workspace(), "col-1", env);
    expect(merged.variables.some((v) => v.key === "")).toBe(false);
  });
});

describe("upsertVariables", () => {
  it("updates an existing key in place without mutating the input", () => {
    const rows = [row("token", "old")];
    const next = upsertVariables(rows, { token: "new" });
    expect(next.find((r) => r.key === "token")?.value).toBe("new");
    expect(rows[0].value).toBe("old"); // original untouched
  });

  it("appends new keys", () => {
    const next = upsertVariables([], { a: "1", b: "2" });
    expect(next.map((r) => r.key).sort()).toEqual(["a", "b"]);
  });

  it("accepts undefined as the starting list", () => {
    const next = upsertVariables(undefined, { x: "1" });
    expect(next).toHaveLength(1);
    expect(next[0].value).toBe("1");
  });
});
