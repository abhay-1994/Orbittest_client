/**
 * One-time license keypair generator. Run once on your machine:
 *   node scripts/gen-keypair.cjs
 *
 * Writes the PRIVATE key to secrets/license-private.pem (gitignored — never commit/ship it)
 * and prints the PUBLIC key. Paste the printed base64 into PUBLIC_KEY_B64 in
 * electron/lib/license.cjs so the app can verify keys you sign.
 *
 * Re-running rotates the keys: every previously-issued license will stop validating.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const secretsDir = path.join(__dirname, "..", "secrets");
const privatePath = path.join(secretsDir, "license-private.pem");

if (fs.existsSync(privatePath) && !process.argv.includes("--force")) {
  console.error(`\n  ✖ ${privatePath} already exists. Pass --force to overwrite (rotates keys).\n`);
  process.exit(1);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
fs.mkdirSync(secretsDir, { recursive: true });
fs.writeFileSync(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }));
const pubB64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");

console.log("\n  Keypair generated.");
console.log(`  Private key → ${privatePath}  (keep secret!)`);
console.log("\n  Paste this into PUBLIC_KEY_B64 in electron/lib/license.cjs:\n");
console.log(`  ${pubB64}\n`);
