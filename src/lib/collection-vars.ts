import type { ApiRequest, Collection, Environment, KeyValueRow, Workspace } from "../vite-env";
import { DYNAMIC_VARS, extractLocalVars, VAR_TOKEN_SOURCE, type VarScope } from "./variable-scan";

/** A variable referenced (`{{name}}`) somewhere in a collection, tagged with its winning scope. */
export type UsedVar = { name: string; scope: VarScope | null; value: string; secret?: boolean };

export type CollectionVarReport = {
  /** The collection's own variables (these are serialized inside the collection file). */
  collectionVars: KeyValueRow[];
  /** Variables referenced by the collection's requests, deduped and resolved to their scope. */
  used: UsedVar[];
  /** True when any referenced variable resolves to the Environment or Global scope (shared files). */
  usesShared: boolean;
};

// Every piece of request text that can contain a `{{variable}}` reference.
export function requestText(request: ApiRequest): string[] {
  const out: string[] = [request.url || "", request.body || ""];
  const rows = (list?: KeyValueRow[]) => {
    for (const row of list || []) out.push(row.key || "", row.value || "");
  };
  rows(request.headers);
  rows(request.query);
  rows(request.formRows);
  for (const row of request.formData || []) out.push(row.key || "", row.value || "");
  if (request.graphql) out.push(request.graphql.query || "", request.graphql.variables || "");
  const auth = request.auth || ({} as ApiRequest["auth"]);
  out.push(auth.token || "", auth.username || "", auth.password || "", auth.key || "", auth.value || "");
  out.push(request.preRequestScript || "", request.testScript || "");
  return out;
}

/**
 * Report a collection's own variables and the variables its requests reference, each resolved to
 * the scope that would actually win (collection/environment/global/local, or null if undefined).
 * Reuses the resolver's precedence via collectVariables so scope tags match the request editor.
 */
export function collectionVarReport(
  workspace: Workspace,
  collection: Collection,
  environment: Environment | null
): CollectionVarReport {
  // Build the visible-variable map directly from this collection (mirrors the resolver precedence
  // global < collection < environment < local), independent of whether the collection has been
  // re-looked-up in the workspace.
  const known = new Map<string, { name: string; value: string; scope: VarScope; secret?: boolean }>();
  const addRows = (rows: KeyValueRow[] | undefined, scope: VarScope) => {
    for (const row of rows || [])
      if (row.key) known.set(row.key, { name: row.key, value: row.value ?? "", scope, secret: row.secret });
  };
  // Built-in dynamic vars are lowest precedence; a defined variable of the same name overrides.
  for (const dyn of DYNAMIC_VARS) known.set(dyn.name, dyn);
  addRows(workspace.globals, "global");
  addRows(collection.variables, "collection");
  addRows(environment?.variables, "environment");
  for (const request of collection.requests) {
    for (const name of [
      ...extractLocalVars(request.preRequestScript),
      ...extractLocalVars(request.testScript)
    ]) {
      known.set(name, { name, value: "", scope: "local" });
    }
  }

  const used = new Map<string, UsedVar>();
  for (const request of collection.requests) {
    for (const text of requestText(request)) {
      for (const match of text.matchAll(new RegExp(VAR_TOKEN_SOURCE, "g"))) {
        const name = match[1];
        if (!used.has(name)) {
          const info = known.get(name);
          // Never surface a secret's value in the report — it may be rendered or pushed to git.
          used.set(name, {
            name,
            scope: info?.scope ?? null,
            value: info?.secret ? "" : (info?.value ?? ""),
            secret: info?.secret
          });
        }
      }
    }
  }

  const usedList = [...used.values()].sort((a, b) => a.name.localeCompare(b.name));
  return {
    collectionVars: (collection.variables || []).filter((row) => row.key),
    used: usedList,
    usesShared: usedList.some((entry) => entry.scope === "environment" || entry.scope === "global")
  };
}
