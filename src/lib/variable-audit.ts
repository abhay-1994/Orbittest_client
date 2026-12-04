// Pre-export / pre-push safety net: find variables whose value LOOKS like a credential but
// that aren't flagged secret. Flagged secrets are redacted on export/push; unflagged ones
// would leave the machine in clear text — so we surface them for a deliberate decision.
// Reports variable NAMES and pattern labels only, never the values themselves.

import type { KeyValueRow, Workspace } from "../vite-env";
import { scanSecretLabels } from "./secret-scan";

export type SecretAuditHit = {
  /** Human-readable location, e.g. `Globals`, `Environment "Dev"`, `Collection "CRM"`. */
  scope: string;
  /** The variable's name (its value is never included). */
  key: string;
  /** Which Secret Guard patterns matched, e.g. ["JWT"]. */
  labels: string[];
};

export type SecretAuditScope = {
  /** Restrict the audit to one collection's variables (single-collection export/push). */
  collectionId?: string;
  /** With `collectionId`: also audit globals + environments (they ship alongside a shared push). */
  includeShared?: boolean;
};

/**
 * Rows are scanned as `key=value` so name-based rules (password / apiKey / secret + long
 * opaque value) fire on the variable's own name, not just on self-identifying values like
 * JWTs. Disabled rows are NOT skipped — an unchecked row's value is still written into an
 * export file. Rows already flagged secret are skipped: redaction handles them.
 */
function scanRows(rows: KeyValueRow[] | undefined, scope: string, out: SecretAuditHit[]): void {
  for (const row of rows || []) {
    if (!row.key || !row.value || row.secret) continue;
    const labels = scanSecretLabels(`${row.key}=${row.value}`);
    if (labels.length) out.push({ scope, key: row.key, labels });
  }
}

/** All unflagged secret-looking variables in the scopes an export/push would include. */
export function auditUnflaggedSecrets(
  workspace: Pick<Workspace, "globals" | "environments" | "collections">,
  scope?: SecretAuditScope
): SecretAuditHit[] {
  const hits: SecretAuditHit[] = [];
  const wholeWorkspace = !scope?.collectionId;
  if (wholeWorkspace || scope?.includeShared) {
    scanRows(workspace.globals, "Globals", hits);
    for (const env of workspace.environments || [])
      scanRows(env.variables, `Environment "${env.name}"`, hits);
  }
  for (const col of workspace.collections || []) {
    if (!wholeWorkspace && col.id !== scope?.collectionId) continue;
    scanRows(col.variables, `Collection "${col.name}"`, hits);
  }
  return hits;
}

const MAX_LISTED = 8;

/**
 * Confirm-dialog body for the audit result. `action` is the thing about to happen, e.g.
 * "this export" or "this push". Returns "" when there is nothing to warn about.
 */
export function formatSecretAudit(action: string, hits: SecretAuditHit[]): string {
  if (!hits.length) return "";
  const listed = hits.slice(0, MAX_LISTED).map((h) => `  • ${h.key}  (${h.scope}) — ${h.labels.join(", ")}`);
  const more = hits.length > MAX_LISTED ? `\n  …and ${hits.length - MAX_LISTED} more` : "";
  const plural =
    hits.length === 1 ? "variable looks like a secret but isn't" : "variables look like secrets but aren't";
  return (
    `${hits.length} ${plural} marked secret, so the value${hits.length === 1 ? "" : "s"} will be included in ${action}:\n\n` +
    `${listed.join("\n")}${more}\n\n` +
    `Mark them secret (key icon in the Variables manager) to have them redacted automatically.\n\n` +
    `Continue anyway?`
  );
}
