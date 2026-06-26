/**
 * Offline, machine-locked license engine (main process only).
 *
 * Security model — defence in depth, no server required:
 *   1. Unforgeable keys      Keys are Ed25519-signed tokens. This file embeds only the
 *                            PUBLIC key, which can verify a key but can never create one.
 *                            Editing the payload (tier/expiry/machine) breaks the signature.
 *   2. Machine binding       Each key embeds a fingerprint of the machine it was issued for.
 *                            A key copied to another computer fails the fingerprint check.
 *   3. Tamper-proof storage   The activated key is stored via Electron safeStorage, which uses
 *                            the OS keychain (DPAPI on Windows). The blob can't be copied to
 *                            another machine or hand-edited and re-used.
 *   4. Anti-rollback clock   We persist the latest timestamp ever seen. Winding the system
 *                            clock backwards to dodge an expiry is detected and the license
 *                            drops to the free tier until the clock catches up.
 *   5. Main-process gates    Capabilities are resolved here and enforced at the IPC layer
 *                            (ghost server, run report) — not in the easily-edited renderer.
 *
 * Honest limit: any fully-offline scheme can in theory be defeated by patching the binary,
 * because the user's machine has everything needed to run the feature. These layers make that
 * the *only* path and stop the realistic threats (key forging, sharing, clock fraud, copying).
 */
const crypto = require("node:crypto");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const TOKEN_PREFIX = "OTL1";
const ROLLBACK_TOLERANCE_MS = 2 * 24 * 60 * 60 * 1000; // forgive ~2 days of legit clock drift

// Public verification key (Ed25519, SPKI/DER, base64). The matching PRIVATE key lives only on
// the issuer's machine (secrets/) and signs keys via scripts/make-license.cjs. Replace this if
// you ever rotate keys — every previously-issued key will then stop validating.
const PUBLIC_KEY_B64 = "MCowBQYDK2VwAyEAtL8qTc+bcGex6B7LwB1PpR4DAv87Kv8LjW8KJ05eMWE=";

let publicKeyObject = null;
function getPublicKey() {
  if (!publicKeyObject) {
    publicKeyObject = crypto.createPublicKey({
      key: Buffer.from(PUBLIC_KEY_B64, "base64"),
      format: "der",
      type: "spki"
    });
  }
  return publicKeyObject;
}

// ---------- machine fingerprint ----------

// Windows: the per-install machine GUID is the most stable hardware-ish anchor we have.
function windowsMachineGuid() {
  try {
    const out = execFileSync(
      "reg",
      ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"],
      { encoding: "utf8", windowsHide: true, timeout: 4000 }
    );
    const match = out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i);
    return match ? match[1] : "";
  } catch {
    return "";
  }
}

let fingerprintHex = null;
// SHA-256 over a handful of stable identifiers. Survives reboots and app reinstalls,
// changes when moved to different hardware — exactly what machine-locking needs.
function rawFingerprint() {
  if (fingerprintHex) return fingerprintHex;
  const parts = [
    process.platform,
    os.arch(),
    os.hostname(),
    (os.cpus()[0] && os.cpus()[0].model) || "",
    String(os.cpus().length),
    String(Math.round(os.totalmem() / (1024 * 1024 * 1024))), // GB, tolerant of small RAM reporting diffs
    process.platform === "win32" ? windowsMachineGuid() : ""
  ];
  fingerprintHex = crypto.createHash("sha256").update(parts.join("|")).digest("hex");
  return fingerprintHex;
}

// Normalise any user-supplied / stored machine id: hex only, uppercase, first 128 bits.
function normalizeMachine(value) {
  return String(value || "").replace(/[^a-fA-F0-9]/g, "").toUpperCase().slice(0, 32);
}

function currentMachineToken() {
  return normalizeMachine(rawFingerprint());
}

// Human-friendly grouping for display / copying: XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
function machineIdDisplay() {
  return (currentMachineToken().match(/.{1,4}/g) || []).join("-");
}

// ---------- token parse + verify ----------

