import { describe, expect, it } from "vitest";
import {
  activeQuery,
  collectVariables,
  extractLocalVars,
  filterVariables,
  isDynamicVar,
  scanTokens,
  unresolvedNames
} from "./variable-scan";
import type { VarInfo } from "./variable-scan";
import type { Environment, Workspace } from "../vite-env";

const row = (key: string, value: string) => ({ id: key, key, value, enabled: true });

const workspace = {
  globals: [row("apiKey", "g")],
  collections: [
    { id: "c1", name: "C", requests: [], variables: [row("baseUrl", "https://c"), row("apiKey", "c")] }
  ]
} as unknown as Workspace;

const environment = {
  id: "e1",
  name: "Dev",
  variables: [row("baseUrl", "https://e"), row("token", "t")]
} as Environment;

describe("collectVariables", () => {
  it("tags each variable with the highest-precedence scope that defines it", () => {
    const vars = collectVariables(workspace, "c1", environment);
    const byName = Object.fromEntries(vars.map((v) => [v.name, v.scope]));
    expect(byName.token).toBe("environment");
    expect(byName.baseUrl).toBe("environment"); // env overrides collection
    expect(byName.apiKey).toBe("collection"); // collection overrides global
  });

  it("recognises script-defined locals as the highest precedence", () => {
    const vars = collectVariables(workspace, "c1", environment, ['ot.setVar("token", "x")']);
    expect(vars.find((v) => v.name === "token")?.scope).toBe("local");
  });
});

describe("dynamic variables", () => {
  it("exposes built-in dynamic vars under the dynamic scope", () => {
    const vars = collectVariables(workspace, "c1", environment);
    expect(vars.find((v) => v.name === "$randomUUID")?.scope).toBe("dynamic");
    expect(isDynamicVar("$timestamp")).toBe(true);
    expect(isDynamicVar("baseUrl")).toBe(false);
  });

  it("lets a user-defined variable override a dynamic name", () => {
    const ws = {
      globals: [row("$timestamp", "fixed")],
      collections: workspace.collections
    } as unknown as Workspace;
    const vars = collectVariables(ws, "c1", environment);
    expect(vars.find((v) => v.name === "$timestamp")?.scope).toBe("global");
  });

  it("does not flag dynamic tokens as unresolved", () => {
    const known = new Map(collectVariables(workspace, "c1", environment).map((v) => [v.name, v]));
    expect(unresolvedNames(["{{$randomUUID}}/{{token}}"], known)).toEqual([]);
  });
});

describe("unresolvedNames", () => {
  it("reports only tokens that resolve to no scope, deduped", () => {
    const known = new Map(collectVariables(workspace, "c1", environment).map((v) => [v.name, v]));
    expect(unresolvedNames(["{{baseUrl}}/{{missing}}", "{{missing}}?x={{gone}}"], known).sort()).toEqual([
      "gone",
      "missing"
    ]);
  });
});

describe("collectVariables secret flag", () => {
  it("carries the secret flag through", () => {
    const ws = {
      globals: [{ id: "g", key: "apiKey", value: "x", secret: true }],
      collections: [{ id: "c1", name: "C", requests: [], variables: [] }]
    } as unknown as Workspace;
    const info = collectVariables(ws, "c1", null).find((v: VarInfo) => v.name === "apiKey");
    expect(info?.secret).toBe(true);
  });
});

describe("extractLocalVars", () => {
  it("pulls setVar names from a script", () => {
    expect(extractLocalVars('ot.setVar("a", 1); ot.setVar(`b`, 2)')).toEqual(["a", "b"]);
  });
});

describe("scanTokens", () => {
  it("locates tokens and marks unknown names with a null scope", () => {
    const known = new Map(collectVariables(workspace, "c1", environment).map((v) => [v.name, v]));
    const tokens = scanTokens("{{baseUrl}}/x?k={{missing}}", known);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toMatchObject({ name: "baseUrl", scope: "environment" });
    expect(tokens[1]).toMatchObject({ name: "missing", scope: null });
  });
});

describe("activeQuery", () => {
  it("triggers inside an unclosed token", () => {
    expect(activeQuery("{{ba", 4)).toEqual({ tokenStart: 0, query: "ba" });
    expect(activeQuery("https://{{base", 14)).toEqual({ tokenStart: 8, query: "base" });
  });
  it("does not trigger once the token is closed or across a newline", () => {
    expect(activeQuery("{{base}}", 8)).toBeNull();
    expect(activeQuery("{{ba\nse", 7)).toBeNull();
  });
});

describe("filterVariables", () => {
  it("ranks prefix matches ahead of substring matches", () => {
    const vars = collectVariables(workspace, "c1", environment);
    const names = filterVariables(vars, "ba").map((v) => v.name);
    expect(names[0]).toBe("baseUrl");
  });
});
