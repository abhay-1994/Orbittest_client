export type Snippet = {
  label: string;
  category: string;
  description: string;
  code: string;
};

/**
 * Pre-Run snippets run before the request is sent, synchronously, inside a locked-down
 * sandbox (no network / no async). The `ot` API they may use:
 *   ot.get(key)              — read a variable (local → environment → collection → global)
 *   ot.env.get(key)          — read an environment variable
 *   ot.setVar(key, value)    — stage for THIS send only ({{key}})
 *   ot.setEnvVar(key, value) — persist to the active environment
 *   ot.setCollectionVar(...) — persist to the whole collection
 *   ot.setGlobalVar(...)     — persist everywhere
 *   All three persisted setters take an optional third arg `{ secret: true }` that stores
 *   the variable flagged secret (masked in the UI, redacted from exports and Git pushes).
 *   Use it whenever the value is a credential. Credential-looking values (JWTs, bearer
 *   tokens, API keys…) written to a NEW variable are auto-flagged even without it.
 *   ot.uuid(), ot.timestamp()
 *   ot.data                  — current data-driven row (CSV/JSON), {} otherwise
 *   ot.iteration             — 1-based iteration number, null outside a data run
 *   console.log(...)         — surfaces in the in-app Console
 */
export const PRE_RUN_SNIPPETS: Snippet[] = [
  // ---------- Variables ----------
  {
    label: "Get a variable (any scope)",
    category: "Variables",
    description: "Read a value, searching local → environment → collection → global.",
    code: `const token = ot.get("token");\nconsole.log("token =", token);`
  },
  {
    label: "Get an environment variable",
    category: "Variables",
    description: "Read a value from the active environment.",
    code: `const baseUrl = ot.env.get("baseUrl");\nconsole.log("baseUrl =", baseUrl);`
  },
  {
    label: "Set a local variable (this send)",
    category: "Variables",
    description: "Stage {{token}} for this request only — not persisted.",
    code: `ot.setVar("token", "my-secret-token");`
  },
  {
    label: "Set an environment variable",
    category: "Variables",
    description: "Persist a value to the active environment.",
    code: `ot.setEnvVar("sessionId", ot.uuid());`
  },
  {
    label: "Set a collection variable",
    category: "Variables",
    description: "Persist a value shared across the whole collection.",
    code: `ot.setCollectionVar("baseUrl", "https://api.example.com");`
  },
  {
    label: "Set a global variable",
    category: "Variables",
    description: "Persist a value available everywhere.",
    code: `ot.setGlobalVar("clientVersion", "1.0.0");`
  },
  {
    label: "Clear an environment variable",
    category: "Variables",
    description: "There is no delete — clear a value by setting it empty.",
    code: `ot.setEnvVar("token", "");`
  },
  {
    label: "Default value if missing",
    category: "Variables",
    description: "Fall back to a default when a variable is not set.",
    code: `const page = ot.get("page") || "1";\not.setVar("page", page);`
  },
  {
    label: "Write across every scope",
    category: "Variables",
    description: "Stage the same key at local / environment / collection / global scope.",
    code: `ot.setVar("local", "this send only");\not.setEnvVar("envVar", "active environment");\not.setCollectionVar("colVar", "whole collection");\not.setGlobalVar("globalVar", "everywhere");`
  },

  // ---------- Dynamic values ----------
  {
    label: "Generate a UUID v4",
    category: "Dynamic values",
    description: "Unique id per send, usable as {{requestId}}.",
    code: `ot.setVar("requestId", ot.uuid());`
  },
  {
    label: "Timestamp (epoch ms)",
    category: "Dynamic values",
    description: "Milliseconds since epoch into {{ts}}.",
    code: `ot.setVar("ts", ot.timestamp());`
  },
  {
    label: "Unix timestamp (seconds)",
    category: "Dynamic values",
    description: "Seconds since epoch into {{unix}}.",
    code: `ot.setVar("unix", String(Math.floor(Date.now() / 1000)));`
  },
  {
    label: "ISO 8601 date (now)",
    category: "Dynamic values",
    description: "Current UTC timestamp into {{now}}.",
    code: `ot.setVar("now", new Date().toISOString());`
  },
  {
    label: "Date N days from now",
    category: "Dynamic values",
    description: "Future date (YYYY-MM-DD) into {{dueDate}}.",
    code: `const d = new Date();\nd.setDate(d.getDate() + 7);\not.setVar("dueDate", d.toISOString().slice(0, 10));`
  },
  {
    label: "Random integer in range",
    category: "Dynamic values",
    description: "Inclusive random integer into {{rand}}.",
    code: `function randInt(min, max) {\n  return Math.floor(Math.random() * (max - min + 1)) + min;\n}\not.setVar("rand", String(randInt(1000, 9999)));`
  },
  {
    label: "Random email",
    category: "Dynamic values",
    description: "Throwaway unique email into {{email}}.",
    code: `ot.setVar("email", "user_" + Date.now() + "@example.test");`
  },
  {
    label: "Random hex string (nonce)",
    category: "Dynamic values",
    description: "16-char hex nonce into {{nonce}}.",
    code: `const nonce = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("");\not.setVar("nonce", nonce);`
  },

  // ---------- Auth ----------
  {
    label: "Bearer token from env",
    category: "Auth",
    description: "Build an Authorization value from {{apiKey}}.",
    code: `ot.setVar("authHeader", "Bearer " + ot.env.get("apiKey"));`
  },
  {
    label: "Basic auth (base64)",
    category: "Auth",
    description: "Encode user:pass into {{basicAuth}}.",
    code: `ot.setVar("basicAuth", "Basic " + btoa("user:password"));`
  },
  {
    label: "API key header value",
    category: "Auth",
    description: "Stage an API key for an X-Api-Key header.",
    code: `ot.setVar("apiKeyHeader", ot.env.get("apiKey") || "");`
  },

  // ---------- Data-driven ----------
  {
    label: "Use a column from the data file",
    category: "Data-driven",
    description: "Read the current CSV/JSON row exposed as ot.data.",
    code: `// ot.data holds the current row during a data-driven run\not.setVar("userEmail", ot.data.email);`
  },
  {
    label: "Use the iteration number",
    category: "Data-driven",
    description: "ot.iteration is 1-based (null outside a data run).",
    code: `ot.setVar("runLabel", "iteration-" + (ot.iteration || 1));`
  },

  // ---------- Logic ----------
  {
    label: "Branch on environment / stage",
    category: "Logic",
    description: "Pick a host based on another variable.",
    code: `const stage = ot.env.get("stage") || "dev";\not.setVar("host", stage === "prod" ? "api.example.com" : "staging.example.com");`
  }
];

