import { describe, expect, it } from "vitest";
import { collectionVarReport } from "./collection-vars";
import type { ApiRequest, Collection, Workspace } from "../vite-env";

function req(partial: Partial<ApiRequest>): ApiRequest {
  return {
    id: partial.id || "r",
    name: partial.name || "R",
    method: "GET",
    url: "",
    headers: [],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none", addTo: "header" },
    ...partial
  };
}

const workspace: Workspace = {
  version: 3,
  workspacePath: "",
  activeEnvironmentId: "env-1",
  globals: [{ id: "g1", key: "apiKey", value: "secret", enabled: true }],
  collections: [],
  environments: [
    {
      id: "env-1",
      name: "Local",
      variables: [{ id: "e1", key: "baseUrl", value: "https://x", enabled: true }]
    }
  ],
  history: [],
  createdAt: "",
  updatedAt: ""
};

const environment = workspace.environments[0];

describe("collectionVarReport", () => {
  it("lists the collection's own variables (with keys only)", () => {
    const collection: Collection = {
      id: "c1",
      name: "Alpha",
      requests: [],
      variables: [
        { id: "v1", key: "token", value: "abc", enabled: true },
        { id: "v2", key: "", value: "ignored", enabled: true }
      ]
    };
    const report = collectionVarReport(workspace, collection, environment);
    expect(report.collectionVars.map((v) => v.key)).toEqual(["token"]);
  });

  it("detects referenced variables and resolves their scope", () => {
    const collection: Collection = {
      id: "c1",
      name: "Alpha",
      variables: [{ id: "v1", key: "token", value: "abc", enabled: true }],
      requests: [
        req({
          url: "{{baseUrl}}/users",
          headers: [{ id: "h", key: "Authorization", value: "Bearer {{token}}", enabled: true }]
        }),
        req({ url: "{{baseUrl}}/keys", body: '{"k":"{{apiKey}}","missing":"{{nope}}"}' })
      ]
    };
    const report = collectionVarReport(workspace, collection, environment);
    const byName = Object.fromEntries(report.used.map((u) => [u.name, u.scope]));
    expect(byName).toEqual({
      apiKey: "global",
      baseUrl: "environment",
      nope: null,
      token: "collection"
    });
  });

  it("flags usesShared when an environment or global variable is referenced", () => {
    const usesEnv: Collection = { id: "c1", name: "A", requests: [req({ url: "{{baseUrl}}/x" })] };
    const noShared: Collection = {
      id: "c2",
      name: "B",
      variables: [{ id: "v", key: "token", value: "t", enabled: true }],
      requests: [
        req({ url: "https://x", headers: [{ id: "h", key: "A", value: "{{token}}", enabled: true }] })
      ]
    };
    expect(collectionVarReport(workspace, usesEnv, environment).usesShared).toBe(true);
    expect(collectionVarReport(workspace, noShared, environment).usesShared).toBe(false);
  });

  it("masks secret values and tags dynamic references", () => {
    const ws: Workspace = {
      ...workspace,
      globals: [{ id: "g1", key: "apiKey", value: "super-secret", enabled: true, secret: true }]
    };
    const collection: Collection = {
      id: "c1",
      name: "A",
      variables: [],
      requests: [
        req({
          url: "{{baseUrl}}/x?id={{$randomUUID}}",
          headers: [{ id: "h", key: "K", value: "{{apiKey}}", enabled: true }]
        })
      ]
    };
    const report = collectionVarReport(ws, collection, environment);
    const apiKey = report.used.find((u) => u.name === "apiKey");
    expect(apiKey?.secret).toBe(true);
    expect(apiKey?.value).toBe(""); // never expose the secret value
    expect(report.used.find((u) => u.name === "$randomUUID")?.scope).toBe("dynamic");
  });

  it("dedupes a variable referenced in multiple requests", () => {
    const collection: Collection = {
      id: "c1",
      name: "A",
      requests: [req({ url: "{{baseUrl}}/a" }), req({ url: "{{baseUrl}}/b" })]
    };
    const report = collectionVarReport(workspace, collection, environment);
    expect(report.used.filter((u) => u.name === "baseUrl")).toHaveLength(1);
  });
});