function decodePayload(token) {
  const parts = String(token || "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
  const [, payloadB64, sigB64] = parts;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  return { payloadB64, sigB64, payload };
}

function signatureValid(parsed) {
  try {
    return crypto.verify(null, Buffer.from(parsed.payloadB64), getPublicKey(), Buffer.from(parsed.sigB64, "base64url"));
  } catch {
    return false;
  }
}

function expiryMs(payload) {
  if (!payload.exp) return null; // no expiry → perpetual
  const ms = Date.parse(`${payload.exp}T23:59:59Z`);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Verify a key string against this machine and the clock. Returns a rich status object;
 * never throws. `status` is one of:
 *   active | invalid | machine_mismatch | expired | clock_tamper | unlicensed
 */
function inspectKey(token, now = Date.now(), maxSeen = 0) {
  if (!token) return { status: "unlicensed", tier: "free" };
  const parsed = decodePayload(token);
  if (!parsed || !signatureValid(parsed)) return { status: "invalid", tier: "free" };

  const p = parsed.payload;
  const base = { name: p.name || "", issued: p.iat || "", exp: p.exp || null, keyTier: p.tier || "limited" };

  if (normalizeMachine(p.machine) !== currentMachineToken()) {
    return { ...base, status: "machine_mismatch", tier: "free" };
  }
  // Clock wound back well before anything we've previously seen → treat as tampering.
  if (maxSeen && now < maxSeen - ROLLBACK_TOLERANCE_MS) {
    return { ...base, status: "clock_tamper", tier: "free" };
  }
  const exp = expiryMs(p);
  if (exp != null && now > exp) {
    return { ...base, status: "expired", tier: "free" };
  }
  // A valid, in-date, machine-matched key grants its tier ("pro" or "limited").
  return { ...base, status: "active", tier: p.tier === "pro" ? "pro" : "limited" };
}

// ---------- capabilities ----------

// The single source of truth for what each effective tier may do. Gated features
// (chosen with the user): HTML/JSON run report, ghost mock server, collection cap.
function capabilitiesFor(tier) {
  const pro = tier === "pro";
  return {
    tier,
    report: pro,
    ghost: pro,
    // Beacon is available on every tier, but free/limited sessions are time-boxed (see
    // beaconSessionMs). Pro removes the limit. 0 = unlimited.
    beacon: true,
    beaconSessionMs: pro ? 0 : 30 * 60 * 1000,
    // A large finite cap rather than Infinity: it survives JSON/IPC (Infinity → null) intact,
    // so the renderer's "length >= cap" check behaves correctly for the pro tier.
    maxCollections: pro ? Number.MAX_SAFE_INTEGER : 3
  };
}

// ---------- encrypted, tamper-proof storage ----------

let storePath = null;
let safeStorage = null;
function configure(deps) {
  storePath = deps.storePath;
  safeStorage = deps.safeStorage || null;
}

function canEncrypt() {
  try {
    return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

// Persist {key, maxSeen} as one blob. Prefer OS-encrypted (DPAPI); fall back to base64 so the
// app still works on platforms where safeStorage is unavailable (just less hardened).
function writeStore(record) {
  if (!storePath) return;
  const json = JSON.stringify(record);
  let blob;
  if (canEncrypt()) blob = `v1:${safeStorage.encryptString(json).toString("base64")}`;
  else blob = `p1:${Buffer.from(json, "utf8").toString("base64")}`;
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(storePath, blob);
  } catch {
    /* storage failure must never crash the app */
  }
}

function readStore() {
  if (!storePath) return null;
  let blob;
  try {
    blob = fs.readFileSync(storePath, "utf8");
  } catch {
    return null;
  }
  try {
    if (blob.startsWith("v1:")) {
      if (!canEncrypt()) return null; // encrypted on another OS session — can't trust it here
      return JSON.parse(safeStorage.decryptString(Buffer.from(blob.slice(3), "base64")));
    }
    if (blob.startsWith("p1:")) return JSON.parse(Buffer.from(blob.slice(3), "base64").toString("utf8"));
  } catch {
    return null;
  }
  return null;
}

// ---------- public API ----------

// Compute the live license state, advancing the anti-rollback high-water mark as a side effect.
function getState() {
  const record = readStore();
  const now = Date.now();
  const result = inspectKey(record && record.key, now, (record && record.maxSeen) || 0);

  // Advance the high-water mark whenever the clock is sane, so a later rollback is detectable.
  if (record && record.key && result.status !== "clock_tamper") {
    const nextSeen = Math.max((record.maxSeen || 0), now);
    if (nextSeen !== record.maxSeen) writeStore({ key: record.key, maxSeen: nextSeen });
  }

  const caps = capabilitiesFor(result.tier);
  return {
    status: result.status,
    tier: result.tier, // effective tier after expiry/clock checks: "pro" | "limited" | "free"
    keyTier: result.keyTier || null, // what the key itself claims
    name: result.name || "",
    issued: result.issued || "",
    exp: result.exp || null,
    licensed: result.status === "active",
    machineId: machineIdDisplay(),
    capabilities: caps
  };
}

// Validate + store a pasted key. Rejects forged, foreign-machine, and already-expired keys.
function activate(token) {
  const result = inspectKey(token);
  if (result.status === "active") {
    writeStore({ key: String(token).trim(), maxSeen: Date.now() });
    return { ok: true, state: getState() };
  }
  // A key issued for another machine is reported as plainly "invalid" — we deliberately don't
  // reveal that it is machine-locked (that detail only helps someone trying to share keys).
  const reasons = {
    invalid: "This license key is not valid.",
    machine_mismatch: "This license key is not valid.",
    expired: "This key has expired.",
    clock_tamper: "Your system clock looks wrong — fix the date and try again.",
    unlicensed: "No license key provided."
  };
  return { ok: false, reason: reasons[result.status] || "This license key could not be activated." };
}

function deactivate() {
  try {
    if (storePath) fs.rmSync(storePath, { force: true });
  } catch {
    /* ignore */
  }
  return getState();
}

// Convenience guard for IPC handlers: is a given capability currently granted?
function can(capability) {
  return Boolean(getState().capabilities[capability]);
}

module.exports = {
  configure,
  getState,
  activate,
  deactivate,
  can,
  machineIdDisplay,
  capabilitiesFor,
  // exported for the issuer script / tests
  inspectKey,
  normalizeMachine,
  currentMachineToken
};
