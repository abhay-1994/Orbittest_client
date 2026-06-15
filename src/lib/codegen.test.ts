import { describe, it, expect } from "vitest";
import { resolveVariables, toCurl, toFetch, toAxios, toPython } from "./codegen";
import type { ApiRequest, Environment } from "../vite-env";

const env: Environment = {
  id: "e1",
  name: "Dev",
  variables: [
    { id: "v1", key: "baseUrl", value: "https://api.example.test" },
    { id: "v2", key: "token", value: "secret123" }
  ]
};

const baseRequest = (over: Partial<ApiRequest> = {}): ApiRequest => ({
  id: "r1",
  name: "req",
  method: "GET",
  url: "{{baseUrl}}/users",
  headers: [],
  query: [],
  bodyType: "none",
  body: "",
  formRows: [],
  auth: { type: "none" },
  ...over
});

describe("resolveVariables", () => {
  it("substitutes {{name}} tokens from the environment", () => {
    expect(resolveVariables("{{baseUrl}}/users", env)).toBe("https://api.example.test/users");
  });

  it("replaces unknown variables with an empty string", () => {
    expect(resolveVariables("{{missing}}/x", env)).toBe("/x");
  });

  it("tolerates inner whitespace and a null environment", () => {
    expect(resolveVariables("{{ baseUrl }}", env)).toBe("https://api.example.test");
    expect(resolveVariables("{{baseUrl}}", null)).toBe("");
    expect(resolveVariables("", env)).toBe("");
  });
});

describe("toCurl", () => {
  it("resolves variables and emits a -X method with quoted URL", () => {
    const out = toCurl(baseRequest(), env);
    expect(out).toContain("curl -X GET");
    expect(out).toContain("'https://api.example.test/users'");
  });

  it("includes a bearer auth header", () => {
    const out = toCurl(baseRequest({ auth: { type: "bearer", token: "{{token}}" } }), env);
    expect(out).toContain("Authorization: Bearer secret123");
  });

  it("includes a JSON body and content-type for POST", () => {
    const out = toCurl(
      baseRequest({ method: "POST", bodyType: "json", body: '{"a":1}' }),
      env
    );
    expect(out).toContain("-d '{\"a\":1}'");
    expect(out).toContain("Content-Type: application/json");
  });
});

describe("toFetch / toAxios / toPython", () => {
  it("fetch output is valid-looking and carries the method", () => {
    const out = toFetch(baseRequest({ method: "POST", bodyType: "json", body: '{"a":1}' }), env);
    expect(out).toContain('await fetch("https://api.example.test/users"');
    expect(out).toContain('method: "POST"');
    expect(out).toContain("body: JSON.stringify({\"a\":1})");
  });

  it("axios output imports axios and lowercases the method", () => {
    const out = toAxios(baseRequest(), env);
    expect(out).toContain('import axios from "axios"');
    expect(out).toContain('method: "get"');
  });

  it("python output uses requests and a python literal payload", () => {
    const out = toPython(baseRequest({ method: "POST", bodyType: "json", body: '{"ok":true}' }), env);
    expect(out).toContain("import requests");
    expect(out).toContain("requests.post(");
    expect(out).toContain("True"); // JSON true -> Python True
  });

  it("appends enabled query params to the URL", () => {
    const out = toFetch(
      baseRequest({ query: [{ id: "q1", key: "page", value: "1", enabled: true }] }),
      env
    );
    expect(out).toContain("page=1");
  });

  it("omits disabled query params", () => {
    const out = toFetch(
      baseRequest({ query: [{ id: "q1", key: "page", value: "1", enabled: false }] }),
      env
    );
    expect(out).not.toContain("page=1");
  });
});
