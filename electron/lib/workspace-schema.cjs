const path = require("node:path");

// Workspace schema: shape validation, request/workspace migration, and the starter
// workspace. Path-dependent fields are passed in (workspaceFile) rather than read from
// main.cjs module state, so these stay pure and relocatable.

// Seed value for a migrated request's per-request timeout (ms); mirrors the engine default.
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

function looksLikeWorkspace(json) {
  return Boolean(json) && typeof json === "object" && Array.isArray(json.collections);
}

function defaultAuth() {
  return { type: "none", addTo: "header" };
}

function migrateRequest(request) {
  return {
    bodyType: request.body ? "json" : "none",
    formRows: [],
    auth: defaultAuth(),
    folder: "",
    preRequestScript: "",
    testScript: "",
    graphql: { query: "", variables: "" },
    settings: { timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS, followRedirects: true, insecureTLS: false },
    ...request
  };
}

function migrateWorkspace(workspace, workspaceFile) {
  workspace.version = 2;
  workspace.workspacePath = path.dirname(workspaceFile);
  workspace.workspaceFile = workspaceFile;
  workspace.globals = workspace.globals || [];
  workspace.collections = (workspace.collections || []).map((collection) => ({
    ...collection,
    variables: collection.variables || [],
    requests: (collection.requests || []).map(migrateRequest)
  }));
  workspace.environments = workspace.environments || [];
  workspace.history = workspace.history || [];
  workspace.pulsars = workspace.pulsars || [];
  delete workspace.ghost;
  return workspace;
}

function createStarterWorkspace(workspaceFile) {
  const now = new Date().toISOString();
  const starterRequest = (id, name, method, url, folder, extra = {}) =>
    migrateRequest({
      id,
      name,
      method,
      url,
      folder,
      headers: [{ id: `${id}-h-accept`, key: "Accept", value: "application/json", enabled: true }],
      query: [],
      bodyType: "none",
      body: "",
      formRows: [],
      auth: defaultAuth(),
      ...extra
    });
  return {
    version: 2,
    workspacePath: path.dirname(workspaceFile),
    workspaceFile: workspaceFile,
    activeEnvironmentId: "env-dev",
    globals: [
      { id: "g-api-version", key: "apiVersion", value: "v1", secret: false },
      { id: "g-user-agent", key: "userAgent", value: "Orbittest_Client/1.0", secret: false }
    ],
    collections: [
      {
        id: "col-starter",
        name: "Orbit CRM API",
        variables: [
          { id: "cv-resource", key: "resource", value: "users", secret: false },
          { id: "cv-default-limit", key: "defaultLimit", value: "20", secret: false }
        ],
        requests: [
          starterRequest("req-login", "Login", "POST", "{{baseUrl}}/posts", "Authentication", {
            bodyType: "json",
            body: JSON.stringify({ email: "jane.cooper@orbitcrm.test", password: "{{password}}" }, null, 2),
            testScript:
              'ot.test("login succeeds", () => {\n  ot.expect(ot.response.status).toBeLessThan(300);\n});'
          }),
          starterRequest("req-logout", "Logout", "POST", "{{baseUrl}}/posts", "Authentication"),
          starterRequest("req-list-users", "List Users", "GET", "{{baseUrl}}/users", "Users", {
            query: [
              { id: "q-page", key: "page", value: "1", enabled: true, description: "Page number" },
              { id: "q-limit", key: "limit", value: "20", enabled: true, description: "Items per page" }
            ],
            testScript:
              'ot.test("status is 200", () => {\n  ot.expect(ot.response.status).toBe(200);\n});\not.test("responds fast", () => {\n  ot.expect(ot.response.durationMs).toBeLessThan(2000);\n});'
          }),
          starterRequest("req-get-user", "Get User", "GET", "{{baseUrl}}/users/1", "Users"),
          starterRequest("req-create-user", "Create User", "POST", "{{baseUrl}}/users", "Users", {
            bodyType: "json",
            body: JSON.stringify(
              { name: "Jane Cooper", email: "jane.cooper@orbitcrm.test", role: "admin" },
              null,
              2
            )
          }),
          starterRequest("req-update-user", "Update User", "PUT", "{{baseUrl}}/users/1", "Users", {
            bodyType: "json",
            body: JSON.stringify({ name: "Jane Cooper", role: "admin" }, null, 2)
          }),
          starterRequest("req-delete-user", "Delete User", "DELETE", "{{baseUrl}}/users/1", "Users")
        ]
      }
    ],
    environments: [
      {
        id: "env-dev",
        name: "Dev",
        variables: [
          {
            id: "dev-base-url",
            key: "baseUrl",
            value: "https://jsonplaceholder.typicode.com",
            secret: false
          },
          { id: "dev-password", key: "password", value: "dev-demo", secret: true }
        ]
      },
      {
        id: "env-qa",
        name: "QA",
        variables: [
          {
            id: "qa-base-url",
            key: "baseUrl",
            value: "https://qa.jsonplaceholder.typicode.com",
            secret: false
          },
          { id: "qa-password", key: "password", value: "qa-demo", secret: true }
        ]
      },
      {
        id: "env-prod",
        name: "Production",
        variables: [
          { id: "prod-base-url", key: "baseUrl", value: "https://api.orbitcrm.test", secret: false },
          { id: "prod-password", key: "password", value: "", secret: true }
        ]
      }
    ],
    pulsars: [],
    history: [],
    createdAt: now,
    updatedAt: now
  };
}

module.exports = {
  looksLikeWorkspace,
  defaultAuth,
  migrateRequest,
  migrateWorkspace,
  createStarterWorkspace
};
