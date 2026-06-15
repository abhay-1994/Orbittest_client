/**
 * Offline license-key issuer.  ⚠️  Run only on YOUR machine — it needs the private key.
 *
 * The private key lives in secrets/license-private.pem and must NEVER ship or be committed.
 * Generate the keypair once with:  node scripts/gen-keypair.cjs
 *
 * Usage:
 *   node scripts/make-license.cjs --tier pro --machine <MACHINE-ID> [--name "Acme QA"] [--days 365]
 *   node scripts/make-license.cjs --tier pro --machine <MACHINE-ID> --exp 2027-01-01
 *
 *   --tier      pro | limited           (default: pro)
 *   --machine   the buyer's Machine ID, copied from the app's License screen (required)
 *   --name      label stored in the key (optional)
 *   --days      days until expiry from today (optional)
 *   --exp       explicit expiry date YYYY-MM-DD (optional; overrides --days)
 *               omit both --days and --exp for a perpetual (no-expiry) key
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PRIVATE_KEY_PATH = path.join(__dirname, "..", "secrets", "license-private.pem");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function normalizeMachine(value) {
  return String(value || "").replace(/[^a-fA-F0-9]/g, "").toUpperCase().slice(0, 32);
}

function fail(message) {
  console.error(`\n  ✖ ${message}\n`);
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));

if (!fs.existsSync(PRIVATE_KEY_PATH)) {
  fail(`Private key not found at ${PRIVATE_KEY_PATH}\n    Run: node scripts/gen-keypair.cjs  (once) — keep secrets/ private.`);
}

const tier = args.tier === "limited" ? "limited" : "pro";
const machine = normalizeMachine(args.machine);
if (machine.length !== 32) {
  fail(`--machine is required and must be the full Machine ID from the app (got ${machine.length}/32 hex chars).`);
}

let exp = null;
if (typeof args.exp === "string") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.exp)) fail("--exp must be YYYY-MM-DD.");
  exp = args.exp;
} else if (args.days) {
  const days = Number(args.days);
  if (!Number.isFinite(days) || days <= 0) fail("--days must be a positive number.");
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  exp = d.toISOString().slice(0, 10);
}

const payload = {
  tier,
  name: typeof args.name === "string" ? args.name : "",
  machine,
  iat: new Date().toISOString().slice(0, 10),
  exp,
  id: crypto.randomUUID()
};

const privateKey = crypto.createPrivateKey(fs.readFileSync(PRIVATE_KEY_PATH, "utf8"));
const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
const sigB64 = crypto.sign(null, Buffer.from(payloadB64), privateKey).toString("base64url");
const key = `OTL1.${payloadB64}.${sigB64}`;

console.log("\n  Orbittest_Client license key issued");
console.log("  ─────────────────────────────────────");
console.log(`  Tier     : ${tier}`);
console.log(`  Machine  : ${(machine.match(/.{1,4}/g) || []).join("-")}`);
console.log(`  Name     : ${payload.name || "—"}`);
console.log(`  Expires  : ${exp || "never"}`);
console.log("\n  KEY (give this to the customer):\n");
console.log(`  ${key}\n`);
