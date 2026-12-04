// Parsing for data-driven runs: a CSV or JSON file becomes an array of string-keyed rows
// that are layered on top of the variable scopes (one run iteration per row). Pure & framework-free.

export type DatasetRow = Record<string, string>;

export type Dataset = {
  rows: DatasetRow[];
  columns: string[];
  error?: string;
};

/** RFC-4180-ish CSV: quoted fields, escaped quotes (""), commas/newlines inside quotes, CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  while (i < text.length) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += char;
      i++;
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (char === ",") {
      pushField();
      i++;
      continue;
    }
    if (char === "\r") {
      i++;
      continue;
    }
    if (char === "\n") {
      pushRow();
      i++;
      continue;
    }
    field += char;
    i++;
  }
  // Trailing field/row (unless the file ended on a clean newline with nothing buffered).
  if (field.length > 0 || row.length > 0) pushRow();
  return rows;
}

function fromCsv(text: string): Dataset {
  const cells = parseCsv(text).filter((r) => r.length && !(r.length === 1 && r[0].trim() === ""));
  if (!cells.length) return { rows: [], columns: [], error: "The CSV file is empty." };
  const columns = cells[0].map((c) => c.trim());
  const rows = cells.slice(1).map((cells2) => {
    const row: DatasetRow = {};
    columns.forEach((col, idx) => {
      if (col) row[col] = cells2[idx] ?? "";
    });
    return row;
  });
  return { rows, columns };
}

/** Coerce any JSON value to the string form used for {{variable}} interpolation. */
function toStringValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function fromJson(text: string): Dataset {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      rows: [],
      columns: [],
      error: `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    };
  }
  if (!Array.isArray(parsed)) {
    return { rows: [], columns: [], error: "Expected a JSON array of objects (one object per iteration)." };
  }
  const columns: string[] = [];
  const rows: DatasetRow[] = parsed.map((item) => {
    const row: DatasetRow = {};
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const [key, value] of Object.entries(item)) {
        row[key] = toStringValue(value);
        if (!columns.includes(key)) columns.push(key);
      }
    }
    return row;
  });
  return { rows, columns };
}

/**
 * Parse a dataset file. Format is chosen by extension when given, otherwise sniffed:
 * a leading `[` or `{` is treated as JSON, everything else as CSV.
 */
export function parseDataset(text: string, fileName = ""): Dataset {
  const lower = fileName.toLowerCase();
  const looksJson = lower.endsWith(".json") || /^\s*[[{]/.test(text);
  if (lower.endsWith(".csv")) return fromCsv(text);
  return looksJson ? fromJson(text) : fromCsv(text);
}
