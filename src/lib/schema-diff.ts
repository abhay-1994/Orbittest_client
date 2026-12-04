import type { SchemaDiffEntry, SchemaNode } from "../vite-env";

// Typed mirror of electron/lib/schema.cjs (which powers Drift Radar) so the same shape-inference
// and diffing can run in the renderer/CLI without crossing into the main-process CJS module.
// Keep these in sync with schema.cjs.

export function inferResponseSchema(value: unknown): SchemaNode {
  if (Array.isArray(value))
    return { type: "array", item: value.length ? inferResponseSchema(value[0]) : { type: "unknown" } };
  if (value && typeof value === "object") {
    const fields: Record<string, SchemaNode> = {};
    for (const [key, child] of Object.entries(value)) fields[key] = inferResponseSchema(child);
    return { type: "object", fields };
  }
  return { type: value === null ? "null" : typeof value };
}

export function diffResponseSchemas(
  prev: SchemaNode | null,
  next: SchemaNode | null,
  prefix = ""
): SchemaDiffEntry[] {
  const changes: SchemaDiffEntry[] = [];
  if (!prev || !next) return changes;
  if (prev.type !== next.type) {
    changes.push({ path: prefix || "$", kind: "type", before: prev.type, after: next.type });
    return changes;
  }
  if (prev.type === "object") {
    const keys = new Set([...Object.keys(prev.fields || {}), ...Object.keys(next.fields || {})]);
    for (const key of keys) {
      const pathName = prefix ? `${prefix}.${key}` : key;
      const pf = prev.fields || {};
      const nf = next.fields || {};
      if (!pf[key]) changes.push({ path: pathName, kind: "added", after: nf[key].type });
      else if (!nf[key]) changes.push({ path: pathName, kind: "removed", before: pf[key].type });
      else changes.push(...diffResponseSchemas(pf[key], nf[key], pathName));
    }
  }
  if (prev.type === "array")
    changes.push(...diffResponseSchemas(prev.item || null, next.item || null, `${prefix || "$"}[]`));
  return changes;
}
