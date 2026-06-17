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
  io: {
    exportWorkspace: () => ipcRenderer.invoke("io:exportWorkspace"),
    exportGit: () => ipcRenderer.invoke("io:exportGit"),
    importCollection: () => ipcRenderer.invoke("io:importCollection"),
    openReport: (html) => ipcRenderer.invoke("io:openReport", html),
    saveReport: (format, content) => ipcRenderer.invoke("io:saveReport", { format, content }),
    pickDataFile: () => ipcRenderer.invoke("io:pickDataFile"),
    readDataFile: (file) => ipcRenderer.invoke("io:readDataFile", file)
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
