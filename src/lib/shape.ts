import type { SchemaNode } from "../vite-env";

// Response Consistency Radar: across the iterations of a data-driven run, group responses by
// their inferred shape and flag the inputs whose response shape diverges from the majority.
// Reuses the schema the main process already infers for every response (HistoryItem.schema).

/** Flatten a schema into path → type pairs (e.g. "user.email" → "string", "items[]" → "object"). */
export function flattenSchema(node: SchemaNode | null | undefined, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  if (!node) return out;
  if (node.type === "object" && node.fields) {
    for (const [key, child] of Object.entries(node.fields)) {
      const path = prefix ? `${prefix}.${key}` : key;
      out.set(path, child.type);
      for (const [p, t] of flattenSchema(child, path)) out.set(p, t);
    }
  } else if (node.type === "array" && node.item) {
    const path = `${prefix}[]`;
    out.set(path, node.item.type);
    for (const [p, t] of flattenSchema(node.item, path)) out.set(p, t);
  }
  return out;
}

/** A canonical signature string so identical shapes group together. */
export function schemaSignature(node: SchemaNode | null | undefined): string {
  if (!node) return "∅ (non-JSON / empty)";
  return (
    [...flattenSchema(node).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, type]) => `${path}:${type}`)
      .join("|") || node.type
  );
}

export type ShapeDiff = { added: string[]; removed: string[]; changed: string[] };

/** Field-level difference of `other` relative to a `reference` shape. */
export function diffShape(
  reference: SchemaNode | null | undefined,
  other: SchemaNode | null | undefined
): ShapeDiff {
  const ref = flattenSchema(reference);
  const oth = flattenSchema(other);
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const [path, type] of oth) {
    if (!ref.has(path)) added.push(path);
    else if (ref.get(path) !== type) changed.push(`${path} (${ref.get(path)}→${type})`);
  }
  for (const path of ref.keys()) if (!oth.has(path)) removed.push(path);
  return { added, removed, changed };
}

export type ConsistencyGroup = { signature: string; indices: number[] };

export type ConsistencyReport = {
  total: number;
  consistent: boolean;
  groups: ConsistencyGroup[]; // largest first
  majoritySignature: string;
  divergent: Array<{ index: number; diff: ShapeDiff }>;
};

/**
 * Analyse the response shapes of a run. Inputs are (iteration index, response schema) pairs.
 * Returns the shape groups, the majority shape, and a field-level diff for each divergent row.
 */
export function analyzeConsistency(
  items: Array<{ index: number; schema: SchemaNode | null }>
): ConsistencyReport {
  const bySig = new Map<string, number[]>();
  const schemaBySig = new Map<string, SchemaNode | null>();
  for (const { index, schema } of items) {
    const sig = schemaSignature(schema);
    if (!bySig.has(sig)) {
      bySig.set(sig, []);
      schemaBySig.set(sig, schema);
    }
    bySig.get(sig)!.push(index);
  }
  const groups: ConsistencyGroup[] = [...bySig.entries()]
    .map(([signature, indices]) => ({ signature, indices }))
    .sort((a, b) => b.indices.length - a.indices.length);

  const majoritySignature = groups[0]?.signature ?? "";
  const majoritySchema = schemaBySig.get(majoritySignature) ?? null;
  const divergent = groups
    .slice(1)
    .flatMap((group) =>
      group.indices.map((index) => ({
        index,
        diff: diffShape(majoritySchema, schemaBySig.get(group.signature) ?? null)
      }))
    )
    .sort((a, b) => a.index - b.index);

  return {
    total: items.length,
    consistent: groups.length <= 1,
    groups,
    majoritySignature,
    divergent
  };
}
