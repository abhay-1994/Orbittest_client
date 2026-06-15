export type Snippet = {
  label: string;
  description: string;
  code: string;
};

/**
 * Pre-Run snippets run before the request is sent. The `ot` API exposes:
 *   ot.setVar(key, value)  — stage a variable used in this send ({{key}})
 *   ot.env.get(key)        — read an environment variable
 *   ot.uuid(), ot.timestamp()
 */
export const PRE_RUN_SNIPPETS: Snippet[] = [
  {
    label: "Set a variable",
    description: "Stage a value for {{token}} in this request.",
    code: `ot.setVar("token", "my-secret-token");`
  },
  {
    label: "Generate request id (UUID)",
    description: "Unique id per send, usable as {{requestId}}.",
    code: `ot.setVar("requestId", ot.uuid());`
  },
  {
    label: "Current timestamp (ms)",
    description: "Epoch milliseconds into {{ts}}.",
    code: `ot.setVar("ts", ot.timestamp());`
  },
  {
    label: "ISO date (now)",
    description: "ISO-8601 timestamp into {{now}}.",
    code: `ot.setVar("now", new Date().toISOString());`
  },
  {
    label: "Random integer",
    description: "Random 0–9999 into {{rand}}.",
    code: `ot.setVar("rand", String(Math.floor(Math.random() * 10000)));`
  },
  {
    label: "Random email",
    description: "Throwaway unique email into {{email}}.",
    code: `ot.setVar("email", "user_" + Date.now() + "@example.test");`
  },
  {
    label: "Bearer token from env",
    description: "Build an Authorization value from {{apiKey}}.",
    code: `ot.setVar("authHeader", "Bearer " + ot.env.get("apiKey"));`
  },
  {
    label: "Basic auth (base64)",
    description: "Encode user:pass into {{basicAuth}}.",
    code: `ot.setVar("basicAuth", "Basic " + btoa("user:password"));`
  },
  {
    label: "Date N days from now",
    description: "Future date (YYYY-MM-DD) into {{dueDate}}.",
    code: `const d = new Date();\nd.setDate(d.getDate() + 7);\not.setVar("dueDate", d.toISOString().slice(0, 10));`
  },
  {
    label: "Conditional by environment",
    description: "Pick a value based on another variable.",
    code: `const env = ot.env.get("stage") || "dev";\not.setVar("host", env === "prod" ? "api.example.com" : "staging.example.com");`
  },
  {
    label: "Write to a specific scope",
    description: "Stage a variable at local / environment / collection / global scope.",
    code: `ot.setVar("local", "this send only");\not.setEnvVar("envVar", "active environment");\not.setCollectionVar("colVar", "whole collection");\not.setGlobalVar("globalVar", "everywhere");`
  }
];

/**
 * Post-Run snippets run after the response arrives. The `ot` API exposes:
 *   ot.test(name, fn)      — register an assertion block (pass/fail shown in Tests)
 *   ot.expect(value)       — matchers: toBe, toEqual, toContain, toBeLessThan,
 *                            toBeGreaterThan, toBeDefined, toBeTruthy, toMatch
 *   ot.response            — { status, statusText, ok, headers, json, text, durationMs, sizeBytes }
 *   ot.env.get(key), ot.setVar(key, value)  — read / persist environment variables
 */
export const POST_RUN_SNIPPETS: Snippet[] = [
  {
    label: "Status is 200",
    description: "Assert a successful 200 response.",
    code: `ot.test("status is 200", () => {\n  ot.expect(ot.response.status).toBe(200);\n});`
  },
  {
    label: "Status is 2xx",
    description: "Accept any success status (200–299).",
    code: `ot.test("status is 2xx", () => {\n  ot.expect(ot.response.ok).toBeTruthy();\n});`
  },
  {
    label: "Status is one of",
    description: "Allow several acceptable status codes.",
    code: `ot.test("status is 200 or 201", () => {\n  ot.expect([200, 201]).toContain(ot.response.status);\n});`
  },
  {
    label: "Response time under 500ms",
    description: "Performance budget assertion.",
    code: `ot.test("responds within 500ms", () => {\n  ot.expect(ot.response.durationMs).toBeLessThan(500);\n});`
  },
  {
    label: "Content-Type is JSON",
    description: "Verify the response header.",
    code: `ot.test("content-type is JSON", () => {\n  ot.expect(ot.response.headers["content-type"] || "").toContain("application/json");\n});`
  },
  {
    label: "Body is a JSON object",
    description: "Guard that the body parsed as an object.",
    code: `ot.test("body is an object", () => {\n  ot.expect(typeof ot.response.json).toBe("object");\n  ot.expect(ot.response.json).toBeDefined();\n});`
  },
  {
    label: "Field exists and equals",
    description: "Check a specific field value.",
    code: `ot.test("role is admin", () => {\n  const body = ot.response.json;\n  ot.expect(body.role).toBe("admin");\n});`
  },
  {
    label: "Array is non-empty",
    description: "Validate a list field has items.",
    code: `ot.test("returns at least one item", () => {\n  const items = ot.response.json.data || ot.response.json;\n  ot.expect(Array.isArray(items)).toBeTruthy();\n  ot.expect(items.length).toBeGreaterThan(0);\n});`
  },
  {
    label: "Field types (schema check)",
    description: "Assert each field has the expected JS type.",
    code: `ot.test("user shape is valid", () => {\n  const u = ot.response.json;\n  ot.expect(typeof u.id).toBe("number");\n  ot.expect(typeof u.name).toBe("string");\n  ot.expect(typeof u.email).toBe("string");\n});`
  },
  {
    label: "Save token to environment",
    description: "Capture a token and persist it to the active environment for later requests.",
    code: `ot.test("auth token returned", () => {\n  const token = ot.response.json.token;\n  ot.expect(token).toBeDefined();\n  ot.setEnvVar("token", token);\n});`
  },
  {
    label: "Save value to a chosen scope",
    description: "Persist a response value to environment, collection, or global scope.",
    code: `const id = ot.response.json.id;\not.setEnvVar("lastUserId", id);     // active environment only\n// ot.setCollectionVar("lastUserId", id);  // whole collection\n// ot.setGlobalVar("lastUserId", id);      // everywhere`
  }
];

export const SNIPPETS = {
  prerequest: PRE_RUN_SNIPPETS,
  tests: POST_RUN_SNIPPETS
} as const;
