import { describe, it, expect } from "vitest";
import { parseCurl } from "./curl";

describe("parseCurl", () => {
  it("returns null for non-curl input", () => {
    expect(parseCurl("wget https://example.test")).toBeNull();
    expect(parseCurl("")).toBeNull();
  });

  it("parses a bare GET URL", () => {
    const req = parseCurl("curl https://api.example.test/users");
    expect(req?.method).toBe("GET");
    expect(req?.url).toBe("https://api.example.test/users");
  });

  it("parses method, headers and a JSON body, defaulting method to POST", () => {
    const req = parseCurl(
      `curl -H 'Content-Type: application/json' -d '{"name":"Jane"}' https://api.example.test/users`
    );
    expect(req?.method).toBe("POST"); // body present, no -X => POST
    expect(req?.bodyType).toBe("json");
    expect(req?.headers.find((h) => h.key === "Content-Type")?.value).toBe("application/json");
    // JSON body is pretty-printed
    expect(req?.body).toContain('"name": "Jane"');
  });

  it("extracts a bearer token into auth and removes the header", () => {
    const req = parseCurl(`curl -H 'Authorization: Bearer abc123' https://api.example.test/me`);
    expect(req?.auth.type).toBe("bearer");
    expect(req?.auth.token).toBe("abc123");
    expect(req?.headers.find((h) => h.key.toLowerCase() === "authorization")).toBeUndefined();
  });

  it("parses basic auth from -u", () => {
    const req = parseCurl(`curl -u alice:s3cret https://api.example.test/`);
    expect(req?.auth.type).toBe("basic");
    expect(req?.auth.username).toBe("alice");
    expect(req?.auth.password).toBe("s3cret");
  });

  it("splits the query string off the URL into rows", () => {
    const req = parseCurl("curl 'https://api.example.test/search?q=hello&page=2'");
    expect(req?.url).toBe("https://api.example.test/search");
    const q = Object.fromEntries((req?.query || []).map((r) => [r.key, r.value]));
    expect(q).toEqual({ q: "hello", page: "2" });
  });

  it("handles -F form fields", () => {
    const req = parseCurl("curl -F name=Jane -F role=admin https://api.example.test/users");
    expect(req?.bodyType).toBe("form");
    const form = Object.fromEntries((req?.formRows || []).map((r) => [r.key, r.value]));
    expect(form).toEqual({ name: "Jane", role: "admin" });
  });

  it("respects an explicit -X method", () => {
    const req = parseCurl("curl -X DELETE https://api.example.test/users/1");
    expect(req?.method).toBe("DELETE");
  });
});
