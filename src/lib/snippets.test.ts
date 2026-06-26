import { describe, expect, it } from "vitest";
import { PRE_RUN_SNIPPETS, POST_RUN_SNIPPETS } from "./snippets";
import { executeScript, type SandboxResponse } from "./script-runtime";

// A representative response that lets the assertion snippets execute end-to-end.
const response: SandboxResponse = {
  status: 200,
  statusText: "OK",
  ok: true,
  headers: { "content-type": "application/json", "x-request-id": "req-1", "cache-control": "no-store" },
  json: {
    id: 42,
    name: "Ada",
    email: "ada@example.com",
    active: true,
    role: "admin",
    token: "abc.def.ghi",
    createdAt: "2024-01-01T00:00:00Z",
    data: [{ id: 1, email: "one@x.io" }],
    address: { city: "Pune", zip: "411001" },
    user: { id: 42 }
  },
  text: '{"status":"success"} ada@example.com',
  durationMs: 12,
  sizeBytes: 320
};

describe("pre-run snippets execute without runtime errors", () => {
  for (const snippet of PRE_RUN_SNIPPETS) {
    it(snippet.label, () => {
      const result = executeScript({
        mode: "pre",
        script: snippet.code,
        baseVars: { apiKey: "key-123", stage: "dev", page: "2", token: "t" },
        data: { email: "row@example.com" },
        iteration: 1
      });
      expect(result.error).toBeUndefined();
    });
  }
});

describe("post-run snippets execute without script errors", () => {
  for (const snippet of POST_RUN_SNIPPETS) {
    it(snippet.label, () => {
      const result = executeScript({ mode: "test", script: snippet.code, baseVars: {}, response });
      // A failed *assertion* is acceptable (depends on data); a thrown script/syntax
      // error is not — that means the snippet itself is broken.
      expect(result.error).toBeUndefined();
      expect(result.results.find((r) => r.name === "Script error")).toBeUndefined();
    });
  }
});
