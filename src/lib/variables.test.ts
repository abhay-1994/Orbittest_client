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
    const env = {
      id: "env-1",
      name: "Dev",
      variables: [{ ...row("baseUrl", "https://env.example"), enabled: false }]
    };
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

  const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c";

  it("flags a new row secret when the script marked the key { secret: true }", () => {
    const next = upsertVariables([], { sessionId: "plain-id-123" }, new Set(["sessionId"]));
    expect(next[0].secret).toBe(true);
  });

  it("upgrades an existing row to secret on an explicit mark, and never clears the flag", () => {
    const rows = [row("token", "old"), { ...row("apiKey", "x"), secret: true }];
    const next = upsertVariables(rows, { token: "new", apiKey: "y" }, new Set(["token"]));
    expect(next.find((r) => r.key === "token")?.secret).toBe(true);
    expect(next.find((r) => r.key === "apiKey")?.secret).toBe(true); // user's flag survives
  });

  it("auto-flags a NEW row whose value looks like a credential (JWT)", () => {
    const next = upsertVariables([], { token: JWT });
    expect(next[0].secret).toBe(true);
  });

  it("auto-flags a NEW row by name context (apiKey + long opaque value)", () => {
    const next = upsertVariables([], { apiKey: "abc123def456ghi789" });
    expect(next[0].secret).toBe(true);
  });

  it("does not auto-flag ordinary values, and never auto-upgrades an existing row", () => {
    const fresh = upsertVariables([], { page: "2", baseUrl: "https://api.example.com" });
    expect(fresh.every((r) => !r.secret)).toBe(true);
    const existing = upsertVariables([row("token", "old")], { token: JWT }); // user chose unflagged
    expect(existing[0].secret).toBeUndefined();
  });
});
