// Schema inference and diffing that powers the Contract Drift Radar. Pure functions over
// JSON-serializable values; extracted from main.cjs.

function inferSchema(value) {
  if (Array.isArray(value))
    return { type: "array", item: value.length ? inferSchema(value[0]) : { type: "unknown" } };
  if (value && typeof value === "object") {
    const fields = {};
    for (const [key, child] of Object.entries(value)) fields[key] = inferSchema(child);
    return { type: "object", fields };
  }
  return { type: value === null ? "null" : typeof value };
}

function diffSchemas(prev, next, prefix = "") {
  const changes = [];
  if (!prev || !next) return changes;
  if (prev.type !== next.type) {
    changes.push({ path: prefix || "$", kind: "type", before: prev.type, after: next.type });
    return changes;
  }
  if (prev.type === "object") {
    const keys = new Set([...Object.keys(prev.fields || {}), ...Object.keys(next.fields || {})]);
    for (const key of keys) {
      const pathName = prefix ? `${prefix}.${key}` : key;
      if (!prev.fields[key]) changes.push({ path: pathName, kind: "added", after: next.fields[key].type });
      else if (!next.fields[key])
        changes.push({ path: pathName, kind: "removed", before: prev.fields[key].type });
      else changes.push(...diffSchemas(prev.fields[key], next.fields[key], pathName));
    }
  }
  if (prev.type === "array") changes.push(...diffSchemas(prev.item, next.item, `${prefix || "$"}[]`));
  return changes;
}

module.exports = { inferSchema, diffSchemas };
