import type { Environment, KeyValueRow, Workspace } from "../vite-env";
import { scanSecretLabels } from "./secret-scan";

/**
 * Merge the variable scopes into a single pseudo-environment for resolution.
 *
 * Lowest precedence is listed first so that when the resolver builds a key→value
 * map (last write wins), higher-precedence scopes override lower ones:
 *
 *   global  <  collection  <  environment   (local is layered on at send time)
 */
export function effectiveEnvironment(
  workspace: Workspace | null,
  collectionId: string | undefined,
  environment: Environment | null
): Environment {
  const collection = workspace?.collections.find((item) => item.id === collectionId) || null;
  const variables: KeyValueRow[] = [
    ...(workspace?.globals || []),
    ...(collection?.variables || []),
    ...(environment?.variables || [])
    // Disabled rows (unchecked in the editor) and blank keys never resolve.
  ].filter((row) => row.enabled !== false && row.key);
  return {
    id: environment?.id || "env-effective",
    name: environment?.name || "No Environment",
    variables
  };
}

/**
 * Upsert a flat key→value map into a KeyValueRow list without mutating the input.
 *
 * Secret handling (writes come from scripts, so the user never sees a "mark secret" toggle):
 * - `secretKeys` — keys the script explicitly marked via `{ secret: true }`. These are always
 *   flagged, upgrading an existing row's flag too. The flag is never *cleared* here, so a
 *   user's manual secret mark survives any script write.
 * - New rows are additionally auto-flagged when their value looks like a credential
 *   (JWT, bearer token, AWS key, …). The variable *name* is included in the scanned text so
 *   password/apiKey-style names with long opaque values are caught as well. Existing rows are
 *   never auto-upgraded — the user already made an explicit choice for them; the export/push
 *   audit is the safety net there.
 */
export function upsertVariables(
  rows: KeyValueRow[] | undefined,
  updates: Record<string, string>,
  secretKeys?: ReadonlySet<string>
): KeyValueRow[] {
  const next = (rows || []).map((row) => ({ ...row }));
  for (const [key, value] of Object.entries(updates)) {
    const explicit = secretKeys?.has(key) === true;
    const existing = next.find((row) => row.key === key);
    if (existing) {
      existing.value = value;
      if (explicit) existing.secret = true;
    } else {
      const secret = explicit || scanSecretLabels(`${key}=${value}`).length > 0;
      next.push({ id: `var-${crypto.randomUUID()}`, key, value, ...(secret ? { secret: true } : {}) });
    }
  }
  return next;
}
