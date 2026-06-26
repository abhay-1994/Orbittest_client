import type { Environment, Workspace } from "../vite-env";

/**
 * Variable autocomplete + highlighting support (pure, UI-agnostic).
 *
 * Mirrors the resolver's precedence (local > environment > collection > global, see
 * variables.ts). Each variable is reported under the single scope that actually wins, so the
 * editor colors a token by the value the request would really use.
 */

export type VarScope = "global" | "collection" | "environment" | "local" | "dynamic";

export type VarInfo = { name: string; value: string; scope: VarScope; secret?: boolean };

// Initials + display label + CSS class per scope. The class drives the badge/token color.
export const SCOPE_META: Record<VarScope, { initial: string; label: string; cls: string }> = {
  environment: { initial: "E", label: "Environment", cls: "vf-env" },
  global: { initial: "G", label: "Global", cls: "vf-glb" },
  local: { initial: "L", label: "Local", cls: "vf-loc" },
  collection: { initial: "C", label: "Collection", cls: "vf-col" },
  dynamic: { initial: "$", label: "Dynamic", cls: "vf-dyn" }
};

/**
 * Built-in dynamic variables resolved fresh at send time (no value is stored). The names here
 * MUST stay in sync with the generators in `electron/lib/request-build.cjs` (the real send path)
 * and `src/lib/codegen.ts` (the preview path); this list only drives autocomplete + scope tagging.
 * The `value` doubles as the autocomplete preview hint, not a real value.
 */
export const DYNAMIC_VARS: VarInfo[] = [
  { name: "$randomUUID", value: "UUID v4", scope: "dynamic" },
  { name: "$guid", value: "UUID v4 (alias)", scope: "dynamic" },
  { name: "$timestamp", value: "Unix seconds", scope: "dynamic" },
  { name: "$isoTimestamp", value: "ISO-8601 now", scope: "dynamic" },
  { name: "$randomInt", value: "0–1000", scope: "dynamic" },
  { name: "$randomEmail", value: "user@example.com", scope: "dynamic" }
];

const DYNAMIC_NAMES = new Set(DYNAMIC_VARS.map((v) => v.name));

/** True for a built-in dynamic variable name (`$randomUUID`, `$timestamp`, …). */
export function isDynamicVar(name: string): boolean {
  return DYNAMIC_NAMES.has(name);
}

// Local variables aren't stored — they're staged at send time by scripts. We approximate the
// set by scanning pre/post-run scripts for `ot.setVar("name", …)` so script-defined vars are
// recognised (coloured Local) instead of being flagged as unknown.
const SETVAR_RE = /\bsetVar\(\s*["'`]([\w.$-]+)["'`]/g;

export function extractLocalVars(script: string | undefined): string[] {
  if (!script) return [];
  const names: string[] = [];
  for (const match of script.matchAll(SETVAR_RE)) names.push(match[1]);
  return names;
}

/** Build the deduped variable list visible to a request, each tagged with its winning scope. */
export function collectVariables(
  workspace: Workspace | null,
  collectionId: string | undefined,
  environment: Environment | null,
  scripts: Array<string | undefined> = []
): VarInfo[] {
  const map = new Map<string, VarInfo>();
  const add = (rows: { key: string; value: string; secret?: boolean }[] | undefined, scope: VarScope) => {
    for (const row of rows || []) {
      if (row.key) map.set(row.key, { name: row.key, value: row.value ?? "", scope, secret: row.secret });
    }
  };
  // Built-in dynamic vars are lowest precedence — a user-defined variable of the same name wins.
  for (const dyn of DYNAMIC_VARS) map.set(dyn.name, dyn);
  // Lowest precedence first; later writes (higher precedence) override the scope tag.
  add(workspace?.globals, "global");
  const collection = workspace?.collections.find((item) => item.id === collectionId);
  add(collection?.variables, "collection");
  add(environment?.variables, "environment");
  for (const script of scripts) {
    for (const name of extractLocalVars(script)) map.set(name, { name, value: "", scope: "local" });
  }
  return [...map.values()];
}

// A `{{ name }}` reference. Whitespace inside the braces is allowed by the resolver.
export const VAR_TOKEN_SOURCE = "\\{\\{\\s*([\\w.$-]+)\\s*\\}\\}";

export type VarToken = { start: number; end: number; raw: string; name: string; scope: VarScope | null };

/** Locate every `{{ name }}` token; scope is null when the name matches no known variable. */
export function scanTokens(text: string, known: Map<string, VarInfo>): VarToken[] {
  const out: VarToken[] = [];
  const re = new RegExp(VAR_TOKEN_SOURCE, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    out.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
      name: match[1],
      scope: known.get(match[1])?.scope ?? null
    });
  }
  return out;
}

export type ActiveQuery = { tokenStart: number; query: string };

/**
 * If the caret sits inside an unclosed `{{ … }}` (no closing braces or newline before it),
 * return where the `{{` starts and the partial name typed so far — the trigger for the popup.
 */
export function activeQuery(text: string, caret: number): ActiveQuery | null {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf("{{");
  if (open === -1) return null;
  const between = text.slice(open + 2, caret);
  if (/\}\}/.test(between) || /\n/.test(between)) return null;
  if (!/^\s*[\w.$-]*$/.test(between)) return null;
  return { tokenStart: open, query: between.trim() };
}

/**
 * Deduped names of `{{tokens}}` across the given texts that resolve to no known scope — i.e.
 * variables that would silently expand to an empty string at send time. Dynamic built-ins
 * (`$timestamp`, …) are recognised via `known` and never reported.
 */
export function unresolvedNames(texts: Array<string | undefined>, known: Map<string, VarInfo>): string[] {
  const out = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const token of scanTokens(text, known)) if (token.scope === null) out.add(token.name);
  }
  return [...out];
}

/** Rank suggestions for a query: prefix matches first, then substring matches, then alpha. */
export function filterVariables(variables: VarInfo[], query: string, limit = 8): VarInfo[] {
  const q = query.toLowerCase();
  const scored = variables
    .map((v) => {
      const name = v.name.toLowerCase();
      const rank = !q ? 1 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : -1;
      return { v, rank };
    })
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.v.name.localeCompare(b.v.name));
  return scored.slice(0, limit).map((entry) => entry.v);
}
