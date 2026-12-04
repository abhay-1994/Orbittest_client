const crypto = require("node:crypto");
const { migrateRequest } = require("./workspace-schema.cjs");

// Pure import/export transforms (no I/O): Postman v2.1 → Orbittest collection, and the
// deterministic serialization used by the git-friendly export. The dialog-driven file I/O
// that calls these stays in main.cjs.

// Blank the value of any variable row flagged `secret` so credentials never leave the machine
// via an export or git push. The key is kept (so the consumer knows the var exists, empty).
function redactSecretRows(rows) {
  return (rows || []).map((row) => (row.secret ? { ...row, value: "" } : row));
}

function rowsFromObject(entries) {
  return (entries || []).map((entry) => ({
    id: crypto.randomUUID(),
    key: entry.key || "",
    value: String(entry.value ?? ""),
    enabled: entry.disabled ? false : true
  }));
}

function importPostmanCollection(json) {
  const requests = [];
  const walk = (items, folder = "") => {
    for (const item of items || []) {
      if (item.item) {
        walk(item.item, folder ? `${folder} / ${item.name || ""}` : item.name || "");
        continue;
      }
      const req = item.request;
      if (!req) continue;
      const rawUrl = typeof req.url === "string" ? req.url : req.url?.raw || "";
      const query = typeof req.url === "object" ? rowsFromObject(req.url?.query) : [];
      let bodyType = "none";
      let body = "";
      let formRows = [];
      if (req.body?.mode === "raw") {
        body = req.body.raw || "";
        bodyType = req.body.options?.raw?.language === "json" || /^\s*[[{]/.test(body) ? "json" : "text";
      } else if (req.body?.mode === "urlencoded") {
        bodyType = "form";
        formRows = rowsFromObject(req.body.urlencoded);
      }
      const auth = { type: "none", addTo: "header" };
      if (req.auth?.type === "bearer") {
        auth.type = "bearer";
        auth.token = req.auth.bearer?.find?.((entry) => entry.key === "token")?.value || "";
      } else if (req.auth?.type === "basic") {
        auth.type = "basic";
        auth.username = req.auth.basic?.find?.((entry) => entry.key === "username")?.value || "";
        auth.password = req.auth.basic?.find?.((entry) => entry.key === "password")?.value || "";
      } else if (req.auth?.type === "apikey") {
        auth.type = "apikey";
        auth.key = req.auth.apikey?.find?.((entry) => entry.key === "key")?.value || "";
        auth.value = req.auth.apikey?.find?.((entry) => entry.key === "value")?.value || "";
        auth.addTo =
          req.auth.apikey?.find?.((entry) => entry.key === "in")?.value === "query" ? "query" : "header";
      }
      requests.push(
        migrateRequest({
          id: crypto.randomUUID(),
          name: item.name || "Imported request",
          method: (req.method || "GET").toUpperCase(),
          url: rawUrl.split("?")[0],
          folder,
          headers: rowsFromObject(req.header),
          query,
          bodyType,
          body,
          formRows,
          auth
        })
      );
    }
  };
  walk(json.item);
  return {
    id: crypto.randomUUID(),
    name: json.info?.name || "Imported collection",
    // Collection-scoped variables (Postman's top-level `variable`) — kept so {{vars}} resolve.
    variables: rowsFromObject(json.variable),
    requests
  };
}

/** Convert a Postman environment export (`values` + `_postman_variable_scope:"environment"`) into
 *  an Orbittest environment. Returns null when the JSON isn't a Postman environment. */
function environmentFromPostman(json) {
  if (!json || typeof json !== "object") return null;
  const looksEnv =
    json._postman_variable_scope === "environment" ||
    (Array.isArray(json.values) && typeof json.name === "string" && !json.item);
  if (!looksEnv || !Array.isArray(json.values)) return null;
  return {
    id: json.id || crypto.randomUUID(),
    name: json.name || "Imported environment",
    variables: json.values.map((v) => ({
      id: crypto.randomUUID(),
      key: v.key,
      value: String(v.value ?? ""),
      enabled: v.enabled !== false
    }))
  };
}

// ----- export: Orbittest collection → interoperable v2.1 collection -----

function headerArray(rows) {
  return (rows || [])
    .filter((row) => row.key)
    .map((row) => ({
      key: row.key,
      value: row.value ?? "",
      ...(row.enabled === false ? { disabled: true } : {}),
      ...(row.description ? { description: row.description } : {})
    }));
}

function urlObject(request) {
  const raw = request.url || "";
  const query = headerArray(request.query);
  const obj = { raw };
  try {
    // Derive host/path so other tools can parse the URL structurally, not just the raw string.
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    obj.protocol = u.protocol.replace(":", "");
    obj.host = u.hostname.split(".");
    obj.path = u.pathname.split("/").filter(Boolean);
  } catch {
    /* leave raw-only when the URL still contains unresolved {{vars}} */
  }
  if (query.length) obj.query = query;
  return obj;
}

function bodyObject(request) {
  switch (request.bodyType) {
    case "json":
      return { mode: "raw", raw: request.body || "", options: { raw: { language: "json" } } };
    case "text":
      return { mode: "raw", raw: request.body || "", options: { raw: { language: "text" } } };
    case "form":
      return { mode: "urlencoded", urlencoded: headerArray(request.formRows) };
    case "graphql":
      return {
        mode: "graphql",
        graphql: { query: request.graphql?.query || "", variables: request.graphql?.variables || "" }
      };
    case "multipart":
      return {
        mode: "formdata",
        formdata: (request.formData || [])
          .filter((row) => row.key)
          .map((row) =>
            row.kind === "file"
              ? {
                  key: row.key,
                  type: "file",
                  src: row.filePath || "",
                  ...(row.enabled === false ? { disabled: true } : {})
                }
              : {
                  key: row.key,
                  value: row.value ?? "",
                  type: "text",
                  ...(row.enabled === false ? { disabled: true } : {})
                }
          )
      };
    default:
      return undefined;
  }
}

function authObject(auth) {
  if (!auth || auth.type === "none") return undefined;
  if (auth.type === "bearer")
    return { type: "bearer", bearer: [{ key: "token", value: auth.token || "", type: "string" }] };
  if (auth.type === "basic")
    return {
      type: "basic",
      basic: [
        { key: "username", value: auth.username || "", type: "string" },
        { key: "password", value: auth.password || "", type: "string" }
      ]
    };
  if (auth.type === "apikey")
    return {
      type: "apikey",
      apikey: [
        { key: "key", value: auth.key || "", type: "string" },
        { key: "value", value: auth.value || "", type: "string" },
        { key: "in", value: auth.addTo === "query" ? "query" : "header", type: "string" }
      ]
    };
  return undefined; // oauth2 secrets are never serialized into the workspace, so skip
}

function eventArray(request) {
  const events = [];
  const lines = (script) => String(script).split("\n");
  if (request.preRequestScript?.trim())
    events.push({
      listen: "prerequest",
      script: { type: "text/javascript", exec: lines(request.preRequestScript) }
    });
  if (request.testScript?.trim())
    events.push({ listen: "test", script: { type: "text/javascript", exec: lines(request.testScript) } });
  return events;
}

function requestItem(request) {
  const item = { name: request.name || "Request" };
  const events = eventArray(request);
  if (events.length) item.event = events;
  const req = {
    method: (request.method || "GET").toUpperCase(),
    header: headerArray(request.headers),
    url: urlObject(request)
  };
  const body = bodyObject(request);
  if (body) req.body = body;
  const auth = authObject(request.auth);
  if (auth) req.auth = auth;
  item.request = req;
  return item;
}

/**
 * Convert an Orbittest collection to a v2.1 collection document. Requests grouped under a
 * `folder` (the importer joins nested folder names with " / ") are rebuilt into nested
 * folder items so the export round-trips. Collection variables are emitted as `variable`.
 */
function collectionToV21(collection, makeId = () => crypto.randomUUID()) {
  const root = [];
  // folderPath -> { children item array }, built lazily so order follows first appearance.
  const folderItems = new Map();
  const ensureFolder = (pathString) => {
    if (!pathString) return root;
    if (folderItems.has(pathString)) return folderItems.get(pathString).item;
    const segments = pathString.split(" / ");
    const name = segments[segments.length - 1];
    const parentPath = segments.slice(0, -1).join(" / ");
    const parent = ensureFolder(parentPath);
    const folder = { name, item: [] };
    folderItems.set(pathString, folder);
    parent.push(folder);
    return folder.item;
  };

  for (const request of collection.requests || []) {
    const target = ensureFolder((request.folder || "").trim());
    target.push(requestItem(request));
  }

  return {
    info: {
      _postman_id: makeId(),
      name: collection.name || "Collection",
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
    },
    item: root,
    ...(collection.variables?.length
      ? {
          variable: redactSecretRows(collection.variables)
            .filter((row) => row.key)
            .map((row) => ({ key: row.key, value: row.value ?? "" }))
        }
      : {})
  };
}

// Deterministic JSON: keys sorted recursively so diffs stay minimal across exports.
function stableStringify(value) {
  const sort = (input) => {
    if (Array.isArray(input)) return input.map(sort);
    if (input && typeof input === "object") {
      return Object.keys(input)
        .sort()
        .reduce((acc, key) => {
          acc[key] = sort(input[key]);
          return acc;
        }, {});
    }
    return input;
  };
  return JSON.stringify(sort(value), null, 2) + "\n";
}

function safeFileName(name) {
  return (name || "untitled")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 80);
}

const GIT_README =
  "# Orbittest workspace\n\nGit-friendly snapshot of an Orbittest_Client workspace. Each collection is a file in " +
  "`collections/`; environments and global variables are shared files. Request history is " +
  "intentionally excluded so the repository stays small and free of run-specific data.\n";

const GIT_IGNORE = "# Orbittest workspace\n*.tmp\n.DS_Store\n";

// Map each collection to its (de-duplicated) file path, in workspace order. The single source of
// truth for collection filenames — used by both buildGitTree and collectionPathById so a
// per-collection push targets exactly the file buildGitTree writes.
function collectionFileEntries(workspace) {
  const usedNames = new Map();
  const entries = [];
  for (const collection of workspace.collections || []) {
    let name = `${safeFileName(collection.name)}.json`;
    const count = usedNames.get(name) || 0;
    usedNames.set(name, count + 1);
    if (count) name = name.replace(/\.json$/, `-${count + 1}.json`);
    entries.push({ collection, file: `collections/${name}` });
  }
  return entries;
}

/** The repo-relative path of a single collection's file, or null if not found. */
function collectionPathById(workspace, collectionId) {
  return collectionFileEntries(workspace).find((entry) => entry.collection.id === collectionId)?.file || null;
}

/**
 * Build the git-friendly file tree for a workspace as an ordered list of
 * `{ path, content }` entries (no I/O). Shared by the folder export and the GitHub sync so both
 * produce byte-identical, stably-ordered, history-free output that diffs and merges cleanly.
 */
function buildGitTree(workspace) {
  const files = [];
  const index = [];
  for (const { collection, file } of collectionFileEntries(workspace)) {
    index.push({ name: collection.name, file });
    // Secret variable values are stripped before they ever reach disk/git.
    files.push({
      path: file,
      content: stableStringify({ ...collection, variables: redactSecretRows(collection.variables) })
    });
  }
  // Sort collection files by path so the on-disk order is deterministic regardless of input order.
  files.sort((a, b) => a.path.localeCompare(b.path));

  const environments = (workspace.environments || []).map((env) => ({
    ...env,
    variables: redactSecretRows(env.variables)
  }));
  files.push({ path: "environments.json", content: stableStringify(environments) });
  files.push({ path: "globals.json", content: stableStringify(redactSecretRows(workspace.globals)) });
  files.push({
    path: "orbittest.json",
    content: stableStringify({
      version: workspace.version,
      activeEnvironmentId: workspace.activeEnvironmentId,
      collections: index
    })
  });
  files.push({ path: "README.md", content: GIT_README });
  files.push({ path: ".gitignore", content: GIT_IGNORE });
  return files;
}

module.exports = {
  redactSecretRows,
  rowsFromObject,
  importPostmanCollection,
  environmentFromPostman,
  collectionToV21,
  stableStringify,
  safeFileName,
  buildGitTree,
  collectionPathById
};
