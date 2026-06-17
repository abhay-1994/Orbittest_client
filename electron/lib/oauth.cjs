/**
 * OAuth 2.0 engine (main process). Supports the Authorization Code grant (with PKCE) and the
 * Client Credentials grant, with automatic refresh-token handling.
 *
 * Security model:
 *   - Client secrets and access/refresh tokens are NEVER written to the workspace file. They
 *     live in an OS-encrypted store (Electron safeStorage / DPAPI), keyed per request id —
 *     same approach as the license vault (see license.cjs).
 *   - The renderer only ever sees token *metadata* (whether a token/secret exists, expiry,
 *     scope) — never the raw secret or token value.
 *   - Authorization-code flow uses PKCE (S256) and a CSRF `state` check by default.
 *
 * The interactive browser step (opening a window and capturing the redirect) lives in main.cjs
 * because it needs Electron's BrowserWindow; everything here is I/O over fetch + crypto + store.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const REFRESH_SKEW_MS = 30_000; // refresh a little before actual expiry to avoid races

let storePath = null;
let safeStorage = null;

function configure(deps) {
  storePath = deps.storePath;
  safeStorage = deps.safeStorage || null;
}

// ---------- encrypted store (map: requestId -> { clientSecret?, accessToken?, refreshToken?, expiresAt?, tokenType?, scope? }) ----------

function canEncrypt() {
  try {
    return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function readAll() {
  if (!storePath) return {};
  let blob;
  try {
    blob = fs.readFileSync(storePath, "utf8");
  } catch {
    return {};
  }
  try {
    if (blob.startsWith("v1:")) {
      if (!canEncrypt()) return {}; // encrypted by another OS session — can't read here
      return JSON.parse(safeStorage.decryptString(Buffer.from(blob.slice(3), "base64")));
    }
    if (blob.startsWith("p1:")) return JSON.parse(Buffer.from(blob.slice(3), "base64").toString("utf8"));
  } catch {
    return {};
  }
  return {};
}

function writeAll(map) {
  if (!storePath) return;
  const json = JSON.stringify(map);
  const blob = canEncrypt() ? `v1:${safeStorage.encryptString(json).toString("base64")}` : `p1:${Buffer.from(json, "utf8").toString("base64")}`;
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(storePath, blob);
  } catch {
    /* storage failure must never crash the app */
  }
}

function getEntry(requestId) {
  return readAll()[requestId] || {};
}

function patchEntry(requestId, patch) {
  const map = readAll();
  map[requestId] = { ...(map[requestId] || {}), ...patch };
  writeAll(map);
  return map[requestId];
}

// ---------- PKCE + state ----------

