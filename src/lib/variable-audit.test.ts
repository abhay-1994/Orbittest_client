import { describe, expect, it } from "vitest";
import { auditUnflaggedSecrets, formatSecretAudit } from "./variable-audit";
import type { KeyValueRow } from "../vite-env";

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c";

const row = (key: string, value: string, over: Partial<KeyValueRow> = {}): KeyValueRow => ({
  id: `id-${key}`,
  key,
  value,
  ...over
});

function ws() {
  return {
    globals: [row("apiKey", "abc123def456ghi789"), row("apiVersion", "v1")],
    environments: [
      {
        id: "env-1",
        name: "Dev",
        variables: [row("token", JWT), row("baseUrl", "https://api.example.test")]
      },
      { id: "env-2", name: "Prod", variables: [row("password", "hunter2-hunter2-hunter2", { secret: true })] }
    ],
    collections: [
      { id: "col-1", name: "CRM", requests: [], variables: [row("auth", `Bearer ${JWT}`)] },
      { id: "col-2", name: "Public", requests: [], variables: [row("resource", "users")] }
    ]
  };
}

describe("auditUnflaggedSecrets", () => {
  it("finds unflagged secret-looking values across globals, environments, and collections", () => {
    const hits = auditUnflaggedSecrets(ws());
    const keys = hits.map((h) => `${h.scope}:${h.key}`).sort();
    expect(keys).toEqual(['Collection "CRM":auth', 'Environment "Dev":token', "Globals:apiKey"]);
  });

  it("skips rows already flagged secret — redaction handles those", () => {
    const hits = auditUnflaggedSecrets(ws());
    expect(hits.some((h) => h.key === "password")).toBe(false);
  });

  it("reports labels and names only, never values", () => {
    const hits = auditUnflaggedSecrets(ws());
    const tokenHit = hits.find((h) => h.key === "token");
    expect(tokenHit?.labels).toContain("JWT");
    expect(JSON.stringify(hits)).not.toContain(JWT);
  });

  it("does not skip disabled rows — their values still land in an export file", () => {
    const workspace = ws();
    workspace.environments[0].variables[0].enabled = false;
    expect(auditUnflaggedSecrets(workspace).some((h) => h.key === "token")).toBe(true);
  });

  it("narrows to one collection when a collectionId is given", () => {
    const hits = auditUnflaggedSecrets(ws(), { collectionId: "col-2" });
    expect(hits).toEqual([]);
    const crm = auditUnflaggedSecrets(ws(), { collectionId: "col-1" });
    expect(crm.map((h) => h.key)).toEqual(["auth"]);
  });

  it("includes globals + environments for a collection push with shared scopes", () => {
    const hits = auditUnflaggedSecrets(ws(), { collectionId: "col-2", includeShared: true });
    expect(hits.map((h) => h.key).sort()).toEqual(["apiKey", "token"]);
  });
});

describe("formatSecretAudit", () => {
  it("returns an empty string when there is nothing to warn about", () => {
    expect(formatSecretAudit("this export", [])).toBe("");
  });

  it("lists names + scopes + labels and asks to continue", () => {
    const text = formatSecretAudit("this push", auditUnflaggedSecrets(ws()));
    expect(text).toContain("this push");
    expect(text).toContain('token  (Environment "Dev") — JWT');
    expect(text).toContain("Continue anyway?");
    expect(text).not.toContain(JWT);
  });

  it("caps the listing and counts the rest", () => {
    const hits = Array.from({ length: 11 }, (_, i) => ({ scope: "Globals", key: `k${i}`, labels: ["JWT"] }));
    const text = formatSecretAudit("this export", hits);
    expect(text).toContain("…and 3 more");
  });
});
