// Renderer/CLI-safe secret detection — a typed mirror of the rules in electron/lib/secrets.cjs
// (Secret Guard). Returns LABELS only, never the matched value. Keep rules in sync with secrets.cjs.

const RULES: Array<[string, RegExp]> = [
  ["Bearer token", /Bearer\s+[A-Za-z0-9._~+/-]{8,}=*/i],
  ["JWT", /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/],
  ["AWS access key", /AKIA[0-9A-Z]{16}/],
  ["Private key block", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ["Password-like value", /(password|secret|api[_-]?key)["'\s:=]+[A-Za-z0-9._~+/-]{12,}/i]
];

// Scan at most this many chars — responses can be large and a leak shows up early anyway.
const SCAN_LIMIT = 200 * 1024;

/** Deduped labels of any secret patterns found in the text/value. Never returns the value. */
export function scanSecretLabels(value: unknown): string[] {
  const text = (typeof value === "string" ? value : JSON.stringify(value ?? "")).slice(0, SCAN_LIMIT);
  const out: string[] = [];
  for (const [label, pattern] of RULES) if (pattern.test(text)) out.push(label);
  return out;
}
