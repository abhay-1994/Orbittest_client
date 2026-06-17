import { describe, expect, it } from "vitest";
import { activeQuery, collectVariables, extractLocalVars, filterVariables, scanTokens } from "./variable-scan";
import type { Environment, Workspace } from "../vite-env";

const row = (key: string, value: string) => ({ id: key, key, value, enabled: true });

const workspace = {
  globals: [row("apiKey", "g")],
  collections: [{ id: "c1", name: "C", requests: [], variables: [row("baseUrl", "https://c"), row("apiKey", "c")] }]
} as unknown as Workspace;

const environment = { id: "e1", name: "Dev", variables: [row("baseUrl", "https://e"), row("token", "t")] } as Environment;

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