/**
 * Post-Run snippets run after the response arrives, synchronously, in the same sandbox.
 * In addition to the variable API above, they may use:
 *   ot.test(name, fn)   — register an assertion (pass/fail shown in the Tests tab)
 *   ot.expect(value)    — matchers: toBe, toEqual, toContain, toBeLessThan,
 *                         toBeGreaterThan, toBeDefined, toBeTruthy, toMatch
 *   ot.response         — { status, statusText, ok, headers (lowercased keys),
 *                           json (parsed body), text (raw string), durationMs, sizeBytes }
 */
export const POST_RUN_SNIPPETS: Snippet[] = [
  // ---------- Status code ----------
  {
    label: "Status is 200",
    category: "Status code",
    description: "Assert an exact 200 OK response.",
    code: `ot.test("status is 200", () => {\n  ot.expect(ot.response.status).toBe(200);\n});`
  },
  {
    label: "Status is 2xx (success)",
    category: "Status code",
    description: "Accept any success status (200–299).",
    code: `ot.test("status is 2xx", () => {\n  ot.expect(ot.response.ok).toBeTruthy();\n});`
  },
  {
    label: "Status is one of",
    category: "Status code",
    description: "Allow several acceptable status codes (e.g. a POST returning 200/201).",
    code: `ot.test("status is 200 or 201", () => {\n  ot.expect([200, 201]).toContain(ot.response.status);\n});`
  },
  {
    label: "Status text contains string",
    category: "Status code",
    description: "Check the status line message.",
    code: `ot.test("status text says OK", () => {\n  ot.expect(ot.response.statusText).toContain("OK");\n});`
  },

  // ---------- Response body ----------
  {
    label: "Body contains a string",
    category: "Response body",
    description: "Substring check against the raw response text.",
    code: `ot.test("body contains 'success'", () => {\n  ot.expect(ot.response.text).toContain("success");\n});`
  },
  {
    label: "Body equals an exact string",
    category: "Response body",
    description: "Whole-body equality against the raw text.",
    code: `ot.test("body equals expected", () => {\n  ot.expect(ot.response.text).toBe("OK");\n});`
  },
  {
    label: "Response is valid JSON",
    category: "Response body",
    description: "Guard that the body parsed into an object.",
    code: `ot.test("response is valid JSON", () => {\n  ot.expect(ot.response.json).toBeDefined();\n  ot.expect(typeof ot.response.json).toBe("object");\n});`
  },
  {
    label: "JSON value check (field equals)",
    category: "Response body",
    description: "Assert a specific top-level field value.",
    code: `ot.test("role is admin", () => {\n  ot.expect(ot.response.json.role).toBe("admin");\n});`
  },
  {
    label: "Nested field equals (deep path)",
    category: "Response body",
    description: "Reach into a nested object and assert a value.",
    code: `ot.test("nested user id matches", () => {\n  const body = ot.response.json;\n  ot.expect(body.data.user.id).toBe(42);\n});`
  },
  {
    label: "Field is present",
    category: "Response body",
    description: "Assert a field exists (not null/undefined).",
    code: `ot.test("has an id", () => {\n  ot.expect(ot.response.json.id).toBeDefined();\n});`
  },
  {
    label: "Object equals (deep)",
    category: "Response body",
    description: "Deep-equality check against an expected object.",
    code: `ot.test("address matches", () => {\n  ot.expect(ot.response.json.address).toEqual({ city: "Pune", zip: "411001" });\n});`
  },
  {
    label: "Array is non-empty",
    category: "Response body",
    description: "Validate a list field has items.",
    code: `ot.test("returns at least one item", () => {\n  const items = ot.response.json.data || ot.response.json;\n  ot.expect(Array.isArray(items)).toBeTruthy();\n  ot.expect(items.length).toBeGreaterThan(0);\n});`
  },
  {
    label: "Array has exact length",
    category: "Response body",
    description: "Assert a list has a precise number of items.",
    code: `ot.test("returns 3 items", () => {\n  const items = ot.response.json.data || ot.response.json;\n  ot.expect(items.length).toBe(3);\n});`
  },
  {
    label: "Every item has required fields",
    category: "Response body",
    description: "Loop a list and assert each element's shape.",
    code: `ot.test("each user has id and email", () => {\n  const items = ot.response.json.data || ot.response.json;\n  ot.expect(Array.isArray(items)).toBeTruthy();\n  items.forEach((item) => {\n    ot.expect(item.id).toBeDefined();\n    ot.expect(item.email).toBeDefined();\n  });\n});`
  },
  {
    label: "Body matches a regex",
    category: "Response body",
    description: "Pattern-match the raw text (here: contains an email).",
    code: `ot.test("body contains an email", () => {\n  ot.expect(ot.response.text).toMatch(/[^@\\s]+@[^@\\s]+\\.[^@\\s]+/);\n});`
  },

  // ---------- Headers ----------
  {
    label: "Content-Type is JSON",
    category: "Headers",
    description: "Verify the response Content-Type header.",
    code: `ot.test("content-type is JSON", () => {\n  ot.expect(ot.response.headers["content-type"] || "").toContain("application/json");\n});`
  },
  {
    label: "Header is present",
    category: "Headers",
    description: "Assert a header exists (header names are lowercased).",
    code: `ot.test("has request id header", () => {\n  ot.expect(ot.response.headers["x-request-id"]).toBeDefined();\n});`
  },
  {
    label: "Header equals a value",
    category: "Headers",
    description: "Assert an exact header value.",
    code: `ot.test("cache-control is no-store", () => {\n  ot.expect(ot.response.headers["cache-control"]).toBe("no-store");\n});`
  },

  // ---------- Performance ----------
  {
    label: "Response time under 200ms",
    category: "Performance",
    description: "Tight latency budget assertion.",
    code: `ot.test("responds within 200ms", () => {\n  ot.expect(ot.response.durationMs).toBeLessThan(200);\n});`
  },
  {
    label: "Response time under 500ms",
    category: "Performance",
    description: "Relaxed latency budget assertion.",
    code: `ot.test("responds within 500ms", () => {\n  ot.expect(ot.response.durationMs).toBeLessThan(500);\n});`
  },
  {
    label: "Payload size under 50 KB",
    category: "Performance",
    description: "Guard against unexpectedly large responses.",
    code: `ot.test("payload under 50 KB", () => {\n  ot.expect(ot.response.sizeBytes).toBeLessThan(50 * 1024);\n});`
  },

  // ---------- Schema & types ----------
  {
    label: "Field types (schema check)",
    category: "Schema & types",
    description: "Assert each field has the expected JS type.",
    code: `ot.test("user shape is valid", () => {\n  const u = ot.response.json;\n  ot.expect(typeof u.id).toBe("number");\n  ot.expect(typeof u.name).toBe("string");\n  ot.expect(typeof u.email).toBe("string");\n});`
  },
  {
    label: "Required fields present",
    category: "Schema & types",
    description: "Loop a list of required keys and assert each exists.",
    code: `ot.test("required fields present", () => {\n  const body = ot.response.json;\n  ["id", "name", "email", "createdAt"].forEach((key) => {\n    ot.expect(body[key]).toBeDefined();\n  });\n});`
  },
  {
    label: "Lightweight schema validation",
    category: "Schema & types",
    description: "Validate a field → type map in one pass.",
    code: `ot.test("matches schema", () => {\n  const body = ot.response.json;\n  const schema = { id: "number", name: "string", active: "boolean" };\n  Object.keys(schema).forEach((key) => {\n    ot.expect(typeof body[key]).toBe(schema[key]);\n  });\n});`
  },

  // ---------- Chaining ----------
  {
    label: "Save token to environment",
    category: "Chaining",
    description: "Capture an auth token and persist it as a secret variable for later requests.",
    code: `ot.test("auth token returned", () => {\n  const token = ot.response.json.token;\n  ot.expect(token).toBeDefined();\n  // { secret: true } stores it masked + redacted from exports and Git pushes\n  ot.setEnvVar("token", token, { secret: true });\n});`
  },
  {
    label: "Capture an id for the next request",
    category: "Chaining",
    description: "Persist a returned id, usable as {{userId}} downstream.",
    code: `ot.test("captured user id", () => {\n  const id = ot.response.json.id;\n  ot.expect(id).toBeDefined();\n  ot.setEnvVar("userId", id);\n});`
  },
  {
    label: "Capture a header into a variable",
    category: "Chaining",
    description: "Persist a response header value (no assertion).",
    code: `const reqId = ot.response.headers["x-request-id"];\nif (reqId) ot.setEnvVar("lastRequestId", reqId);`
  },
  {
    label: "Save value to a chosen scope",
    category: "Chaining",
    description: "Persist a response value to environment, collection, or global scope.",
    code: `const id = ot.response.json.id;\not.setEnvVar("lastUserId", id);          // active environment only\n// ot.setCollectionVar("lastUserId", id);  // whole collection\n// ot.setGlobalVar("lastUserId", id);      // everywhere\n// add { secret: true } as a third arg when the value is a credential`
  }
];

export const SNIPPETS = {
  prerequest: PRE_RUN_SNIPPETS,
  tests: POST_RUN_SNIPPETS
} as const;
