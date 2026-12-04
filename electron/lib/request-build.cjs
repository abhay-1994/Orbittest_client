// Pure request-building helpers: turn an ApiRequest + environment into a concrete URL,
// headers and body. No I/O, no module state — extracted from main.cjs so the request
// engine there stays focused on dispatch, timing and history.

const crypto = require("node:crypto");

// Built-in dynamic variables, generated fresh per send. Names mirror DYNAMIC_VARS in
// src/lib/variable-scan.ts (autocomplete) and the preview generator in src/lib/codegen.ts.
// A user-defined variable of the same name takes precedence over these.
function dynamicValue(name) {
  switch (name) {
    case "$randomUUID":
    case "$guid":
      return crypto.randomUUID();
    case "$timestamp":
      return String(Math.floor(Date.now() / 1000));
    case "$isoTimestamp":
      return new Date().toISOString();
    case "$randomInt":
      return String(Math.floor(Math.random() * 1001));
    case "$randomEmail":
      return `user${Math.floor(Math.random() * 1e6)}@example.com`;
    default:
      return undefined;
  }
}

function resolveVariables(value, environment) {
  if (!value) return "";
  // Skip disabled rows (unchecked in the editor) and blank keys so they never resolve.
  const variables = Object.fromEntries(
    (environment?.variables || [])
      .filter((item) => item.enabled !== false && item.key)
      .map((item) => [item.key, item.value])
  );
  return String(value).replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, (_, key) => {
    if (Object.prototype.hasOwnProperty.call(variables, key)) return variables[key] ?? "";
    const dynamic = dynamicValue(key);
    return dynamic !== undefined ? dynamic : "";
  });
}

function buildUrl(request, environment) {
  let resolved = resolveVariables(request.url, environment).trim();
  if (resolved && !/^https?:\/\//i.test(resolved)) resolved = `https://${resolved}`;
  const url = new URL(resolved);
  for (const param of request.query || []) {
    if (param.enabled !== false && param.key) {
      url.searchParams.append(
        resolveVariables(param.key, environment),
        resolveVariables(param.value, environment)
      );
    }
  }
  return url;
}

function headersFromRows(rows, environment) {
  const headers = {};
  for (const row of rows || []) {
    if (row.enabled !== false && row.key) {
      headers[resolveVariables(row.key, environment)] = resolveVariables(row.value, environment);
    }
  }
  return headers;
}

function applyAuth(request, environment, url, headers) {
  const auth = request.auth || {};
  const resolve = (value) => resolveVariables(value, environment);
  if (auth.type === "bearer" && auth.token) {
    headers["Authorization"] = `Bearer ${resolve(auth.token)}`;
  } else if (auth.type === "basic" && (auth.username || auth.password)) {
    const pair = `${resolve(auth.username || "")}:${resolve(auth.password || "")}`;
    headers["Authorization"] = `Basic ${Buffer.from(pair).toString("base64")}`;
  } else if (auth.type === "apikey" && auth.key) {
    if (auth.addTo === "query") url.searchParams.append(resolve(auth.key), resolve(auth.value || ""));
    else headers[resolve(auth.key)] = resolve(auth.value || "");
  }
}

function buildBody(request, environment, headers) {
  const hasContentType = Object.keys(headers).some((key) => key.toLowerCase() === "content-type");
  if (["GET", "HEAD"].includes(request.method)) return undefined;
  const bodyType = request.bodyType || (request.body ? "json" : "none");
  if (bodyType === "none") return undefined;
  if (bodyType === "graphql") {
    const query = resolveVariables(request.graphql?.query || "", environment);
    const rawVars = resolveVariables(request.graphql?.variables || "", environment).trim();
    let variables = {};
    if (rawVars) {
      try {
        variables = JSON.parse(rawVars);
      } catch {
        /* invalid variables JSON — send empty */
      }
    }
    if (!hasContentType) headers["Content-Type"] = "application/json";
    return JSON.stringify({ query, variables });
  }
  if (bodyType === "form") {
    const params = new URLSearchParams();
    for (const row of request.formRows || []) {
      if (row.enabled !== false && row.key) {
        params.append(resolveVariables(row.key, environment), resolveVariables(row.value, environment));
      }
    }
    if (!hasContentType) headers["Content-Type"] = "application/x-www-form-urlencoded";
    return params.toString();
  }
  if (!request.body) return undefined;
  if (!hasContentType) headers["Content-Type"] = bodyType === "json" ? "application/json" : "text/plain";
  return resolveVariables(request.body, environment);
}

module.exports = { resolveVariables, buildUrl, headersFromRows, applyAuth, buildBody };
