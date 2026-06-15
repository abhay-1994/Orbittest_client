const crypto = require("node:crypto");

// Secret detection/masking for the Secret Guard feature. Pure functions over arbitrary
// JSON-serializable values; extracted from main.cjs.

function maskSecrets(value) {
  if (!value) return value;
  return String(value)
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer <masked>")
    .replace(/(api[_-]?key|token|secret|password)=([^&\s]+)/gi, "$1=<masked>")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "<jwt-masked>");
}

function scanSecrets(value) {
  const text = JSON.stringify(value || "");
  const findings = [];
  const rules = [
    ["Bearer token in request", /Bearer\s+[A-Za-z0-9._~+/-]{8,}=*/i],
    ["JWT detected", /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/],
    ["AWS access key", /AKIA[0-9A-Z]{16}/],
    ["Private key block", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
    ["Password-like value", /(password|secret|api[_-]?key)["'\s:=]+[A-Za-z0-9._~+/-]{12,}/i]
  ];
  for (const [label, pattern] of rules) {
    if (pattern.test(text)) findings.push({ id: crypto.randomUUID(), label });
  }
  return findings;
}

module.exports = { maskSecrets, scanSecrets };