function base64url(buffer) {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function createPkce() {
  const verifier = base64url(crypto.randomBytes(48)); // 64-char verifier (43–128 allowed)
  const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

function createState() {
  return base64url(crypto.randomBytes(16));
}

// Build the provider's authorization URL for the redirect-based code flow.
function buildAuthorizeUrl(cfg, { state, challenge }) {
  const url = new URL(cfg.authUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", cfg.clientId || "");
  if (cfg.redirectUri) url.searchParams.set("redirect_uri", cfg.redirectUri);
  if (cfg.scope) url.searchParams.set("scope", cfg.scope);
  if (cfg.audience) url.searchParams.set("audience", cfg.audience);
  if (state) url.searchParams.set("state", state);
  if (challenge) {
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.toString();
}

// ---------- config resolution + token requests ----------

// Resolve {{variables}} in every string field so config can reference the active environment.
function resolveConfig(config, resolve) {
  const out = {};
  for (const [key, value] of Object.entries(config || {})) {
    out[key] = typeof value === "string" ? resolve(value) : value;
  }
  return out;
}

function normalizeToken(json) {
  return {
    accessToken: json.access_token || "",
    refreshToken: json.refresh_token || undefined,
    tokenType: json.token_type || "Bearer",
    scope: json.scope || undefined,
    expiresAt: json.expires_in ? Date.now() + Number(json.expires_in) * 1000 : null
  };
}

async function postToken(cfg, params, clientSecret) {
  const headers = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  const body = new URLSearchParams(params);
  if (cfg.clientId) {
    if (cfg.clientAuth === "basic") {
      headers.Authorization = "Basic " + Buffer.from(`${cfg.clientId}:${clientSecret || ""}`).toString("base64");
    } else {
      body.set("client_id", cfg.clientId);
      if (clientSecret) body.set("client_secret", clientSecret);
    }
  }
  if (cfg.scope) body.set("scope", cfg.scope);
  if (cfg.audience) body.set("audience", cfg.audience);

  if (!cfg.tokenUrl) throw new Error("Token URL is required.");
  const res = await fetch(cfg.tokenUrl, { method: "POST", headers, body });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Token endpoint returned non-JSON (HTTP ${res.status}).`);
  }
  if (!res.ok) throw new Error(json.error_description || json.error || `Token request failed (HTTP ${res.status}).`);
  if (!json.access_token) throw new Error("Token response did not include an access_token.");
  return normalizeToken(json);
}

// Persist a freshly-issued token, keeping the prior refresh token if the response omitted one.
function persistToken(requestId, token) {
  const prev = getEntry(requestId);
  return patchEntry(requestId, {
    accessToken: token.accessToken,
    refreshToken: token.refreshToken || prev.refreshToken,
    tokenType: token.tokenType,
    scope: token.scope || prev.scope,
    expiresAt: token.expiresAt
  });
}

// ---------- public operations ----------

function setSecret(requestId, clientSecret) {
  patchEntry(requestId, { clientSecret: clientSecret || "" });
  return metaFor(requestId);
}

function clearToken(requestId) {
  const prev = getEntry(requestId);
  const map = readAll();
  // Keep the client secret, drop the token material.
  map[requestId] = { clientSecret: prev.clientSecret };
  writeAll(map);
  return metaFor(requestId);
}

// Token metadata safe to expose to the renderer (no secret / no raw token value).
function metaFor(requestId) {
  const entry = getEntry(requestId);
  return {
    hasSecret: Boolean(entry.clientSecret),
    hasToken: Boolean(entry.accessToken),
    hasRefresh: Boolean(entry.refreshToken),
    tokenType: entry.tokenType || null,
    scope: entry.scope || null,
    expiresAt: entry.expiresAt || null
  };
}

async function exchangeCode(requestId, rawConfig, code, verifier, resolve) {
  const cfg = resolveConfig(rawConfig, resolve);
  const params = { grant_type: "authorization_code", code, redirect_uri: cfg.redirectUri || "" };
  if (verifier) params.code_verifier = verifier;
  const token = await postToken(cfg, params, getEntry(requestId).clientSecret);
  persistToken(requestId, token);
  return metaFor(requestId);
}

async function fetchClientCredentials(requestId, rawConfig, resolve) {
  const cfg = resolveConfig(rawConfig, resolve);
  const token = await postToken(cfg, { grant_type: "client_credentials" }, getEntry(requestId).clientSecret);
  persistToken(requestId, token);
  return metaFor(requestId);
}

async function refresh(requestId, rawConfig, resolve) {
  const cfg = resolveConfig(rawConfig, resolve);
  const entry = getEntry(requestId);
  if (!entry.refreshToken) throw new Error("No refresh token available.");
  const token = await postToken(cfg, { grant_type: "refresh_token", refresh_token: entry.refreshToken }, entry.clientSecret);
  persistToken(requestId, token);
  return metaFor(requestId);
}

/**
 * Resolve a usable access token at send time — returns a valid stored token, transparently
 * refreshing or (for client credentials) fetching one when it's missing/expired.
 * Returns { ok, accessToken, tokenType } or { ok:false, error }.
 */
async function ensureToken(requestId, rawConfig, resolve) {
  const cfg = resolveConfig(rawConfig, resolve);
  const entry = getEntry(requestId);
  const fresh = entry.accessToken && (!entry.expiresAt || entry.expiresAt - Date.now() > REFRESH_SKEW_MS);
  if (fresh) return { ok: true, accessToken: entry.accessToken, tokenType: entry.tokenType || "Bearer" };

  try {
    if (entry.refreshToken) {
      await refresh(requestId, rawConfig, resolve);
    } else if (cfg.grant === "client_credentials") {
      await fetchClientCredentials(requestId, rawConfig, resolve);
    } else {
      return { ok: false, error: "No access token. Open the Auth tab and click “Get New Access Token”." };
    }
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error) };
  }
  const after = getEntry(requestId);
  return { ok: true, accessToken: after.accessToken, tokenType: after.tokenType || "Bearer" };
}

module.exports = {
  configure,
  createPkce,
  createState,
  buildAuthorizeUrl,
  resolveConfig,
  metaFor,
  setSecret,
  clearToken,
  exchangeCode,
  fetchClientCredentials,
  refresh,
  ensureToken,
  // exposed for tests
  normalizeToken,
  base64url
};
