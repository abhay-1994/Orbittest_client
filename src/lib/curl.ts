import type { ApiRequest, KeyValueRow } from "../vite-env";

function id(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

/** Tokenize a shell command respecting single quotes, double quotes, and backslash escapes. */
function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let hasToken = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "\\" && (input[i + 1] === '"' || input[i + 1] === "\\")) current += input[++i];
      else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char as '"' | "'";
      hasToken = true;
      continue;
    }
    if (char === "\\") {
      const next = input[i + 1];
      if (next === "\n") {
        i++;
        continue;
      }
      current += input[++i] ?? "";
      hasToken = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (hasToken || current) tokens.push(current);
      current = "";
      hasToken = false;
      continue;
    }
    current += char;
    hasToken = true;
  }
  if (hasToken || current) tokens.push(current);
  return tokens;
}

export function parseCurl(command: string): ApiRequest | null {
  const cleaned = command
    .trim()
    .replace(/\^\r?\n/g, " ")
    .replace(/`\r?\n/g, " ");
  const tokens = tokenize(cleaned);
  if (!tokens.length || !/^curl(\.exe)?$/i.test(tokens[0])) return null;

  let method = "";
  let url = "";
  const headers: KeyValueRow[] = [];
  const formRows: KeyValueRow[] = [];
  let body = "";
  let bodyType: ApiRequest["bodyType"] = "none";
  let basicUser = "";

  const next = (i: number) => tokens[i + 1] ?? "";

  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i];
    switch (token) {
      case "-X":
      case "--request":
        method = next(i).toUpperCase();
        i++;
        break;
      case "-H":
      case "--header": {
        const raw = next(i);
        i++;
        const sep = raw.indexOf(":");
        if (sep > 0) {
          headers.push({
            id: id("h"),
            key: raw.slice(0, sep).trim(),
            value: raw.slice(sep + 1).trim(),
            enabled: true
          });
        }
        break;
      }
      case "-d":
      case "--data":
      case "--data-raw":
      case "--data-binary":
      case "--data-ascii": {
        body = body ? `${body}&${next(i)}` : next(i);
        i++;
        break;
      }
      case "--data-urlencode": {
        const raw = next(i);
        i++;
        const sep = raw.indexOf("=");
        if (sep >= 0)
          formRows.push({ id: id("f"), key: raw.slice(0, sep), value: raw.slice(sep + 1), enabled: true });
        bodyType = "form";
        break;
      }
      case "-F":
      case "--form": {
        const raw = next(i);
        i++;
        const sep = raw.indexOf("=");
        if (sep >= 0)
          formRows.push({ id: id("f"), key: raw.slice(0, sep), value: raw.slice(sep + 1), enabled: true });
        bodyType = "form";
        break;
      }
      case "-u":
      case "--user":
        basicUser = next(i);
        i++;
        break;
      case "--url":
        url = next(i);
        i++;
        break;
      case "-A":
      case "--user-agent":
        headers.push({ id: id("h"), key: "User-Agent", value: next(i), enabled: true });
        i++;
        break;
      case "-e":
      case "--referer":
        headers.push({ id: id("h"), key: "Referer", value: next(i), enabled: true });
        i++;
        break;
      case "-b":
      case "--cookie":
        headers.push({ id: id("h"), key: "Cookie", value: next(i), enabled: true });
        i++;
        break;
      case "-o":
      case "--output":
      case "--connect-timeout":
      case "--max-time":
      case "-m":
        i++; // consume the argument of flags we ignore
        break;
      default:
        if (!token.startsWith("-") && !url) url = token;
        break;
    }
  }

  if (!url) return null;

  if (body && bodyType !== "form") {
    bodyType = /^\s*[[{]/.test(body) ? "json" : "text";
    if (bodyType === "json") {
      try {
        body = JSON.stringify(JSON.parse(body), null, 2);
      } catch {
        /* keep as-is */
      }
    }
  }
  if (!method) method = body || formRows.length ? "POST" : "GET";

  // Split query string off the URL into rows.
  const query: KeyValueRow[] = [];
  const qIndex = url.indexOf("?");
  if (qIndex >= 0) {
    const params = new URLSearchParams(url.slice(qIndex + 1));
    for (const [key, value] of params.entries()) query.push({ id: id("q"), key, value, enabled: true });
    url = url.slice(0, qIndex);
  }

  const auth: ApiRequest["auth"] = { type: "none", addTo: "header" };
  if (basicUser) {
    const sep = basicUser.indexOf(":");
    auth.type = "basic";
    auth.username = sep >= 0 ? basicUser.slice(0, sep) : basicUser;
    auth.password = sep >= 0 ? basicUser.slice(sep + 1) : "";
  } else {
    const authHeader = headers.find((row) => row.key.toLowerCase() === "authorization");
    if (authHeader?.value.toLowerCase().startsWith("bearer ")) {
      auth.type = "bearer";
      auth.token = authHeader.value.slice(7);
      headers.splice(headers.indexOf(authHeader), 1);
    }
  }

  let name = "Imported from cURL";
  try {
    const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    name = `${method} ${parsed.pathname === "/" ? parsed.hostname : parsed.pathname}`;
  } catch {
    /* keep default name */
  }

  return {
    id: id("req"),
    name,
    method,
    url,
    headers,
    query,
    bodyType: formRows.length ? "form" : bodyType,
    body: bodyType === "form" ? "" : body,
    formRows,
    auth
  };
}
