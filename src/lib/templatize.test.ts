import { describe, expect, it } from "vitest";
import { templatizeCapture } from "./templatize";

describe("templatizeCapture", () => {
  it("extracts the base URL into {{baseUrl}}", () => {
    const r = templatizeCapture({ url: "https://api.example.com/users" });
    expect(r.url).toBe("{{baseUrl}}/users");
    expect(r.variables).toContainEqual({ key: "baseUrl", value: "https://api.example.com", secret: false });
  });

  it("templatizes numeric and UUID path ids", () => {
    const r = templatizeCapture({
      url: "https://api.example.com/users/42/orders/550e8400-e29b-41d4-a716-446655440000"
    });
    expect(r.url).toBe("{{baseUrl}}/users/{{id}}/orders/{{id2}}");
    expect(r.variables).toContainEqual({ key: "id", value: "42", secret: false });
    expect(r.variables).toContainEqual({
      key: "id2",
      value: "550e8400-e29b-41d4-a716-446655440000",
      secret: false
    });
  });

  it("treats 24-char hex (ObjectId) segments as ids but leaves short words alone", () => {
    const r = templatizeCapture({ url: "https://h/api/me/507f1f77bcf86cd799439011" });
    expect(r.url).toBe("{{baseUrl}}/api/me/{{id}}");
    expect(r.variables.some((v) => v.key === "id")).toBe(true);
  });

  it("preserves the query string", () => {
    const r = templatizeCapture({ url: "https://h/search?q=hi&page=2" });
    expect(r.url).toBe("{{baseUrl}}/search?q=hi&page=2");
  });

  it("templatizes a Bearer token and marks it secret", () => {
    const r = templatizeCapture({ url: "https://h/x", headers: { Authorization: "Bearer abc.def.ghi" } });
    expect(r.headers.Authorization).toBe("Bearer {{token}}");
    expect(r.variables).toContainEqual({ key: "token", value: "abc.def.ghi", secret: true });
  });

  it("templatizes Basic auth and API-key headers", () => {
    const r = templatizeCapture({
      url: "https://h/x",
      headers: { Authorization: "Basic dXNlcjpwYXNz", "X-API-Key": "key-123" }
    });
    expect(r.headers.Authorization).toBe("Basic {{basicAuth}}");
    expect(r.headers["X-API-Key"]).toBe("{{apiKey}}");
    expect(r.variables.find((v) => v.key === "basicAuth")?.secret).toBe(true);
    expect(r.variables.find((v) => v.key === "apiKey")?.secret).toBe(true);
  });

  it("leaves ordinary headers and body untouched", () => {
    const r = templatizeCapture({
      url: "https://h/x",
      headers: { "Content-Type": "application/json", Accept: "*/*" },
      body: '{"a":1}'
    });
    expect(r.headers["Content-Type"]).toBe("application/json");
    expect(r.headers.Accept).toBe("*/*");
    expect(r.body).toBe('{"a":1}');
  });

  it("does not throw on a malformed URL (leaves it as-is, no baseUrl)", () => {
    const r = templatizeCapture({ url: "not a url" });
    expect(r.url).toBe("not a url");
    expect(r.variables.some((v) => v.key === "baseUrl")).toBe(false);
  });
});
