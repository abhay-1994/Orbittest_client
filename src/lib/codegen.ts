import type { ApiRequest, Environment } from "../vite-env";

export function resolveVariables(value: string, environment: Environment | null | undefined): string {
  if (!value) return "";
  const variables = Object.fromEntries((environment?.variables || []).map((item) => [item.key, item.value]));
  return String(value).replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, (_, key: string) => variables[key] ?? "");
}

export type Resolved = {
  method: string;
  url: string;
  headers: Array<[string, string]>;
  body: string | null;
  isJson: boolean;
};

/** Resolve a request (variables, auth, query, body) into exactly what gets sent. */
export function resolveRequest(request: ApiRequest, environment: Environment | null): Resolved {
  const resolve = (value: string) => resolveVariables(value, environment);
  let urlString = resolve(request.url).trim();
  if (urlString && !/^https?:\/\//i.test(urlString)) urlString = `https://${urlString}`;

  let url: URL | null = null;
  try {
    url = new URL(urlString);
  } catch {
    /* keep raw string */
  }
  for (const row of request.query || []) {
    if (row.enabled !== false && row.key && url) url.searchParams.append(resolve(row.key), resolve(row.value));
  }

  const headers: Array<[string, string]> = [];
  for (const row of request.headers || []) {
    if (row.enabled !== false && row.key) headers.push([resolve(row.key), resolve(row.value)]);
  }

  const auth = request.auth || { type: "none" };
  if (auth.type === "bearer" && auth.token) headers.push(["Authorization", `Bearer ${resolve(auth.token)}`]);
  if (auth.type === "basic") headers.push(["Authorization", `Basic ${btoa(`${resolve(auth.username || "")}:${resolve(auth.password || "")}`)}`]);
  if (auth.type === "apikey" && auth.key) {
    if (auth.addTo === "query" && url) url.searchParams.append(resolve(auth.key), resolve(auth.value || ""));
    else headers.push([resolve(auth.key), resolve(auth.value || "")]);
  }

  let body: string | null = null;
  let isJson = false;
  const hasContentType = headers.some(([key]) => key.toLowerCase() === "content-type");
  if (!["GET", "HEAD"].includes(request.method)) {
    if (request.bodyType === "graphql") {
      const query = resolve(request.graphql?.query || "");
      const rawVars = resolve(request.graphql?.variables || "").trim();
      let variables: unknown = {};
      if (rawVars) {
        try {
          variables = JSON.parse(rawVars);
        } catch {
          /* leave empty */
        }
      }
      body = JSON.stringify({ query, variables });
      isJson = true;
      if (!hasContentType) headers.push(["Content-Type", "application/json"]);
    } else if (request.bodyType === "form") {
      const params = new URLSearchParams();
      for (const row of request.formRows || []) {
        if (row.enabled !== false && row.key) params.append(resolve(row.key), resolve(row.value));
      }
      body = params.toString();
      if (body && !hasContentType) headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
    } else if (request.bodyType !== "none" && request.body) {
      body = resolve(request.body);
      isJson = request.bodyType === "json";
      if (!hasContentType) headers.push(["Content-Type", isJson ? "application/json" : "text/plain"]);
    }
  }

  return { method: request.method, url: url ? url.toString() : urlString, headers, body, isJson };
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function toCurl(request: ApiRequest, environment: Environment | null): string {
  const { method, url, headers, body } = resolveRequest(request, environment);
  const lines = [`curl -X ${method} ${shellQuote(url)}`];
  for (const [key, value] of headers) lines.push(`  -H ${shellQuote(`${key}: ${value}`)}`);
  if (body !== null) lines.push(`  -d ${shellQuote(body)}`);
  return lines.join(" \\\n");
}

export function toFetch(request: ApiRequest, environment: Environment | null): string {
  const { method, url, headers, body, isJson } = resolveRequest(request, environment);
  const options: string[] = [`  method: ${JSON.stringify(method)}`];
  if (headers.length) {
    const headerLines = headers.map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
    options.push(`  headers: {\n${headerLines.join(",\n")}\n  }`);
  }
  if (body !== null) {
    options.push(isJson ? `  body: JSON.stringify(${body})` : `  body: ${JSON.stringify(body)}`);
  }
  return `const response = await fetch(${JSON.stringify(url)}, {\n${options.join(",\n")}\n});\nconst data = await response.json();\nconsole.log(data);`;
}

export function toAxios(request: ApiRequest, environment: Environment | null): string {
  const { method, url, headers, body, isJson } = resolveRequest(request, environment);
  const lines = [`import axios from "axios";`, ``, `const response = await axios({`, `  method: ${JSON.stringify(method.toLowerCase())},`, `  url: ${JSON.stringify(url)},`];
  if (headers.length) {
    const headerLines = headers.map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
    lines.push(`  headers: {\n${headerLines.join(",\n")}\n  },`);
  }
  if (body !== null) lines.push(`  data: ${isJson ? body : JSON.stringify(body)},`);
  lines.push(`});`, ``, `console.log(response.data);`);
  return lines.join("\n");
}

export function toPython(request: ApiRequest, environment: Environment | null): string {
  const { method, url, headers, body, isJson } = resolveRequest(request, environment);
  const lines = [`import requests`, ``];
  const args: string[] = [JSON.stringify(url)];
  if (headers.length) {
    const headerLines = headers.map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
    lines.push(`headers = {`, ...headerLines, `}`, ``);
    args.push("headers=headers");
  }
  if (body !== null) {
    if (isJson) {
      lines.push(`payload = ${pythonLiteral(body)}`, ``);
      args.push("json=payload");
    } else {
      lines.push(`payload = ${JSON.stringify(body)}`, ``);
      args.push("data=payload");
    }
  }
  lines.push(`response = requests.${method.toLowerCase()}(${args.join(", ")})`, `print(response.status_code)`, `print(response.json())`);
  return lines.join("\n");
}

function pythonLiteral(jsonText: string): string {
  try {
    const parsed = JSON.parse(jsonText);
    return JSON.stringify(parsed, null, 4)
      .replace(/\btrue\b/g, "True")
      .replace(/\bfalse\b/g, "False")
      .replace(/\bnull\b/g, "None");
  } catch {
    return JSON.stringify(jsonText);
  }
}

export const codegenTargets = [
  { id: "curl", label: "cURL", generate: toCurl },
  { id: "fetch", label: "JS fetch", generate: toFetch },
  { id: "axios", label: "Axios", generate: toAxios },
  { id: "python", label: "Python", generate: toPython }
] as const;
