/**
 * Beacon certificate authority (main process) — the trust anchor for HTTPS decryption.
 *
 * To read HTTPS content Beacon must man-in-the-middle TLS: it presents the client a certificate
 * for the target host that it forged on the fly, signed by a local root CA the user has trusted.
 * That root CA private key is the single most dangerous object in the whole app — whoever holds
 * it can impersonate ANY website to this user. So the design follows the rules that keep the
 * established tools (mitmproxy, Proxyman, HTTPToolkit) out of the Superfish/eDellRoot disaster:
 *
 *   1. UNIQUE PER MACHINE. The CA key pair is generated locally on first use. Nothing is ever
 *      shipped in the app, so one leaked key can never compromise other users — there is no
 *      shared secret to leak.
 *   2. ENCRYPTED AT REST. The CA private key is stored via Electron safeStorage (DPAPI on
 *      Windows), exactly like the Git PAT and OAuth secrets — never a plaintext .pem on disk.
 *      The renderer never receives the private key; it only ever sees the public cert.
 *   3. UPSTREAM STILL VERIFIED. This module only mints certs. The proxy that uses them
 *      (beacon.cjs) keeps rejectUnauthorized=true on the real upstream connection, so the user's
 *      protection against a genuinely fake server is preserved — we never strip TLS, we re-add it.
 *   4. CLEAN UNINSTALL. install()/remove() add and delete the cert from the per-user trust store
 *      (no admin), and clear() removes it from the store AND deletes the key, so a trusted root
 *      is never left behind.
 *
 * A single shared leaf key signs every per-host certificate (key generation is the slow part of
 * TLS; reusing one key keeps interception fast — the per-host CERT, not key, is what differs).
 */
const forge = require("node-forge");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

let storePath = null;
let safeStorage = null;
let ca = null; // { caKeyPem, caCertPem, leafKeyPem } + cached forge objects + thumbprint
const leafCache = new Map(); // hostname -> certPem (signed leaf), bounded
const LEAF_CAP = 256;

function configure(deps) {
  storePath = (deps && deps.storePath) || null;
  safeStorage = (deps && deps.safeStorage) || null;
}

// ---------- encrypted store (mirrors git.cjs / oauth.cjs) ----------

function canEncrypt() {
  try {
    return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

// Persist the CA bundle ONLY when OS-level encryption is available. This record contains the
// root CA private key — the single most dangerous object in the app — so we never write it as
// plaintext base64 (unlike the PAT/OAuth stores, which protect lower-value secrets). On a
// platform without safeStorage the CA simply lives in memory for the session and is regenerated
// next launch; that is a deliberate trade-off — a degraded-but-safe experience over a plaintext
// root key on disk.
function writeStore(record) {
  if (!storePath) return false;
  if (!canEncrypt()) return false;
  const json = JSON.stringify(record);
  const blob = `v1:${safeStorage.encryptString(json).toString("base64")}`;
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    // Owner-only permissions where supported; the contents are also encrypted at rest.
    fs.writeFileSync(storePath, blob, { mode: 0o600 });
    return true;
  } catch {
    /* storage failure must never crash the app */
    return false;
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
    // Only the encrypted form is ever trusted. There is no plaintext fallback for the CA key
    // (see writeStore); a "p1:" blob from any other source is ignored.
    if (blob.startsWith("v1:")) {
      if (!canEncrypt()) return null; // encrypted under a different OS session — don't trust it
      return JSON.parse(safeStorage.decryptString(Buffer.from(blob.slice(3), "base64")));
    }
  } catch {
    return null;
  }
  return null;
}

// ---------- generation ----------

function randomSerial() {
  // Positive hex serial; high bit cleared so it is never interpreted as negative.
  const bytes = forge.random.getBytesSync(16);
  let hex = forge.util.bytesToHex(bytes);
  return (parseInt(hex[0], 16) & 0x8 ? "0" : "") + hex;
}

function generateCA() {
  const caKeys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = caKeys.publicKey;
  cert.serialNumber = randomSerial();
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000); // 1 day back for clock skew
  cert.validity.notAfter = new Date(now.getTime() + 3 * 365 * 24 * 60 * 60 * 1000); // ~3 years
  const attrs = [
    { name: "commonName", value: "Orbittest Beacon Local CA" },
    { name: "organizationName", value: "Orbittest Beacon" },
    { shortName: "OU", value: `Machine ${os.hostname()}`.slice(0, 64) }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs); // self-signed
  cert.setExtensions([
    { name: "basicConstraints", cA: true, critical: true },
    { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
    { name: "subjectKeyIdentifier" }
  ]);
  cert.sign(caKeys.privateKey, forge.md.sha256.create());

  // One shared leaf key reused for every host cert (fast); only the cert differs per host.
  const leafKeys = forge.pki.rsa.generateKeyPair(2048);

  return {
    caKeyPem: forge.pki.privateKeyToPem(caKeys.privateKey),
    caCertPem: forge.pki.certificateToPem(cert),
    leafKeyPem: forge.pki.privateKeyToPem(leafKeys.privateKey)
  };
}

function thumbprintOf(certPem) {
  const cert = forge.pki.certificateFromPem(certPem);
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const md = forge.md.sha1.create();
  md.update(der);
  return md.digest().toHex().toUpperCase();
}

/** Load the CA from the encrypted store, generating + persisting it once if absent. */
function ensureCA() {
  if (ca) return ca;
  let record = readStore();
  if (!record || !record.caKeyPem || !record.caCertPem || !record.leafKeyPem) {
    record = generateCA();
    writeStore(record);
    leafCache.clear();
  }
  const leafKey = forge.pki.privateKeyFromPem(record.leafKeyPem);
  ca = {
    ...record,
    caCert: forge.pki.certificateFromPem(record.caCertPem),
    caKey: forge.pki.privateKeyFromPem(record.caKeyPem),
    leafKey,
    // forge private keys don't carry their public key — derive it once from the modulus/exponent.
    leafPublicKey: forge.pki.setRsaPublicKey(leafKey.n, leafKey.e),
    thumbprint: thumbprintOf(record.caCertPem)
  };
  return ca;
}

function exists() {
  if (ca) return true;
  const record = readStore();
  return Boolean(record && record.caKeyPem && record.caCertPem);
}

/** Public CA certificate PEM (safe to expose / export). Never returns the private key. */
function getCertPem() {
  return ensureCA().caCertPem;
}

const isIp = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");

/** Mint (and cache) a leaf certificate for one hostname, signed by the local CA. */
function issueLeaf(hostname) {
  const host = String(hostname || "").trim() || "localhost";
  const cached = leafCache.get(host);
  if (cached) return { keyPem: ca.leafKeyPem, certPem: cached };
  ensureCA();

  const cert = forge.pki.createCertificate();
  cert.publicKey = ca.leafPublicKey;
  cert.serialNumber = randomSerial();
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  cert.validity.notAfter = new Date(now.getTime() + 397 * 24 * 60 * 60 * 1000); // 397d (browser cap)
  cert.setSubject([{ name: "commonName", value: host }]);
  cert.setIssuer(ca.caCert.subject.attributes);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, keyEncipherment: true, critical: true },
    { name: "extKeyUsage", serverAuth: true },
    { name: "subjectAltName", altNames: [isIp(host) ? { type: 7, ip: host } : { type: 2, value: host }] }
  ]);
  cert.sign(ca.caKey, forge.md.sha256.create());
  const certPem = forge.pki.certificateToPem(cert);

  if (leafCache.size >= LEAF_CAP) leafCache.delete(leafCache.keys().next().value);
  leafCache.set(host, certPem);
  return { keyPem: ca.leafKeyPem, certPem };
}

