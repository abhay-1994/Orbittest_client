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

  it("resolves built-in dynamic variables", () => {
    expect(resolveVariables("{{$randomUUID}}", null)).toMatch(/^[0-9a-f-]{36}$/i);
    expect(resolveVariables("{{$timestamp}}", null)).toMatch(/^\d+$/);
    expect(resolveVariables("{{$randomEmail}}", null)).toMatch(/@example\.com$/);
  });

  it("lets a user variable override a dynamic name", () => {
    const over: Environment = { id: "e", name: "x", variables: [{ id: "t", key: "$timestamp", value: "pinned" }] };
    expect(resolveVariables("{{$timestamp}}", over)).toBe("pinned");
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

describe("multipart/form-data codegen", () => {
  const mpRequest = () =>
    baseRequest({
      method: "POST",
      bodyType: "multipart",
      formData: [
        { id: "f1", key: "name", kind: "text", value: "{{token}}" },
        { id: "f2", key: "avatar", kind: "file", filePath: "/tmp/pic.png", fileName: "pic.png" }
      ]
    });

  it("curl emits -F fields with @ for files and resolves variables", () => {
    const out = toCurl(mpRequest(), env);
    expect(out).toContain("-F 'name=secret123'");
    expect(out).toContain("-F 'avatar=@/tmp/pic.png'");
    expect(out).not.toContain("-d ");
  });

  it("fetch builds a FormData body", () => {
    const out = toFetch(mpRequest(), env);
    expect(out).toContain("const form = new FormData();");
    expect(out).toContain('form.append("name", "secret123");');
    expect(out).toContain("body: form");
  });

  it("python splits text into data and files into open() handles", () => {
    const out = toPython(mpRequest(), env);
    expect(out).toContain("files=files");
    expect(out).toContain('open("/tmp/pic.png", "rb")');
    expect(out).toContain("data=data");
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
