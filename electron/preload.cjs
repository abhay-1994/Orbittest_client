const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("orbit", {
  workspace: {
    load: () => ipcRenderer.invoke("workspace:load"),
    save: (workspace) => ipcRenderer.invoke("workspace:save", workspace),
    clearHistory: (requestId) => ipcRenderer.invoke("workspace:clearHistory", requestId),
    info: () => ipcRenderer.invoke("workspace:info"),
    openFile: () => ipcRenderer.invoke("workspace:openFile"),
    create: () => ipcRenderer.invoke("workspace:create"),
    switch: (file) => ipcRenderer.invoke("workspace:switch", file)
  },
  api: {
    send: (sendId, request, environment) => ipcRenderer.invoke("api:send", sendId, request, environment),
    cancel: (sendId) => ipcRenderer.invoke("api:cancel", sendId)
  },
  ghost: {
    start: (routes) => ipcRenderer.invoke("ghost:start", routes),
    stop: () => ipcRenderer.invoke("ghost:stop"),
    status: () => ipcRenderer.invoke("ghost:status"),
    openDashboard: () => ipcRenderer.invoke("ghost:openDashboard")
  },
  beacon: {
    start: (options) => ipcRenderer.invoke("beacon:start", options),
    stop: () => ipcRenderer.invoke("beacon:stop"),
    status: () => ipcRenderer.invoke("beacon:status"),
    list: (sinceSeq) => ipcRenderer.invoke("beacon:list", sinceSeq),
    detail: (id) => ipcRenderer.invoke("beacon:detail", id),
    clear: () => ipcRenderer.invoke("beacon:clear"),
    setDecrypt: (on) => ipcRenderer.invoke("beacon:setDecrypt", on),
    setVerifyUpstream: (on) => ipcRenderer.invoke("beacon:setVerifyUpstream", on),
    setBodyCap: (bytes) => ipcRenderer.invoke("beacon:setBodyCap", bytes),
    setDecryptHosts: (list) => ipcRenderer.invoke("beacon:setDecryptHosts", list),
    caStatus: () => ipcRenderer.invoke("beacon:caStatus"),
    caInstall: () => ipcRenderer.invoke("beacon:caInstall"),
    caRemove: () => ipcRenderer.invoke("beacon:caRemove"),
    caExport: () => ipcRenderer.invoke("beacon:caExport"),
    exportHar: () => ipcRenderer.invoke("beacon:exportHar"),
    onExpired: (callback) => {
      const listener = () => callback();
      ipcRenderer.on("beacon:expired", listener);
      return () => ipcRenderer.removeListener("beacon:expired", listener);
    }
  },
  pulsar: {
    append: (pulsarId, run) => ipcRenderer.invoke("pulsar:append", pulsarId, run),
    history: (pulsarId, limit) => ipcRenderer.invoke("pulsar:history", pulsarId, limit),
    clear: (pulsarId) => ipcRenderer.invoke("pulsar:clear", pulsarId),
    notify: (payload) => ipcRenderer.invoke("pulsar:notify", payload),
    webhook: (url, text) => ipcRenderer.invoke("pulsar:webhook", url, text),
    onFocus: (callback) => {
      const listener = (_event, pulsarId) => callback(pulsarId);
      ipcRenderer.on("pulsar:focus", listener);
      return () => ipcRenderer.removeListener("pulsar:focus", listener);
    }
  },
  io: {
    exportWorkspace: () => ipcRenderer.invoke("io:exportWorkspace"),
    exportVariables: (payload) => ipcRenderer.invoke("io:exportVariables", payload),
    exportCollection: (collectionId) => ipcRenderer.invoke("io:exportCollection", collectionId),
    exportGit: () => ipcRenderer.invoke("io:exportGit"),
    importCollection: () => ipcRenderer.invoke("io:importCollection"),
    importCollectionUrl: (url) => ipcRenderer.invoke("io:importCollectionUrl", url),
    importCollectionGit: (opts) => ipcRenderer.invoke("io:importCollectionGit", opts),
    openReport: (html) => ipcRenderer.invoke("io:openReport", html),
    saveReport: (format, content) => ipcRenderer.invoke("io:saveReport", { format, content }),
    pickDataFile: () => ipcRenderer.invoke("io:pickDataFile"),
    readDataFile: (file) => ipcRenderer.invoke("io:readDataFile", file)
  },
  git: {
    status: (config) => ipcRenderer.invoke("git:status", config),
    stage: (config, paths) => ipcRenderer.invoke("git:stage", config, paths),
    unstage: (config, paths) => ipcRenderer.invoke("git:unstage", config, paths),
    stageAll: (config) => ipcRenderer.invoke("git:stageAll", config),
    unstageAll: (config) => ipcRenderer.invoke("git:unstageAll", config),
    commit: (config) => ipcRenderer.invoke("git:commit", config),
    push: (config) => ipcRenderer.invoke("git:push", config),
    commitAndPush: (config) => ipcRenderer.invoke("git:commitAndPush", config),
    commitAndPushCollection: (config, collectionId, includeShared) =>
      ipcRenderer.invoke("git:commitAndPushCollection", config, collectionId, includeShared),
    history: (config) => ipcRenderer.invoke("git:history", config),
    diffFile: (config, filepath) => ipcRenderer.invoke("git:diffFile", config, filepath),
    setToken: (token) => ipcRenderer.invoke("git:setToken", token),
    clearToken: () => ipcRenderer.invoke("git:clearToken"),
    hasToken: () => ipcRenderer.invoke("git:hasToken")
  },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (settings) => ipcRenderer.invoke("settings:set", settings)
  },
  window: {
    setTitleBarOverlay: (overlay) => ipcRenderer.invoke("window:setTitleBarOverlay", overlay)
  },
  app: {
    info: () => ipcRenderer.invoke("app:info"),
    openWorkspaceFolder: () => ipcRenderer.invoke("app:openWorkspaceFolder"),
    pickFile: (title) => ipcRenderer.invoke("app:pickFile", title),
    logo: () => ipcRenderer.invoke("app:logo")
  },
  perf: {
    metrics: () => ipcRenderer.invoke("perf:metrics"),
    ping: (target) => ipcRenderer.invoke("perf:ping", target)
  },
  license: {
    state: () => ipcRenderer.invoke("license:state"),
    activate: (key) => ipcRenderer.invoke("license:activate", key),
    deactivate: () => ipcRenderer.invoke("license:deactivate")
  },
  updates: {
    check: () => ipcRenderer.invoke("updates:check"),
    install: () => ipcRenderer.invoke("updates:install"),
    onStatus: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("update:status", listener);
      return () => ipcRenderer.removeListener("update:status", listener);
    }
  },
  oauth: {
    meta: (requestId) => ipcRenderer.invoke("oauth:meta", requestId),
    setSecret: (requestId, secret) => ipcRenderer.invoke("oauth:setSecret", requestId, secret),
    clearToken: (requestId) => ipcRenderer.invoke("oauth:clearToken", requestId),
    authorize: (requestId, config, environment) => ipcRenderer.invoke("oauth:authorize", requestId, config, environment),
    fetchToken: (requestId, config, environment) => ipcRenderer.invoke("oauth:fetchToken", requestId, config, environment)
  }
});
