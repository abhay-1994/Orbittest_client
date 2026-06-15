const crypto = require("node:crypto");
const { migrateRequest } = require("./workspace-schema.cjs");

// Pure import/export transforms (no I/O): Postman v2.1 → Orbittest collection, and the
// deterministic serialization used by the git-friendly export. The dialog-driven file I/O
// that calls these stays in main.cjs.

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
        auth.addTo = req.auth.apikey?.find?.((entry) => entry.key === "in")?.value === "query" ? "query" : "header";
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
    requests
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
  return (name || "untitled").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "-").toLowerCase().slice(0, 80);
}

module.exports = { rowsFromObject, importPostmanCollection, stableStringify, safeFileName };