// ---------- OS trust store (Windows, per-user — no admin) ----------

function isWindows() {
  return process.platform === "win32";
}

function exec(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

/** Is our CA currently trusted in the per-user Root store? */
async function isInstalled() {
  if (!isWindows()) return false;
  if (!exists()) return false;
  const thumb = ensureCA().thumbprint;
  const { code, stdout } = await exec("certutil", ["-user", "-store", "Root", thumb]);
  return code === 0 && stdout.toUpperCase().includes(thumb);
}

/** Add the CA to the per-user Root store (generates it first if needed). */
async function install() {
  if (!isWindows())
    return {
      ok: false,
      error: "Certificate install is only automated on Windows for now.",
      unsupported: true
    };
  ensureCA();
  const tmp = path.join(os.tmpdir(), `orbit-beacon-ca-${Date.now()}.crt`);
  try {
    fs.writeFileSync(tmp, ca.caCertPem);
    const { code, stdout, stderr } = await exec("certutil", ["-user", "-addstore", "Root", tmp]);
    if (code !== 0) return { ok: false, error: (stderr || stdout || "certutil failed").trim() };
    return { ok: true, thumbprint: ca.thumbprint };
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
  }
}

/** Remove the CA from the per-user Root store (leaves the key file intact). */
async function remove() {
  if (!isWindows()) return { ok: false, error: "Not supported on this platform.", unsupported: true };
  if (!exists()) return { ok: true };
  const thumb = ensureCA().thumbprint;
  const { code, stdout, stderr } = await exec("certutil", ["-user", "-delstore", "Root", thumb]);
  // delstore returns non-zero when the cert wasn't there — treat "already gone" as success.
  if (code !== 0 && !/Cannot find|0x80092004|not found/i.test(stdout + stderr)) {
    return { ok: false, error: (stderr || stdout || "certutil failed").trim() };
  }
  return { ok: true };
}

/** Untrust AND delete the CA entirely, so no trusted root or key is left behind. */
async function clear() {
  const removed = await remove().catch(() => ({ ok: false }));
  try {
    if (storePath) fs.rmSync(storePath, { force: true });
  } catch {
    /* ignore */
  }
  ca = null;
  leafCache.clear();
  return { ok: true, untrusted: removed.ok };
}

async function status() {
  return {
    supported: isWindows(),
    exists: exists(),
    installed: await isInstalled(),
    thumbprint: exists() ? ensureCA().thumbprint : null
  };
}

module.exports = {
  configure,
  ensureCA,
  exists,
  getCertPem,
  issueLeaf,
  isInstalled,
  install,
  remove,
  clear,
  status,
  // exported for tests
  generateCA,
  thumbprintOf
};
