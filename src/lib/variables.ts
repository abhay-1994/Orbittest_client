import type { Environment, KeyValueRow, Workspace } from "../vite-env";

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

/** Upsert a flat key→value map into a KeyValueRow list without mutating the input. */
export function upsertVariables(rows: KeyValueRow[] | undefined, updates: Record<string, string>): KeyValueRow[] {
  const next = (rows || []).map((row) => ({ ...row }));
  for (const [key, value] of Object.entries(updates)) {
    const existing = next.find((row) => row.key === key);
    if (existing) existing.value = value;
    else next.push({ id: `var-${crypto.randomUUID()}`, key, value });
  }
  return next;
}
