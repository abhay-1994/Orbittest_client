import { describe, it, expect } from "vitest";
import { analyzePreflight } from "./preflight";
import type { ApiRequest, Environment } from "../vite-env";
import type { VarInfo } from "./variable-scan";

const env: Environment = {
  id: "e1",
  name: "Dev",
  variables: [
    { id: "v1", key: "baseUrl", value: "https://api.example.test" },
    { id: "v2", key: "apiKey", value: "sk_live_abc123def456" },
    { id: "v3", key: "userId", value: "42" }
  ]
};

// VarInfo mirrors the same values as `env`, but additionally carries which ones are secret —
// exactly what collectVariables() would hand the request editor / preflight in the real app.
const variables: VarInfo[] = [
  { name: "baseUrl", value: "https://api.example.test", scope: "environment" },
  { name: "apiKey", value: "sk_live_abc123def456", scope: "environment", secret: true },
  { name: "userId", value: "42", scope: "environment" }
];

const baseRequest = (over: Partial<ApiRequest> = {}): ApiRequest => ({
  id: "r1",
  name: "req",
  method: "GET",
  url: "{{baseUrl}}/users/{{userId}}",
  headers: [],
  query: [],
  bodyType: "none",
  body: "",
  formRows: [],
  auth: { type: "none" },
  ...over
});

describe("analyzePreflight", () => {
  it("resolves the request the same way resolveRequest does, with no findings on a clean request", () => {
    const result = analyzePreflight(baseRequest(), env, variables);
    expect(result.resolved.url).toBe("https://api.example.test/users/42");
    expect(result.findings).toEqual([]);
    expect(result.secretHeaderKeys.size).toBe(0);
    expect(result.bodyHasSecret).toBe(false);
  });

  it("flags variables that resolve to nothing as a warning, without listing secret vars as unresolved", () => {
    const result = analyzePreflight(baseRequest({ url: "{{baseUrl}}/x?missing={{nope}}" }), env, variables);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ severity: "warn" });
    expect(result.findings[0].message).toContain("{{nope}}");
  });

  it("flags a secret variable used directly in the URL as dangerous", () => {
    const result = analyzePreflight(baseRequest({ url: "{{baseUrl}}/users?key={{apiKey}}" }), env, variables);
    const danger = result.findings.filter((f) => f.severity === "danger");
    expect(danger).toHaveLength(1);
    expect(danger[0].message).toContain("{{apiKey}}");
    expect(danger[0].message).toMatch(/query string/i);
  });

  it("flags a secret variable used in a query param row as dangerous", () => {
    const result = analyzePreflight(
      baseRequest({ query: [{ id: "q1", key: "token", value: "{{apiKey}}" }] }),
      env,
      variables
    );
    expect(result.findings.some((f) => f.severity === "danger" && f.message.includes("{{apiKey}}"))).toBe(
      true
    );
  });

  it("flags a literal secret-shaped value pasted directly into the URL", () => {
    const result = analyzePreflight(
      baseRequest({ url: "https://api.example.test/x?token=AKIAABCDEFGHIJKLMNOP" }),
      env,
      variables
    );
    expect(result.findings.some((f) => f.severity === "danger" && f.message.includes("AWS"))).toBe(true);
  });

  it("does not flag a secret variable used safely in a header", () => {
    const result = analyzePreflight(
      baseRequest({ headers: [{ id: "h1", key: "X-Api-Key", value: "{{apiKey}}" }] }),
      env,
      variables
    );
    expect(result.findings.some((f) => f.severity === "danger")).toBe(false);
    expect(result.secretHeaderKeys.has("X-Api-Key")).toBe(true);
  });

  it("marks Authorization as secret for bearer auth even without a secret variable", () => {
    const result = analyzePreflight(
      baseRequest({ auth: { type: "bearer", token: "raw-token-not-a-variable" } }),
      env,
      variables
    );
    expect(result.secretHeaderKeys.has("Authorization")).toBe(true);
    expect(result.resolved.headers).toContainEqual(["Authorization", "Bearer raw-token-not-a-variable"]);
  });

  it("marks Authorization as secret for basic auth", () => {
    const result = analyzePreflight(
      baseRequest({ auth: { type: "basic", username: "u", password: "p" } }),
      env,
      variables
    );
    expect(result.secretHeaderKeys.has("Authorization")).toBe(true);
  });

  it("marks the api-key header as secret when sent as a header, but not when sent as a query param", () => {
    const asHeader = analyzePreflight(
      baseRequest({ auth: { type: "apikey", key: "X-Key", value: "{{apiKey}}", addTo: "header" } }),
      env,
      variables
    );
    expect(asHeader.secretHeaderKeys.has("X-Key")).toBe(true);

    const asQuery = analyzePreflight(
      baseRequest({ auth: { type: "apikey", key: "key", value: "{{apiKey}}", addTo: "query" } }),
      env,
      variables
    );
    expect(asQuery.secretHeaderKeys.size).toBe(0);
    // Sending the api key via query is exactly the case the URL-secret finding should catch.
    expect(asQuery.findings.some((f) => f.severity === "danger" && f.message.includes("{{apiKey}}"))).toBe(
      true
    );
  });

  it("flags a JSON body that references a secret variable", () => {
    const result = analyzePreflight(
      baseRequest({ bodyType: "json", body: '{"key": "{{apiKey}}"}' }),
      env,
      variables
    );
    expect(result.bodyHasSecret).toBe(true);
  });

  it("does not flag a JSON body with no secret reference", () => {
    const result = analyzePreflight(
      baseRequest({ bodyType: "json", body: '{"userId": "{{userId}}"}' }),
      env,
      variables
    );
    expect(result.bodyHasSecret).toBe(false);
  });

  it("flags a form-encoded body row that references a secret variable", () => {
    const result = analyzePreflight(
      baseRequest({ bodyType: "form", formRows: [{ id: "f1", key: "apiKey", value: "{{apiKey}}" }] }),
      env,
      variables
    );
    expect(result.bodyHasSecret).toBe(true);
  });

  it("flags a GraphQL variables block that references a secret variable", () => {
    const result = analyzePreflight(
      baseRequest({
        bodyType: "graphql",
        graphql: { query: "query { me }", variables: '{"key": "{{apiKey}}"}' }
      }),
      env,
      variables
    );
    expect(result.bodyHasSecret).toBe(true);
  });

  it("can report multiple findings at once", () => {
    const result = analyzePreflight(
      baseRequest({ url: "{{baseUrl}}/x?a={{apiKey}}&b={{missingVar}}" }),
      env,
      variables
    );
    expect(result.findings.length).toBeGreaterThanOrEqual(2);
    expect(result.findings.some((f) => f.severity === "warn")).toBe(true);
    expect(result.findings.some((f) => f.severity === "danger")).toBe(true);
  });
});
