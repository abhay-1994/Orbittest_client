/**
 * Auto-templatize a captured exchange — turn the concrete values Beacon observed (base URL, ids,
 * auth tokens, API keys) into reusable `{{variables}}`, so a captured request can be promoted into
 * a clean, parameterized saved request instead of one hard-wired to a single host/id/token.
 *
 * This is a pure function (no I/O) so it's trivially unit-testable and safe to run in the renderer.
 * It deliberately templatizes only a small, predictable set of things — base URL, id-like path
 * segments, and well-known auth headers — to stay easy to reason about (no surprise replacements).
 */

export type TemplatizeInput = {
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type TemplatizeResult = {
  url: string;
  headers: Record<string, string>;
  body: string;
  /** Detected variables (name → observed value) to seed into a collection's variables. */
  variables: Array<{ key: string; value: string; secret?: boolean }>;
};

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const HEX24_RE = /^[0-9a-fA-F]{24}$/; // Mongo ObjectId-style
const LONGNUM_RE = /^\d{2,}$/; // a 2+ digit numeric segment is treated as an id

function looksLikeId(seg: string): boolean {
  return UUID_RE.test(seg) || HEX24_RE.test(seg) || LONGNUM_RE.test(seg);
}

/** Build a name like id, id2, id3… for the Nth detected id segment. */
function idName(n: number): string {
  return n === 1 ? "id" : `id${n}`;
}

export function templatizeCapture(input: TemplatizeInput): TemplatizeResult {
  const variables: TemplatizeResult["variables"] = [];
  const addVar = (key: string, value: string, secret = false) => {
    const existing = variables.find((v) => v.key === key);
    if (existing) {
      existing.secret = existing.secret || secret;
      return;
    }
    variables.push({ key, value, secret });
  };

  // ---- URL: base origin + id-like path segments ----
  let url = input.url;
  let parsed: URL | null;
  try {
    parsed = new URL(input.url);
  } catch {
    parsed = null;
  }
  if (parsed) {
    addVar("baseUrl", `${parsed.protocol}//${parsed.host}`);
    let idN = 0;
    const path = parsed.pathname
      .split("/")
      .map((seg) => {
        if (seg && looksLikeId(seg)) {
          idN += 1;
          const key = idName(idN);
          addVar(key, seg);
          return `{{${key}}}`;
        }
        return seg;
      })
      .join("/");
    url = `{{baseUrl}}${path}${parsed.search}`;
  }

  // ---- Headers: well-known auth/credential headers ----
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(input.headers || {})) {
    const lower = name.toLowerCase();
    if (lower === "authorization") {
      const bearer = /^Bearer\s+(.+)$/i.exec(value);
      if (bearer) {
        addVar("token", bearer[1], true);
        headers[name] = "Bearer {{token}}";
        continue;
      }
      const basic = /^Basic\s+(.+)$/i.exec(value);
      if (basic) {
        addVar("basicAuth", basic[1], true);
        headers[name] = "Basic {{basicAuth}}";
        continue;
      }
      addVar("authorization", value, true);
      headers[name] = "{{authorization}}";
      continue;
    }
    if (lower === "x-api-key" || lower === "apikey" || lower === "api-key") {
      addVar("apiKey", value, true);
      headers[name] = "{{apiKey}}";
      continue;
    }
    headers[name] = value;
  }

  return { url, headers, body: input.body || "", variables };
}
