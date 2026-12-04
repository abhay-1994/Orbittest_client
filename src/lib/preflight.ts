import type { ApiRequest, Environment } from "../vite-env";
import { requestText } from "./collection-vars";
import { resolveRequest, resolveVariables, type Resolved } from "./codegen";
import { scanSecretLabels } from "./secret-scan";
import { scanTokens, unresolvedNames, type VarInfo } from "./variable-scan";

export type PreflightFinding = { severity: "danger" | "warn"; message: string };

export type PreflightResult = {
  resolved: Resolved;
  findings: PreflightFinding[];
  /** Resolved header keys whose value should be masked by default — auth-derived, or sourced from a secret variable. */
  secretHeaderKeys: Set<string>;
  bodyHasSecret: boolean;
};

function usesSecretVar(text: string | undefined, known: Map<string, VarInfo>): boolean {
  if (!text) return false;
  return scanTokens(text, known).some((token) => known.get(token.name)?.secret);
}

/**
 * Resolve a request exactly like resolveRequest (same variable substitution, auth injection,
 * body building), plus flag anything risky about to go out: unresolved variables that'll
 * silently send as an empty string, and secret-flagged variables (or secret-shaped literals)
 * landing in the URL — query strings are commonly logged by proxies, servers, and browser
 * history, unlike headers/body.
 */
export function analyzePreflight(
  request: ApiRequest,
  environment: Environment | null,
  variables: VarInfo[]
): PreflightResult {
  const resolved = resolveRequest(request, environment);
  const known = new Map(variables.map((v) => [v.name, v]));
  const findings: PreflightFinding[] = [];

  const unresolved = unresolvedNames(requestText(request), known);
  if (unresolved.length) {
    findings.push({
      severity: "warn",
      message: `${unresolved.length} unresolved variable${unresolved.length > 1 ? "s" : ""} will send as an empty string: ${unresolved
        .map((name) => `{{${name}}}`)
        .join(", ")}`
    });
  }

  const auth = request.auth || { type: "none" as const };
  const urlFields = [
    request.url,
    ...(request.query || []).flatMap((row) => [row.key, row.value]),
    // apikey auth set to "query" is injected straight into the URL by resolveRequest, not via request.query.
    ...(auth.type === "apikey" && auth.addTo === "query" ? [auth.key || "", auth.value || ""] : [])
  ].join(" ");
  const secretVarsInUrl = [
    ...new Set(
      scanTokens(urlFields, known)
        .filter((token) => known.get(token.name)?.secret)
        .map((token) => token.name)
    )
  ];
  if (secretVarsInUrl.length) {
    findings.push({
      severity: "danger",
      message: `Secret variable${secretVarsInUrl.length > 1 ? "s" : ""} ${secretVarsInUrl
        .map((name) => `{{${name}}}`)
        .join(
          ", "
        )} used in the URL — query strings are commonly logged by proxies, servers, and browser history.`
    });
  }
  const literalSecretHits = scanSecretLabels(resolved.url);
  if (literalSecretHits.length) {
    findings.push({
      severity: "danger",
      message: `The URL looks like it contains a ${literalSecretHits.join("/")} — avoid sending credentials in a URL.`
    });
  }

  const secretHeaderKeys = new Set<string>();
  for (const row of request.headers || []) {
    if (row.enabled === false || !row.key) continue;
    if (usesSecretVar(row.key, known) || usesSecretVar(row.value, known))
      secretHeaderKeys.add(resolveVariables(row.key, environment));
  }
  // Authorization/API-key headers are inherently sensitive — mask them by default regardless of
  // whether the value happens to come from a variable marked secret.
  if (auth.type === "bearer" && auth.token) secretHeaderKeys.add("Authorization");
  if (auth.type === "basic") secretHeaderKeys.add("Authorization");
  if (auth.type === "apikey" && auth.key && auth.addTo !== "query")
    secretHeaderKeys.add(resolveVariables(auth.key, environment));

  let bodyHasSecret = false;
  if (request.bodyType === "json" || request.bodyType === "text") {
    bodyHasSecret = usesSecretVar(request.body, known);
  } else if (request.bodyType === "form") {
    bodyHasSecret = (request.formRows || []).some(
      (row) => row.enabled !== false && (usesSecretVar(row.key, known) || usesSecretVar(row.value, known))
    );
  } else if (request.bodyType === "graphql") {
    bodyHasSecret =
      usesSecretVar(request.graphql?.query, known) || usesSecretVar(request.graphql?.variables, known);
  }

  return { resolved, findings, secretHeaderKeys, bodyHasSecret };
}
