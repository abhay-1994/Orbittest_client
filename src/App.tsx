import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Download,
  Loader2,
  MoreHorizontal,
  PlaneTakeoff,
  Save,
  Send,
  Settings,
  Square,
  X
} from "lucide-react";
import type {
  ApiRequest,
  AppInfo,
  Collection,
  GhostLatencyMode,
  GhostRoute,
  GhostState,
  GitConfig,
  HistoryItem,
  Workspace,
  WorkspaceInfo,
  WorkspaceSwitchResult
} from "./vite-env";
import { ActivityBar, type ActivityItemId } from "./components/ActivityBar";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { TabStrip, type OpenTab } from "./components/TabStrip";
import { RequestEditor } from "./components/RequestEditor";
import { ResponsePanel, type ResponseTab } from "./components/ResponsePanel";
import { CodePanel } from "./components/CodePanel";
import { InsightsPanel } from "./components/InsightsPanel";
import { StatusBar } from "./components/StatusBar";
import { CommandPalette } from "./components/CommandPalette";
import { HistoryOverlay } from "./components/HistoryOverlay";
import { VariablesModal } from "./components/VariablesModal";
import { SettingsModal } from "./components/SettingsModal";
import { RunnerModal, type RunnerEntry, type RunnerState } from "./components/RunnerModal";
import { RunSetupModal, type RunSetupResult } from "./components/RunSetupModal";
import type { DatasetRow } from "./lib/dataset";
import { DriftReportModal } from "./components/DriftReportModal";
import { GitPage } from "./components/GitPage";
import { BeaconPage } from "./components/BeaconPage";
import { PulsarPage } from "./components/PulsarPage";
import { SurgePage } from "./components/SurgePage";
import { PerformancePage } from "./components/PerformancePage";
import { TerminalDrawer } from "./components/TerminalDrawer";
import { usePulsar } from "./lib/usePulsar";
import { UpdateModal } from "./components/UpdateModal";
import { useUpdates } from "./lib/useUpdates";
import type { BeaconDetail, Pulsar } from "./vite-env";
import { CurlImportModal } from "./components/CurlImportModal";
import { ImportCollectionModal, type ImportMode } from "./components/ImportCollectionModal";
import { freshRequest, id, methodClass } from "./lib/model";
import { saveResponseToFile } from "./lib/download";
import { resolveRequest } from "./lib/codegen";
import { analyzePreflight } from "./lib/preflight";
import { PreflightPanel } from "./components/PreflightPanel";
import {
  emptyWrites,
  flattenWrites,
  overlayEnvironment,
  runPreRequestScript,
  runTestScript,
  secretKeysFor,
  type PersistScope,
  type ScopedWrites,
  type TestResult
} from "./lib/tests";
import { effectiveEnvironment, upsertVariables } from "./lib/variables";
import { auditUnflaggedSecrets, formatSecretAudit, type SecretAuditScope } from "./lib/variable-audit";
import { confirmDialog } from "./lib/confirm";
import { moveRequest, type MoveTarget } from "./lib/move-request";
import { collectVariables } from "./lib/variable-scan";
import { templatizeCapture } from "./lib/templatize";
import { VariableField, type QuickVariableScope, type QuickVariableTarget } from "./components/VariableField";
import { useResizable } from "./lib/useResizable";
import { useToast } from "./lib/useToast";
import { useAppSettings } from "./lib/useAppSettings";
import { useConsole } from "./lib/console-log";
import { ConsolePanel } from "./components/ConsolePanel";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/** Options for a (possibly data-driven) collection run. No rows / iterations≤1 == legacy single run. */
type RunOptions = {
  rows?: DatasetRow[];
  iterations?: number;
  delayMs?: number;
  stopOnFailure?: boolean;
  /** Ordered request ids to run (subset + order); undefined = all in natural order. */
  requestIds?: string[];
  /** Persist captured variables after the run (default true). */
  keepVariables?: boolean;
  /** Keep response/request bodies on entries for the report (default true). */
  saveResponses?: boolean;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [wsInfo, setWsInfo] = useState<WorkspaceInfo>({ file: "", defaultFile: "", recent: [] });
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [activeRequestId, setActiveRequestId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, ApiRequest>>({});
  const [responses, setResponses] = useState<Record<string, HistoryItem | null>>({});
  const [testResults, setTestResults] = useState<Record<string, TestResult[]>>({});
  const [responseTabs, setResponseTabs] = useState<Record<string, ResponseTab>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sendingRequestId, setSendingRequestId] = useState("");
  const [ghost, setGhost] = useState<GhostState>({ running: false, port: null });
  const [ghostBusy, setGhostBusy] = useState(false);
  // How Ghost simulates response latency: "off" = instant, "real" = the recorded response time,
  // "slow" = recorded time + 2s (to exercise loading/timeout states).
  const [ghostLatency, setGhostLatency] = useState<GhostLatencyMode>("real");
  // Extra Ghost routes promoted straight from Beacon captures (not derived from saved-request
  // history). Kept here so they survive across Ghost restarts/latency changes.
  const [capturedGhostRoutes, setCapturedGhostRoutes] = useState<GhostRoute[]>([]);
  const [beaconRunning, setBeaconRunning] = useState(false);
  const [surgeRunning, setSurgeRunning] = useState(false);
  const [filter, setFilter] = useState("");
  const [activity, setActivity] = useState<ActivityItemId>("collections");
  const [insightsVisible, setInsightsVisible] = useState(true);
  const [codeCollapsed, setCodeCollapsed] = useState(false);
  const [showEnvModal, setShowEnvModal] = useState(false);
  const [varsTab, setVarsTab] = useState<"globals" | "environments" | "collections">("environments");
  const [showSettings, setShowSettings] = useState(false);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [runner, setRunner] = useState<RunnerState | null>(null);
  const runnerBusy = useRef(false);
  const lastRun = useRef<{ collectionId: string; folder?: string; options?: RunOptions } | null>(null);
  const [runSetup, setRunSetup] = useState<{ collectionId: string; folder?: string } | null>(null);
  const [showDriftReport, setShowDriftReport] = useState(false);
  const [showCurlModal, setShowCurlModal] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSendMenu, setShowSendMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showPreflight, setShowPreflight] = useState(false);
  const { toast, notify } = useToast();
  const { settings, updateSettings } = useAppSettings();
  const { entries: consoleEntries, pushLog, clearConsole } = useConsole();
  const [consoleOpen, setConsoleOpen] = useState(false);
  // The integrated terminal opens as a bottom drawer, exactly like the Console. The two
  // share the same spot above the status bar, so opening one closes the other.
  const [terminalOpen, setTerminalOpen] = useState(false);
  const toggleTerminal = useCallback(() => {
    setTerminalOpen((value) => !value);
    setConsoleOpen(false);
  }, []);
  const toggleConsole = useCallback(() => {
    setConsoleOpen((value) => !value);
    setTerminalOpen(false);
  }, []);
  const { status: updateStatus, check: checkUpdate, install: installUpdate } = useUpdates();
  const manualCheck = useRef(false);
  // Tier-1 monitor scheduler — runs while the app is open, regardless of the active view.
  const pulsarRuntime = usePulsar(workspace);
  // Collection import (URL / GitHub / Git repo) modal.
  const [importModal, setImportModal] = useState<ImportMode | null>(null);
  const [hasGitToken, setHasGitToken] = useState(false);
  useEffect(() => {
    void window.orbit.git.hasToken().then(setHasGitToken);
  }, [importModal]);
  // Clicking a Pulsar desktop notification focuses the app and jumps to that monitor.
  const [pulsarFocus, setPulsarFocus] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    return window.orbit.pulsar.onFocus((pulsarId) => {
      setActivity("pulsar");
      setPulsarFocus({ id: pulsarId, n: Date.now() });
    });
  }, []);
  const [showUpdate, setShowUpdate] = useState(false);
  const updateSeen = useRef("");

  // Surface a new version once automatically (per version), then leave the title-bar button as the
  // persistent affordance so the prompt never nags.
  useEffect(() => {
    if (!updateStatus) return;
    if (updateStatus.state === "available" || updateStatus.state === "downloaded") {
      const key = updateStatus.version || updateStatus.state;
      if (updateSeen.current !== key) {
        updateSeen.current = key;
        setShowUpdate(true);
      }
    }
    // Feedback for a manual "Check for updates" click (the async result arrives as a status event).
    if (manualCheck.current) {
      if (updateStatus.state === "none") {
        notify("You're on the latest version.", "success");
        manualCheck.current = false;
      } else if (updateStatus.state === "downloaded" || updateStatus.state === "available") {
        manualCheck.current = false; // the modal/button takes over from here
      } else if (updateStatus.state === "error") {
        notify(updateStatus.message || "Couldn't check for updates.", "error");
        manualCheck.current = false;
      }
    }
  }, [updateStatus, notify]);

  // Title-bar "Check for updates" button: trigger a check; the streamed status drives the rest.
  const handleCheckUpdate = useCallback(async () => {
    manualCheck.current = true;
    const result = await checkUpdate();
    if (!result.ok) {
      manualCheck.current = false;
      if (result.reason === "unsupported") notify("Updates are only available in the installed app.", "info");
      else notify(result.message || "Couldn't check for updates.", "error");
    }
  }, [checkUpdate, notify]);

  // ---------- bootstrap / workspace switching ----------

  const applyWorkspace = useCallback((data: Workspace) => {
    setWorkspace(data);
    setTestResults({});
    setResponseTabs({});
    const firstRequest = data.collections[0]?.requests[0];
    if (firstRequest) {
      setOpenTabIds([firstRequest.id]);
      setActiveRequestId(firstRequest.id);
      setDrafts({ [firstRequest.id]: structuredClone(firstRequest) });
      setResponses({
        [firstRequest.id]: data.history.find((item) => item.requestId === firstRequest.id) || null
      });
    } else {
      setOpenTabIds([]);
      setActiveRequestId("");
      setDrafts({});
      setResponses({});
    }
  }, []);

  useEffect(() => {
    window.orbit.workspace.load().then(applyWorkspace);
    window.orbit.workspace.info().then(setWsInfo);
    window.orbit.ghost.status().then(setGhost);
    window.orbit.beacon.status().then((state) => setBeaconRunning(state.running));
    window.orbit.app.info().then(setAppInfo);
  }, [applyWorkspace]);

  const handleWorkspaceSwitch = useCallback(
    (result: WorkspaceSwitchResult) => {
      if ("canceled" in result && result.canceled) return;
      if (!result.ok) {
        notify(result.error || "Could not open workspace.", "error");
        return;
      }
      applyWorkspace(result.workspace);
      setWsInfo((prev) => ({ ...prev, file: result.file, recent: result.recent }));
      notify(`Workspace loaded: ${result.file}`, "success");
    },
    [applyWorkspace, notify]
  );

  // ---------- resizable layout ----------

  const [sidebarW, dragSidebar] = useResizable({
    key: "sidebar",
    initial: 264,
    min: 190,
    max: 440,
    axis: "x"
  });
  const [insightsW, dragInsights] = useResizable({
    key: "insights",
    initial: 304,
    min: 250,
    max: 470,
    axis: "x",
    invert: true
  });
  const [editorH, dragEditor] = useResizable({ key: "editor", initial: 168, min: 88, max: 440, axis: "y" });
  const [codeH, dragCode] = useResizable({
    key: "code",
    initial: 188,
    min: 110,
    max: 400,
    axis: "y",
    invert: true
  });

  // Keep ghost stats (hit counts) fresh while it is running.
  useEffect(() => {
    if (!ghost.running) return;
    const timer = window.setInterval(() => window.orbit.ghost.status().then(setGhost), 4000);
    return () => window.clearInterval(timer);
  }, [ghost.running]);

  // Keep the Beacon activity-bar dot in sync while capturing.
  useEffect(() => {
    if (!beaconRunning) return;
    const timer = window.setInterval(
      () => window.orbit.beacon.status().then((state) => setBeaconRunning(state.running)),
      4000
    );
    return () => window.clearInterval(timer);
  }, [beaconRunning]);

  // ---------- derived state ----------

  const activeDraft = drafts[activeRequestId] || null;
  const activeResponse = responses[activeRequestId] || null;
  const activeResponseTab = responseTabs[activeRequestId] || "response";

  const selectedEnvironment = useMemo(
    () => workspace?.environments.find((item) => item.id === workspace.activeEnvironmentId) || null,
    [workspace]
  );

  const savedById = useMemo(() => {
    const map = new Map<string, { request: ApiRequest; collectionId: string }>();
    for (const collection of workspace?.collections || []) {
      for (const request of collection.requests)
        map.set(request.id, { request, collectionId: collection.id });
    }
    return map;
  }, [workspace]);

  const openTabs: OpenTab[] = useMemo(
    () =>
      openTabIds
        .map((requestId) => {
          const draft = drafts[requestId];
          if (!draft) return null;
          const saved = savedById.get(requestId)?.request;
          return {
            requestId,
            request: draft,
            dirty: !saved || JSON.stringify(saved) !== JSON.stringify(draft)
          };
        })
        .filter((tab): tab is OpenTab => tab !== null),
    [openTabIds, drafts, savedById]
  );

  const activeDirty = openTabs.find((tab) => tab.requestId === activeRequestId)?.dirty || false;
  const anyDirty = openTabs.some((tab) => tab.dirty);

  const activeCollectionId = useMemo(
    () => savedById.get(activeRequestId)?.collectionId || workspace?.collections[0]?.id || "",
    [savedById, activeRequestId, workspace]
  );

  // Merged variable view (global → collection → environment) used for sending and code generation.
  const effectiveEnv = useMemo(
    () => effectiveEnvironment(workspace, activeCollectionId, selectedEnvironment),
    [workspace, activeCollectionId, selectedEnvironment]
  );

  // Scope-tagged variable list for autocomplete + highlighting (includes script-defined locals).
  const variables = useMemo(
    () =>
      collectVariables(workspace, activeCollectionId, selectedEnvironment, [
        activeDraft?.preRequestScript,
        activeDraft?.testScript
      ]),
    [
      workspace,
      activeCollectionId,
      selectedEnvironment,
      activeDraft?.preRequestScript,
      activeDraft?.testScript
    ]
  );

  // Preflight — exactly what Send is about to fire, plus any unresolved-variable / secret-in-URL findings.
  const preflight = useMemo(
    () => (activeDraft ? analyzePreflight(activeDraft, effectiveEnv, variables) : null),
    [activeDraft, effectiveEnv, variables]
  );
  const preflightSeverity = preflight?.findings.some((f) => f.severity === "danger")
    ? "danger"
    : preflight?.findings.length
      ? "warn"
      : null;

  // ---------- workspace persistence ----------

  const persist = useCallback(
    async (
      parts: Partial<
        Pick<
          Workspace,
          "collections" | "environments" | "activeEnvironmentId" | "globals" | "git" | "pulsars"
        >
      >
    ) => {
      if (!workspace) return null;
      const next = await window.orbit.workspace.save({ ...workspace, ...parts });
      setWorkspace(next);
      return next;
    },
    [workspace]
  );

  // Right-click "Set as variable" — scope choices offered to the popup, and where each one writes.
  const quickVariableScopes = useMemo(() => {
    const scopes: QuickVariableTarget["scopes"] = [{ id: "global", label: "Global" }];
    const collection = workspace?.collections.find((item) => item.id === activeCollectionId);
    if (collection) scopes.push({ id: "collection", label: collection.name });
    if (selectedEnvironment) scopes.push({ id: "environment", label: selectedEnvironment.name });
    return scopes;
  }, [workspace, activeCollectionId, selectedEnvironment]);

  const setQuickVariable = useCallback(
    (name: string, value: string, scope: QuickVariableScope) => {
      if (!workspace) return;
      if (scope === "environment" && selectedEnvironment) {
        void persist({
          environments: workspace.environments.map((item) =>
            item.id === selectedEnvironment.id
              ? { ...item, variables: upsertVariables(item.variables, { [name]: value }) }
              : item
          )
        });
        notify(`Saved {{${name}}} to "${selectedEnvironment.name}"`, "success");
      } else if (scope === "collection" && activeCollectionId) {
        const collection = workspace.collections.find((item) => item.id === activeCollectionId);
        void persist({
          collections: workspace.collections.map((item) =>
            item.id === activeCollectionId
              ? { ...item, variables: upsertVariables(item.variables, { [name]: value }) }
              : item
          )
        });
        notify(`Saved {{${name}}} to "${collection?.name || "collection"}"`, "success");
      } else {
        void persist({ globals: upsertVariables(workspace.globals, { [name]: value }) });
        notify(`Saved {{${name}}} to Globals`, "success");
      }
    },
    [workspace, selectedEnvironment, activeCollectionId, persist, notify]
  );

  const quickVariable = useMemo<QuickVariableTarget>(
    () => ({ scopes: quickVariableScopes, onSet: setQuickVariable }),
    [quickVariableScopes, setQuickVariable]
  );

  const patchDraft = useCallback(
    (requestId: string, next: ApiRequest) => setDrafts((prev) => ({ ...prev, [requestId]: next })),
    []
  );

  const saveDraft = useCallback(
    async (requestId = activeRequestId) => {
      const draft = drafts[requestId];
      if (!workspace || !draft) return;
      const home = savedById.get(requestId)?.collectionId || workspace.collections[0]?.id;
      let collections = workspace.collections;
      if (!home) {
        collections = [{ id: id("col"), name: "New Collection", requests: [draft] }];
      } else {
        collections = collections.map((collection) => {
          if (collection.id !== home) return collection;
          const exists = collection.requests.some((item) => item.id === requestId);
          return {
            ...collection,
            requests: exists
              ? collection.requests.map((item) => (item.id === requestId ? draft : item))
              : [...collection.requests, draft]
          };
        });
      }
      await persist({ collections });
    },
    [workspace, drafts, savedById, persist, activeRequestId]
  );

  // ---------- tabs ----------

  const openRequest = useCallback(
    (collectionId: string, request: ApiRequest) => {
      setOpenTabIds((prev) => (prev.includes(request.id) ? prev : [...prev, request.id]));
      setActiveRequestId(request.id);
      setDrafts((prev) => (prev[request.id] ? prev : { ...prev, [request.id]: structuredClone(request) }));
      setResponses((prev) =>
        request.id in prev
          ? prev
          : {
              ...prev,
              [request.id]: workspace?.history.find((item) => item.requestId === request.id) || null
            }
      );
    },
    [workspace]
  );

  const closeTab = useCallback(
    (requestId: string) => {
      setOpenTabIds((prev) => {
        const index = prev.indexOf(requestId);
        const next = prev.filter((item) => item !== requestId);
        if (requestId === activeRequestId) setActiveRequestId(next[Math.max(0, index - 1)] || "");
        return next;
      });
      setDrafts((prev) => {
        const { [requestId]: _, ...rest } = prev;
        return rest;
      });
    },
    [activeRequestId]
  );

  const closeOtherTabs = useCallback((requestId: string) => {
    setOpenTabIds((prev) => (prev.includes(requestId) ? [requestId] : prev));
    setActiveRequestId(requestId);
    setDrafts((prev) => (prev[requestId] ? { [requestId]: prev[requestId] } : prev));
  }, []);

  const closeAllTabs = useCallback(() => {
    setOpenTabIds([]);
    setActiveRequestId("");
    setDrafts({});
  }, []);

  async function newRequest(collectionId?: string) {
    if (!workspace) return;
    const request = freshRequest();
    let collections = workspace.collections;
    let targetId = collectionId || savedById.get(activeRequestId)?.collectionId || collections[0]?.id;
    if (!targetId) {
      const collection: Collection = { id: id("col"), name: "New Collection", requests: [] };
      collections = [collection];
      targetId = collection.id;
    }
    collections = collections.map((collection) =>
      collection.id === targetId ? { ...collection, requests: [...collection.requests, request] } : collection
    );
    await persist({ collections });
    openRequest(targetId, request);
  }

  async function duplicateRequest(collectionId: string, request: ApiRequest) {
    if (!workspace) return;
    const copy = { ...structuredClone(request), id: id("req"), name: `${request.name} (copy)` };
    const collections = workspace.collections.map((collection) =>
      collection.id === collectionId
        ? { ...collection, requests: [...collection.requests, copy] }
        : collection
    );
    await persist({ collections });
    openRequest(collectionId, copy);
    notify("Request duplicated", "success");
  }

  async function deleteRequest(collectionId: string, request: ApiRequest) {
    if (!workspace) return;
    if (!confirmDialog(`Delete request "${request.name}"?`)) return;
    const collections = workspace.collections.map((collection) =>
      collection.id === collectionId
        ? { ...collection, requests: collection.requests.filter((item) => item.id !== request.id) }
        : collection
    );
    await persist({ collections });
    closeTab(request.id);
  }

  async function addCollection() {
    if (!workspace) return;
    await persist({
      collections: [...workspace.collections, { id: id("col"), name: "New Collection", requests: [] }]
    });
  }

  async function renameCollection(collectionId: string, name: string) {
    if (!workspace || !name.trim()) return;
    await persist({
      collections: workspace.collections.map((item) =>
        item.id === collectionId ? { ...item, name: name.trim() } : item
      )
    });
  }

  async function renameRequest(collectionId: string, requestId: string, name: string) {
    const trimmed = name.trim();
    if (!workspace || !trimmed) return;
    await persist({
      collections: workspace.collections.map((collection) =>
        collection.id === collectionId
          ? {
              ...collection,
              requests: collection.requests.map((item) =>
                item.id === requestId ? { ...item, name: trimmed } : item
              )
            }
          : collection
      )
    });
    // Keep an open draft (and its tab label) in sync without discarding other unsaved edits.
    setDrafts((prev) =>
      prev[requestId] ? { ...prev, [requestId]: { ...prev[requestId], name: trimmed } } : prev
    );
  }

  async function deleteCollection(collection: Collection) {
    if (!workspace) return;
    if (
      !confirmDialog(
        `Delete collection "${collection.name}" and its ${collection.requests.length} request(s)?`
      )
    )
      return;
    await persist({ collections: workspace.collections.filter((item) => item.id !== collection.id) });
    for (const request of collection.requests) closeTab(request.id);
  }

  async function duplicateCollection(collection: Collection) {
    if (!workspace) return;
    const copy: Collection = {
      ...structuredClone(collection),
      id: id("col"),
      name: `${collection.name} (copy)`,
      requests: collection.requests.map((request) => ({ ...structuredClone(request), id: id("req") }))
    };
    await persist({ collections: [...workspace.collections, copy] });
    notify("Collection duplicated", "success");
  }

  // Drag & drop from the sidebar: relocate a request to another collection and/or folder.
  async function moveRequestTo(sourceCollectionId: string, requestId: string, target: MoveTarget) {
    if (!workspace) return;
    const result = moveRequest(workspace.collections, sourceCollectionId, requestId, target);
    if (!result) return;
    await persist({ collections: result.collections });
    // An open draft carries its own copy of `folder` — sync it so a later Ctrl+S
    // doesn't quietly move the request back where it came from.
    setDrafts((prev) =>
      prev[requestId]
        ? { ...prev, [requestId]: { ...prev[requestId], folder: result.moved.folder || "" } }
        : prev
    );
    const destination =
      workspace.collections.find((col) => col.id === target.collectionId)?.name || "collection";
    const where = result.moved.folder ? `${destination} / ${result.moved.folder}` : destination;
    notify(`Moved "${result.moved.name || "Untitled"}" to ${where}`, "success");
  }

  async function sortCollection(collectionId: string) {
    if (!workspace) return;
    await persist({
      collections: workspace.collections.map((collection) =>
        collection.id === collectionId
          ? {
              ...collection,
              requests: [...collection.requests].sort((a, b) => (a.name || "").localeCompare(b.name || ""))
            }
          : collection
      )
    });
    notify("Requests sorted A–Z", "success");
  }

  // ---------- console logging ----------

  // Enabled request headers as a plain map for the console (best-effort, pre-resolution).
  const headerMap = (request: ApiRequest): Record<string, string> =>
    Object.fromEntries(
      (request.headers || [])
        .filter((row) => row.enabled !== false && row.key)
        .map((row) => [row.key, row.value])
    );

  const logScript = useCallback(
    (source: "pre" | "test", requestName: string, logs: string[] | undefined, iteration?: number) => {
      if (logs && logs.length) pushLog({ kind: "script", source, requestName, lines: logs, iteration });
    },
    [pushLog]
  );

  const logRequest = useCallback(
    (request: ApiRequest, item: HistoryItem | undefined, error?: string, iteration?: number) => {
      pushLog({
        kind: "request",
        method: item?.method || request.method,
        url: item?.url || request.url,
        status: item?.status,
        statusText: item?.statusText,
        ok: item?.ok,
        durationMs: item?.durationMs,
        sizeBytes: item?.sizeBytes,
        reqHeaders: headerMap(request),
        reqBody: request.body || null,
        resHeaders: item?.headers,
        resBody: item?.rawBody,
        error,
        iteration
      });
    },
    [pushLog]
  );

  // ---------- sending ----------

  const send = useCallback(
    async (options?: { download?: boolean }) => {
      const draft = drafts[activeRequestId];
      if (!draft || sendingId) return;
      if (!draft.url.trim()) {
        notify("Enter a URL first.", "error");
        return;
      }
      const sendId = id("send");
      setSendingId(sendId);
      setSendingRequestId(activeRequestId);
      await saveDraft(activeRequestId);
      try {
        // Pre-run: every scope it writes affects this send; local stays ephemeral, the rest also persist.
        const pre = await runPreRequestScript(draft.preRequestScript || "", effectiveEnv);
        logScript("pre", draft.name, pre.logs);
        if (pre.error) notify(`Pre-request script error: ${pre.error}`, "error");
        const environment = overlayEnvironment(effectiveEnv, flattenWrites(pre.writes));
        const result = await window.orbit.api.send(sendId, draft, environment);
        logRequest(draft, result.item, result.ok ? undefined : result.error);
        let postWrites: ScopedWrites | null = null;
        if (result.item) {
          setResponses((prev) => ({ ...prev, [activeRequestId]: result.item! }));
          const run = await runTestScript(draft.testScript || "", result.item!, environment);
          logScript("test", draft.name, run.logs);
          postWrites = run.writes;
          setTestResults((prev) => ({ ...prev, [activeRequestId]: run.results }));
        }
        const refreshed = await window.orbit.workspace.load();
        // Persist non-local variable writes from both scripts to their scopes.
        const merge = (scope: PersistScope) => ({ ...pre.writes[scope], ...(postWrites?.[scope] || {}) });
        // Keys either script marked { secret: true } — stored flagged so they stay redacted.
        const marked = (scope: PersistScope) => secretKeysFor(scope, pre.writes, postWrites ?? undefined);
        const envWrites = merge("environment");
        const colWrites = merge("collection");
        const globalWrites = merge("global");
        const total =
          Object.keys(envWrites).length + Object.keys(colWrites).length + Object.keys(globalWrites).length;
        if (total) {
          setWorkspace(
            await window.orbit.workspace.save({
              ...refreshed,
              globals: Object.keys(globalWrites).length
                ? upsertVariables(refreshed.globals, globalWrites, marked("global"))
                : refreshed.globals,
              environments: refreshed.environments.map((env) =>
                env.id === refreshed.activeEnvironmentId && Object.keys(envWrites).length
                  ? { ...env, variables: upsertVariables(env.variables, envWrites, marked("environment")) }
                  : env
              ),
              collections: refreshed.collections.map((col) =>
                col.id === activeCollectionId && Object.keys(colWrites).length
                  ? { ...col, variables: upsertVariables(col.variables, colWrites, marked("collection")) }
                  : col
              )
            })
          );
          notify(`Saved ${total} variable(s) from script`, "success");
        } else {
          setWorkspace(refreshed);
        }
        if (!result.ok) {
          notify(result.error, "error");
        } else if (result.item.schemaDiff.length) {
          notify(`Schema drift detected: ${result.item.schemaDiff.length} change(s)`, "info");
        }
        if (options?.download && result.item && !result.item.error) {
          const saved = await saveResponseToFile(result.item);
          if (saved.canceled) {
            /* user backed out of the save dialog — nothing to report */
          } else if (!saved.ok) {
            notify(saved.error || "Could not save the response.", "error");
          } else {
            notify(`Saved to ${saved.path}`, "success");
          }
        }
        // Always land on the Response tab after a send. Test pass/fail is shown via the Tests dot.
        setResponseTabs((prev) => ({ ...prev, [activeRequestId]: "response" }));
      } catch (error) {
        notify(error instanceof Error ? error.message : "Request failed.", "error");
      } finally {
        setSendingId(null);
        setSendingRequestId("");
      }
    },
    [
      drafts,
      activeRequestId,
      sendingId,
      effectiveEnv,
      activeCollectionId,
      saveDraft,
      notify,
      logScript,
      logRequest
    ]
  );

  function cancelSend() {
    if (sendingId) window.orbit.api.cancel(sendingId);
  }

  // ---------- collection runner ----------

  const runCollection = useCallback(
    async (collectionId: string, folder?: string, options?: RunOptions) => {
      if (runnerBusy.current || !workspace) return;
      const collection = workspace.collections.find((item) => item.id === collectionId);
      if (!collection) return;
      let requests = collection.requests.filter((request) =>
        folder ? (request.folder || "") === folder : true
      );
      if (options?.requestIds) {
        const byId = new Map(collection.requests.map((r) => [r.id, r]));
        requests = options.requestIds.map((rid) => byId.get(rid)).filter((r): r is ApiRequest => Boolean(r));
      }
      if (!requests.length) {
        notify("Nothing to run — this " + (folder ? "folder" : "collection") + " has no requests.", "error");
        return;
      }

      // One iteration per data row; with no data, replicate an empty row `iterations` times (default 1).
      const dataRows = options?.rows && options.rows.length ? options.rows : null;
      const iterationRows: DatasetRow[] =
        dataRows || Array.from({ length: Math.max(1, options?.iterations || 1) }, () => ({}));
      const iterCount = iterationRows.length;
      const delayMs = Math.max(0, options?.delayMs || 0);
      const stopOnFailure = Boolean(options?.stopOnFailure);
      const saveResponses = options?.saveResponses !== false;
      const keepVariables = options?.keepVariables !== false;

      runnerBusy.current = true;
      lastRun.current = { collectionId, folder, options };
      const entries: RunnerEntry[] = [];
      for (let it = 0; it < iterCount; it++) {
        for (const request of requests) {
          entries.push({
            requestId: request.id,
            name: request.name || "Untitled",
            method: request.method,
            url: request.url,
            folder: request.folder || "",
            status: 0,
            ok: false,
            durationMs: 0,
            passed: 0,
            failed: 0,
            iteration: iterCount > 1 ? it : undefined,
            state: "pending"
          });
        }
      }
      const baseTitle = folder ? `${collection.name} / ${folder}` : collection.name;
      setRunner({
        title: iterCount > 1 ? `${baseTitle} · ${iterCount} iterations` : baseTitle,
        running: true,
        entries,
        startedAt: Date.now(),
        finishedAt: null
      });

      // Variables captured mid-run flow into later requests/iterations (and persist at the end).
      const base = effectiveEnvironment(workspace, collectionId, selectedEnvironment);
      const chain: Record<PersistScope, Record<string, string>> = {
        environment: {},
        collection: {},
        global: {}
      };
      // Keys any script in the run marked { secret: true } — persisted flagged at the end.
      const chainSecrets: Record<PersistScope, Set<string>> = {
        environment: new Set(),
        collection: new Set(),
        global: new Set()
      };

      let entryIndex = 0;
      let aborted = false;
      for (let it = 0; it < iterCount && !aborted; it++) {
        const row = iterationRows[it];
        const iterVars: Record<string, string> = { ...row };
        if (iterCount > 1) {
          iterVars.$iteration = String(it + 1);
          iterVars.$iterationIndex = String(it);
        }
        for (let r = 0; r < requests.length && !aborted; r++) {
          const request = requests[r];
          const myIndex = entryIndex;
          setRunner(
            (prev) =>
              prev && {
                ...prev,
                entries: prev.entries.map((e, i) => (i === myIndex ? { ...e, state: "running" } : e))
              }
          );

          const iterNo = iterCount > 1 ? it + 1 : undefined;
          let env = overlayEnvironment(base, {
            ...chain.global,
            ...chain.collection,
            ...chain.environment,
            ...iterVars
          });
          const pre = await runPreRequestScript(request.preRequestScript || "", env, row, it + 1);
          logScript("pre", request.name, pre.logs, iterNo);
          env = overlayEnvironment(env, flattenWrites(pre.writes));

          const sendId = id("run");
          let entry: Partial<RunnerEntry> = {};
          try {
            const result = await window.orbit.api.send(sendId, request, env);
            const post = result.item
              ? await runTestScript(request.testScript || "", result.item, env, row, it + 1)
              : { results: [], writes: emptyWrites(), logs: [] };
            logScript("test", request.name, post.logs, iterNo);
            for (const scope of ["environment", "collection", "global"] as const) {
              Object.assign(chain[scope], pre.writes[scope], post.writes[scope]);
              for (const key of secretKeysFor(scope, pre.writes, post.writes)) chainSecrets[scope].add(key);
            }
            const sent = resolveRequest(request, env); // exactly what went over the wire (vars/auth resolved)
            entry = {
              status: result.item?.status ?? 0,
              statusText: result.item?.statusText,
              ok: Boolean(result.ok) && post.results.every((rr) => rr.passed),
              durationMs: result.item?.durationMs ?? 0,
              sizeBytes: result.item?.sizeBytes,
              passed: post.results.filter((rr) => rr.passed).length,
              failed: post.results.filter((rr) => !rr.passed).length,
              tests: post.results.map((rr) => ({ name: rr.name, passed: rr.passed, error: rr.error })),
              reqHeaders: sent.headers,
              reqBody: saveResponses ? sent.body : undefined,
              resHeaders: result.item?.headers,
              resBody: saveResponses ? result.item?.rawBody : undefined,
              schema: result.item?.schema ?? null,
              error: result.ok ? undefined : "error" in result ? result.error : undefined
            };
            pushLog({
              kind: "request",
              method: request.method,
              url: result.item?.url || sent.url,
              status: result.item?.status,
              statusText: result.item?.statusText,
              ok: result.item?.ok,
              durationMs: result.item?.durationMs,
              sizeBytes: result.item?.sizeBytes,
              reqHeaders: Object.fromEntries(sent.headers),
              reqBody: sent.body,
              resHeaders: result.item?.headers,
              resBody: result.item?.rawBody,
              error: result.ok ? undefined : "error" in result ? result.error : undefined,
              iteration: iterNo
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : "Request failed";
            entry = { ok: false, error: message };
            pushLog({
              kind: "request",
              method: request.method,
              url: request.url,
              error: message,
              iteration: iterNo
            });
          }
          setRunner(
            (prev) =>
              prev && {
                ...prev,
                entries: prev.entries.map((e, i) => (i === myIndex ? { ...e, ...entry, state: "done" } : e))
              }
          );
          if (stopOnFailure && !entry.ok) aborted = true;
          entryIndex++;
          if (delayMs && !aborted) await sleep(delayMs);
        }
      }

      setRunner((prev) => prev && { ...prev, running: false, finishedAt: Date.now() });
      runnerBusy.current = false;

      // Persist any captured variables and refresh history (drift/recorder).
      const refreshed = await window.orbit.workspace.load();
      const hasWrites = ["environment", "collection", "global"].some(
        (s) => Object.keys(chain[s as keyof typeof chain]).length
      );
      if (keepVariables && hasWrites) {
        setWorkspace(
          await window.orbit.workspace.save({
            ...refreshed,
            globals: Object.keys(chain.global).length
              ? upsertVariables(refreshed.globals, chain.global, chainSecrets.global)
              : refreshed.globals,
            environments: refreshed.environments.map((env) =>
              env.id === refreshed.activeEnvironmentId && Object.keys(chain.environment).length
                ? {
                    ...env,
                    variables: upsertVariables(env.variables, chain.environment, chainSecrets.environment)
                  }
                : env
            ),
            collections: refreshed.collections.map((col) =>
              col.id === collectionId && Object.keys(chain.collection).length
                ? {
                    ...col,
                    variables: upsertVariables(col.variables, chain.collection, chainSecrets.collection)
                  }
                : col
            )
          })
        );
      } else {
        setWorkspace(refreshed);
      }
    },
    [workspace, selectedEnvironment, notify]
  );

  // Open the Postman-style run setup for a collection/folder (data file, iterations, delay…).
  const openRunSetup = useCallback((collectionId: string, folder?: string) => {
    setRunSetup({ collectionId, folder });
  }, []);

  // Persist the chosen run setup on the collection, then kick off the run.
  const handleRunWithSetup = useCallback(
    async (target: { collectionId: string; folder?: string }, result: RunSetupResult) => {
      setRunSetup(null);
      const runConfig = {
        dataFilePath: result.dataFilePath,
        dataFileName: result.dataFileName,
        iterations: result.iterations,
        delayMs: result.delayMs,
        stopOnFailure: result.stopOnFailure,
        requestOrder: result.requestOrder,
        disabledRequestIds: result.disabledRequestIds,
        keepVariables: result.keepVariables,
        saveResponses: result.saveResponses
      };
      if (workspace) {
        const next = {
          ...workspace,
          collections: workspace.collections.map((col) =>
            col.id === target.collectionId ? { ...col, runConfig } : col
          )
        };
        setWorkspace(await window.orbit.workspace.save(next));
      }
      await runCollection(target.collectionId, target.folder, {
        rows: result.rows,
        iterations: result.iterations,
        delayMs: result.delayMs,
        stopOnFailure: result.stopOnFailure,
        requestIds: result.requestIds,
        keepVariables: result.keepVariables,
        saveResponses: result.saveResponses
      });
    },
    [workspace, runCollection]
  );

  // ---------- ghost ----------

  // Build the Ghost route table from the latest successful response of each saved request,
  // applying the chosen latency mode. Shared by start (toggleGhost) and live latency changes.
  function buildGhostRoutes(latency: GhostLatencyMode): GhostRoute[] {
    if (!workspace) return [];
    // A path segment that looks like an id (integer, UUID, or 24-char hex/ObjectId) is
    // treated as dynamic, so /users/1 becomes the pattern /users/:id and also serves
    // /users/2, /users/42, etc. when Ghost replays.
    const isDynamicSeg = (seg: string) =>
      /^\d+$/.test(seg) ||
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(seg) ||
      /^[0-9a-fA-F]{24}$/.test(seg);
    const toPattern = (pathname: string): string | null => {
      let n = 0;
      const out = pathname
        .split("/")
        .map((seg) => {
          if (seg && isDynamicSeg(seg)) {
            n += 1;
            return n === 1 ? ":id" : `:id${n}`;
          }
          return seg;
        })
        .join("/");
      return n ? out : null;
    };
    // Map the recorded response time onto the chosen mode (server clamps to 0–60s).
    const delayFor = (recordedMs: number): number => {
      if (latency === "off") return 0;
      const base = Math.max(0, Math.round(recordedMs || 0));
      return latency === "slow" ? base + 2000 : base;
    };
    const routes: GhostRoute[] = [];
    const seen = new Set<string>();
    for (const collection of workspace.collections) {
      for (const request of collection.requests) {
        const latest = workspace.history.find((item) => item.requestId === request.id && !item.error);
        if (!latest) continue;
        let pathName: string;
        try {
          pathName = new URL(latest.url).pathname || "/";
        } catch {
          continue;
        }
        const pattern = toPattern(pathName);
        // Dedup by pattern when one exists so /users/1 and /users/2 collapse to a single
        // /users/:id route; otherwise dedup by the literal path.
        const key = `${request.method} ${pattern || pathName}`;
        if (seen.has(key)) continue;
        seen.add(key);
        routes.push({
          method: request.method,
          path: pathName,
          status: latest.status,
          delayMs: delayFor(latest.durationMs),
          body: latest.body,
          ...(pattern ? { pattern } : {})
        });
      }
    }
    return routes;
  }

  // Saved-request-derived routes plus any promoted straight from a Beacon capture. Captured routes
  // win on a method+path collision (they're the more explicit, user-chosen mock).
  function allGhostRoutes(latency: GhostLatencyMode): GhostRoute[] {
    const derived = buildGhostRoutes(latency);
    const overridden = new Set(capturedGhostRoutes.map((r) => `${r.method} ${r.pattern || r.path}`));
    return [
      ...derived.filter((r) => !overridden.has(`${r.method} ${r.pattern || r.path}`)),
      ...capturedGhostRoutes
    ];
  }

  // Promote a Beacon-captured exchange into a live Ghost mock route, starting Ghost if needed.
  async function mockCaptureWithGhost(detail: BeaconDetail) {
    if (detail.tunnel) {
      notify("Encrypted tunnels can't be mocked — decrypt the host first.", "error");
      return;
    }
    let pathName: string;
    try {
      pathName = new URL(detail.url).pathname || "/";
    } catch {
      notify("That capture has no usable path to mock.", "error");
      return;
    }
    const route: GhostRoute = {
      method: detail.method,
      path: pathName,
      status: detail.status || 200,
      delayMs: 0,
      body: detail.resBody || ""
    };
    const next = [
      ...capturedGhostRoutes.filter((r) => !(r.method === route.method && r.path === route.path)),
      route
    ];
    setCapturedGhostRoutes(next);
    setGhostBusy(true);
    try {
      const derived = buildGhostRoutes(ghostLatency);
      const overridden = new Set(next.map((r) => `${r.method} ${r.pattern || r.path}`));
      const merged = [
        ...derived.filter((r) => !overridden.has(`${r.method} ${r.pattern || r.path}`)),
        ...next
      ];
      const state = await window.orbit.ghost.start(merged);
      if (state.error) notify(state.error, "error");
      else {
        setGhost(state);
        notify(`Mocking ${detail.method} ${pathName} with Ghost on port ${state.port}.`, "success");
      }
    } finally {
      setGhostBusy(false);
    }
  }

  // Change the latency mode; if Ghost is already live, restart it so the new delays take effect.
  async function changeGhostLatency(latency: GhostLatencyMode) {
    setGhostLatency(latency);
    if (!ghost.running || ghostBusy) return;
    setGhostBusy(true);
    try {
      const state = await window.orbit.ghost.start(allGhostRoutes(latency));
      if (state.error) notify(state.error, "error");
      else setGhost(state);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Ghost server failed", "error");
    } finally {
      setGhostBusy(false);
    }
  }

  async function toggleGhost() {
    if (ghostBusy) return;
    setGhostBusy(true);
    try {
      if (ghost.running) {
        setGhost(await window.orbit.ghost.stop());
        notify("Ghost server stopped");
        return;
      }
      if (!workspace) return;
      const routes = allGhostRoutes(ghostLatency);
      if (!routes.length) {
        notify("Send at least one request first — Ghost replays recorded responses.", "error");
        return;
      }
      const state = await window.orbit.ghost.start(routes);
      if (state.error) {
        notify(state.error, "error");
        return;
      }
      setGhost(state);
      if (state.preferredPortBusy)
        notify(
          `Ghost server live on port ${state.port} — its usual port ${state.preferredPort} is in use by another app.`,
          "success"
        );
      else notify(`Ghost server live on port ${state.port}`, "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Ghost server failed", "error");
    } finally {
      setGhostBusy(false);
    }
  }

  // ---------- import / export / environments ----------

  async function importCurlRequest(request: ApiRequest) {
    if (!workspace) return;
    const targetId = savedById.get(activeRequestId)?.collectionId || workspace.collections[0]?.id;
    let collections = workspace.collections;
    if (targetId) {
      collections = collections.map((collection) =>
        collection.id === targetId
          ? { ...collection, requests: [...collection.requests, request] }
          : collection
      );
    } else {
      collections = [{ id: id("col"), name: "Imported", requests: [request] }];
    }
    await persist({ collections });
    openRequest(targetId || collections[0].id, request);
    setShowCurlModal(false);
    notify("cURL imported", "success");
  }

  async function importCollectionFile() {
    const result = await window.orbit.io.importCollection();
    if (result.canceled) return;
    if (!result.ok) {
      notify(result.error || "Import failed", "error");
      return;
    }
    if (result.workspace) {
      setWorkspace(result.workspace);
      const imported = result.workspace.collections[result.workspace.collections.length - 1];
      notify(`Imported "${imported?.name}" (${imported?.requests.length} requests)`, "success");
    }
  }

  function onCollectionsImported(next: Workspace, count: number) {
    setWorkspace(next);
    notify(`Imported ${count} collection${count === 1 ? "" : "s"}.`, "success");
  }

  // Exports redact variables flagged secret — but a secret-looking value that was never
  // flagged would leave in clear text. Surface those for a deliberate go/no-go first.
  function confirmSecretAudit(action: string, scope?: SecretAuditScope): boolean {
    if (!workspace) return true;
    const hits = auditUnflaggedSecrets(workspace, scope);
    return !hits.length || confirmDialog(formatSecretAudit(action, hits));
  }

  async function exportWorkspaceFile() {
    if (!confirmSecretAudit("this export")) return;
    const result = await window.orbit.io.exportWorkspace();
    if (result.ok) notify(`Exported to ${result.path}`, "success");
    else if (result.error) notify(result.error, "error");
  }

  async function exportWorkspaceGit() {
    if (!confirmSecretAudit("this export")) return;
    const result = await window.orbit.io.exportGit();
    if (result.canceled) return;
    if (result.ok) notify(`Git-friendly export written to ${result.path}`, "success");
    else if (result.error) notify(result.error, "error");
  }

  async function exportCollection(collectionId: string) {
    if (!confirmSecretAudit("this export", { collectionId })) return;
    const result = await window.orbit.io.exportCollection(collectionId);
    if (result.canceled) return;
    if (result.ok) notify(`Collection exported to ${result.path}`, "success");
    else if (result.error) notify(result.error, "error");
  }

  // ---------- source control ----------

  function openGit() {
    setActivity("source-control");
  }

  // Turn a Beacon-captured exchange into a draft request and open it in the editor.
  async function replayCapture(detail: BeaconDetail, opts?: { templatize?: boolean }) {
    if (!workspace) return;
    const rawHeaders = Object.fromEntries(
      Object.entries(detail.reqHeaders || {}).filter(
        ([key]) => key.toLowerCase() !== "host" && key.toLowerCase() !== "content-length"
      )
    );
    // Auto-templatize turns the concrete base URL / ids / tokens into {{variables}} and seeds them
    // into the target collection, so the saved request is reusable rather than hard-wired.
    const t = opts?.templatize
      ? templatizeCapture({ url: detail.url, headers: rawHeaders, body: detail.reqBody })
      : null;
    const url = t ? t.url : detail.url;
    const headerSource = t ? t.headers : rawHeaders;
    const request: ApiRequest = {
      ...freshRequest(),
      name: `${detail.method} ${detail.host}`,
      method: detail.method,
      url,
      headers: Object.entries(headerSource).map(([key, value]) => ({
        id: id("hdr"),
        key,
        value,
        enabled: true
      })),
      bodyType: detail.reqBody ? (detail.mime.includes("json") ? "json" : "text") : "none",
      body: (t ? t.body : detail.reqBody) || ""
    };
    const targetId = savedById.get(activeRequestId)?.collectionId || workspace.collections[0]?.id;
    let collections = workspace.collections;
    const mergeVars = (existing: typeof request.headers | undefined) => {
      const vars = existing ? [...existing] : [];
      for (const v of t?.variables || []) {
        if (!vars.some((row) => row.key === v.key))
          vars.push({ id: id("var"), key: v.key, value: v.value, enabled: true, secret: v.secret });
      }
      return vars;
    };
    if (targetId) {
      collections = collections.map((collection) =>
        collection.id === targetId
          ? {
              ...collection,
              requests: [...collection.requests, request],
              ...(t ? { variables: mergeVars(collection.variables) } : {})
            }
          : collection
      );
    } else {
      collections = [
        {
          id: id("col"),
          name: "Captured",
          requests: [request],
          ...(t ? { variables: mergeVars(undefined) } : {})
        }
      ];
    }
    await persist({ collections });
    setActivity("collections");
    openRequest(targetId || collections[0].id, request);
    notify(
      t && t.variables.length
        ? `Captured request saved with ${t.variables.length} variable${t.variables.length === 1 ? "" : "s"}.`
        : "Captured request opened in the editor.",
      "success"
    );
  }

  function saveGitConfig(config: GitConfig) {
    void persist({ git: config });
  }

  function savePulsars(pulsars: Pulsar[]) {
    void persist({ pulsars });
  }

  async function clearHistory() {
    if (!confirmDialog("Clear the entire flight recorder history?")) return;
    const next = await window.orbit.workspace.clearHistory();
    setWorkspace(next);
    setResponses({});
    setTestResults({});
  }

  function showHistoryItem(item: HistoryItem) {
    const saved = savedById.get(item.requestId);
    if (saved) {
      openRequest(saved.collectionId, saved.request);
    } else if (!openTabIds.includes(item.requestId)) {
      notify("The request for this run was deleted — showing the recorded response.", "info");
      const ghostDraft = {
        ...freshRequest(),
        id: item.requestId,
        name: item.requestName,
        method: item.method,
        url: item.url
      };
      setOpenTabIds((prev) => [...prev, item.requestId]);
      setDrafts((prev) => ({ ...prev, [item.requestId]: ghostDraft }));
    }
    setActiveRequestId(item.requestId);
    setResponses((prev) => ({ ...prev, [item.requestId]: item }));
    setShowHistory(false);
  }

  function openVariables(tab: "globals" | "environments" | "collections" = "environments") {
    setVarsTab(tab);
    setShowEnvModal(true);
  }

  // ---------- activity bar ----------

  function onActivity(item: ActivityItemId) {
    // Source Control, Beacon, Pulsar, and Surge are full-page sections; everything else returns
    // the center column to the request workspace.
    if (
      item !== "source-control" &&
      item !== "beacon" &&
      item !== "pulsar" &&
      item !== "surge" &&
      item !== "performance"
    )
      setActivity("collections");
    switch (item) {
      case "collections":
        break;
      case "beacon":
        setActivity("beacon");
        break;
      case "pulsar":
        setActivity("pulsar");
        break;
      case "surge":
        setActivity("surge");
        break;
      case "performance":
        setActivity("performance");
        break;
      case "terminal":
        toggleTerminal();
        break;
      case "environments":
        openVariables("environments");
        break;
      case "history":
      case "recorder":
        setShowHistory(true);
        break;
      case "ghost":
        void toggleGhost();
        break;
      case "drift":
        setShowDriftReport(true);
        break;
      case "source-control":
        openGit();
        break;
      case "secrets":
        setInsightsVisible(true);
        notify("Secret Guard findings live in the Insights panel →");
        break;
      case "insights":
        setInsightsVisible((value) => !value);
        break;
      case "settings":
        setShowSettings(true);
        break;
    }
  }

  // ---------- keyboard ----------

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const mod = event.ctrlKey || event.metaKey;
      // Ctrl+` toggles the integrated terminal from anywhere (checked before the
      // terminal-focus guard so it also works while typing in a shell).
      if (event.ctrlKey && event.key === "`") {
        event.preventDefault();
        toggleTerminal();
        return;
      }
      // While typing in the integrated terminal, keystrokes belong to the shell —
      // don't hijack Ctrl+Enter/S/K/W from it.
      if (event.target instanceof HTMLElement && event.target.closest(".term-page")) return;
      if (mod && event.key === "Enter") {
        event.preventDefault();
        void send();
      } else if (mod && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveDraft();
      } else if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setShowPalette(true);
      } else if (mod && event.key.toLowerCase() === "w") {
        event.preventDefault();
        if (activeRequestId) closeTab(activeRequestId);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [send, saveDraft, activeRequestId, closeTab, toggleTerminal]);

  // ---------- render ----------

  if (!workspace) {
    return (
      <main className="loading">
        <img src="./orbLogo.png" alt="" />
        <span>Preparing Orbittest_Client workspace…</span>
      </main>
    );
  }

  return (
    <div
      className="app-frame"
      onClick={() =>
        (showSendMenu && setShowSendMenu(false)) ||
        (showMoreMenu && setShowMoreMenu(false)) ||
        (showPreflight && setShowPreflight(false))
      }
    >
      <TitleBar
        workspaceFile={wsInfo.file || workspace.workspaceFile || workspace.workspacePath}
        defaultFile={wsInfo.defaultFile}
        recent={wsInfo.recent}
        environments={workspace.environments}
        activeEnvironmentId={workspace.activeEnvironmentId || ""}
        update={updateStatus}
        onOpenUpdate={() => setShowUpdate(true)}
        onCheckUpdate={() => void handleCheckUpdate()}
        onSelectEnvironment={(envId) => void persist({ activeEnvironmentId: envId })}
        onManageEnvironments={() => openVariables("environments")}
        onOpenPalette={() => setShowPalette(true)}
        onOpenWorkspaceFile={async () => handleWorkspaceSwitch(await window.orbit.workspace.openFile())}
        onNewWorkspace={async () => handleWorkspaceSwitch(await window.orbit.workspace.create())}
        onSwitchWorkspace={async (file) => handleWorkspaceSwitch(await window.orbit.workspace.switch(file))}
      />

      <div
        className="app-row"
        style={
          {
            "--sidebar-w": `${sidebarW}px`,
            "--insights-w": `${insightsW}px`,
            "--editor-h": `${editorH}px`,
            "--code-h": `${codeH}px`
          } as React.CSSProperties
        }
      >
        <ActivityBar
          active={activity}
          ghostRunning={ghost.running}
          beaconRunning={beaconRunning}
          surgeRunning={surgeRunning}
          onSelect={onActivity}
        />

        {activity !== "source-control" &&
          activity !== "beacon" &&
          activity !== "pulsar" &&
          activity !== "surge" &&
          activity !== "performance" && (
            <Sidebar
              workspace={workspace}
              selectedRequestId={activeRequestId}
              filter={filter}
              ghost={ghost}
              ghostBusy={ghostBusy}
              ghostLatency={ghostLatency}
              onSetGhostLatency={(mode) => void changeGhostLatency(mode)}
              onFilter={setFilter}
              onSelectRequest={openRequest}
              onAddRequest={(collectionId) => void newRequest(collectionId)}
              onAddCollection={() => void addCollection()}
              onOpenCollectionFile={() => void importCollectionFile()}
              onImportFrom={(kind) => setImportModal(kind)}
              onRenameCollection={(collectionId, name) => void renameCollection(collectionId, name)}
              onDeleteCollection={(collection) => void deleteCollection(collection)}
              onDuplicateCollection={(collection) => void duplicateCollection(collection)}
              onExportCollection={(collectionId) => void exportCollection(collectionId)}
              onSortCollection={(collectionId) => void sortCollection(collectionId)}
              onRenameRequest={(collectionId, requestId, name) =>
                void renameRequest(collectionId, requestId, name)
              }
              onDuplicateRequest={(collectionId, request) => void duplicateRequest(collectionId, request)}
              onDeleteRequest={(collectionId, request) => void deleteRequest(collectionId, request)}
              onMoveRequest={(sourceCollectionId, requestId, target) =>
                void moveRequestTo(sourceCollectionId, requestId, target)
              }
              onRunCollection={(collectionId, folder) => openRunSetup(collectionId, folder)}
              onToggleGhost={() => void toggleGhost()}
              onOpenGhostDashboard={() => void window.orbit.ghost.openDashboard()}
            />
          )}

        {activity !== "source-control" &&
          activity !== "beacon" &&
          activity !== "pulsar" &&
          activity !== "surge" &&
          activity !== "performance" && (
            <div className="splitter splitter-x" onPointerDown={dragSidebar} title="Drag to resize sidebar" />
          )}

        {activity === "source-control" ? (
          <GitPage workspace={workspace} onSaveConfig={saveGitConfig} notify={notify} />
        ) : activity === "beacon" ? (
          <BeaconPage
            onReplay={(detail) => void replayCapture(detail)}
            onSaveRequest={(detail, templatize) => void replayCapture(detail, { templatize })}
            onMockWithGhost={(detail) => void mockCaptureWithGhost(detail)}
            onRunningChange={setBeaconRunning}
            notify={notify}
          />
        ) : activity === "pulsar" ? (
          workspace && (
            <PulsarPage
              workspace={workspace}
              runtime={pulsarRuntime}
              focus={pulsarFocus}
              onSave={savePulsars}
              notify={notify}
            />
          )
        ) : activity === "surge" ? (
          workspace && (
            <SurgePage
              workspace={workspace}
              onRunningChange={setSurgeRunning}
              onEditRequest={(requestId) => {
                // A load-test result is usually the moment you want to change the request (fix the
                // auth a wall of 401s came from, trim a body, point at another host) — jump straight
                // into the normal editor instead of hunting for it in the sidebar. The Surge run
                // itself lives in the main process, so leaving this view never disturbs it.
                const saved = savedById.get(requestId);
                if (!saved) {
                  notify("That request isn't in this workspace any more.", "error");
                  return;
                }
                setActivity("collections");
                openRequest(saved.collectionId, saved.request);
              }}
              notify={notify}
            />
          )
        ) : activity === "performance" ? (
          <PerformancePage />
        ) : (
          <>
            <main className="center-col">
              <TabStrip
                tabs={openTabs}
                activeId={activeRequestId}
                onSelect={(requestId) => setActiveRequestId(requestId)}
                onClose={closeTab}
                onCloseOthers={closeOtherTabs}
                onCloseAll={closeAllTabs}
                onNew={() => void newRequest()}
              />

              {activeDraft ? (
                <>
                  <div className="url-bar">
                    <select
                      className={`method-select ${methodClass(activeDraft.method)}`}
                      value={activeDraft.method}
                      onChange={(event) =>
                        patchDraft(activeRequestId, { ...activeDraft, method: event.target.value })
                      }
                    >
                      {METHODS.map((method) => (
                        <option key={method} className={methodClass(method)}>
                          {method}
                        </option>
                      ))}
                    </select>
                    <VariableField
                      variant="url"
                      value={activeDraft.url}
                      onChange={(url) => patchDraft(activeRequestId, { ...activeDraft, url })}
                      variables={variables}
                      placeholder="https://api.example.com/path or {{baseUrl}}/path"
                      quickVariable={quickVariable}
                    />
                    <div className="preflight-wrap">
                      <button
                        className="icon-btn frame preflight-trigger"
                        title="Preflight — preview exactly what will be sent"
                        onClick={(event) => {
                          event.stopPropagation();
                          setShowPreflight((value) => !value);
                          setShowSendMenu(false);
                          setShowMoreMenu(false);
                        }}
                      >
                        <PlaneTakeoff size={15} />
                        {preflightSeverity && (
                          <span className={`preflight-dot ${preflightSeverity === "warn" ? "warn" : ""}`} />
                        )}
                      </button>
                      {showPreflight && preflight && (
                        <div className="preflight-popover" onClick={(event) => event.stopPropagation()}>
                          <div className="preflight-popover-title">
                            <PlaneTakeoff size={14} />
                            Preflight — what's about to be sent
                          </div>
                          <PreflightPanel result={preflight} />
                        </div>
                      )}
                    </div>
                    <div className="send-split">
                      {sendingId ? (
                        <button className="send-btn cancel" onClick={cancelSend}>
                          <Square size={14} />
                          Cancel
                        </button>
                      ) : (
                        <button className="send-btn" onClick={() => void send()} title="Ctrl+Enter">
                          <Send size={14} />
                          Send
                        </button>
                      )}
                      <button
                        className="send-caret"
                        onClick={(event) => {
                          event.stopPropagation();
                          setShowSendMenu((value) => !value);
                          setShowMoreMenu(false);
                        }}
                      >
                        <ChevronDown size={14} />
                      </button>
                      {showSendMenu && (
                        <div className="menu send-menu">
                          <button
                            onClick={() => {
                              setShowSendMenu(false);
                              void send();
                            }}
                          >
                            Send (Ctrl+Enter)
                          </button>
                          <button
                            onClick={async () => {
                              setShowSendMenu(false);
                              await saveDraft();
                              await send();
                            }}
                          >
                            Save &amp; Send
                          </button>
                          <div className="menu-sep" />
                          <button
                            onClick={() => {
                              setShowSendMenu(false);
                              void send({ download: true });
                            }}
                            title="Send this request, then save the response body to a file you choose"
                          >
                            <Download size={13} />
                            Send and Download
                          </button>
                        </div>
                      )}
                    </div>
                    <button
                      className={`icon-btn frame ${activeDirty ? "accent" : ""}`}
                      onClick={() => void saveDraft()}
                      title="Save (Ctrl+S)"
                    >
                      {activeDirty ? <Save size={15} /> : <Save size={15} />}
                    </button>
                    <div className="more-wrap">
                      <button
                        className="icon-btn frame"
                        title="More actions"
                        onClick={(event) => {
                          event.stopPropagation();
                          setShowMoreMenu((value) => !value);
                          setShowSendMenu(false);
                        }}
                      >
                        <MoreHorizontal size={15} />
                      </button>
                      {showMoreMenu && (
                        <div className="menu more-menu">
                          <button
                            onClick={() => {
                              setShowMoreMenu(false);
                              const home = savedById.get(activeRequestId)?.collectionId;
                              if (home) void duplicateRequest(home, activeDraft);
                            }}
                          >
                            Duplicate request
                          </button>
                          <button
                            onClick={async () => {
                              setShowMoreMenu(false);
                              const next = await window.orbit.workspace.clearHistory(activeRequestId);
                              setWorkspace(next);
                              notify("History cleared for this request");
                            }}
                          >
                            Clear request history
                          </button>
                          <button
                            className="danger"
                            onClick={() => {
                              setShowMoreMenu(false);
                              const home = savedById.get(activeRequestId)?.collectionId;
                              if (home) void deleteRequest(home, activeDraft);
                            }}
                          >
                            Delete request
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <RequestEditor
                    draft={activeDraft}
                    onChange={(next) => patchDraft(activeRequestId, next)}
                    variables={variables}
                    environment={effectiveEnv}
                    quickVariable={quickVariable}
                  />

                  <div
                    className="splitter splitter-y"
                    onPointerDown={dragEditor}
                    title="Drag to resize the request editor"
                  />

                  <ResponsePanel
                    response={activeResponse}
                    draft={activeDraft}
                    environment={effectiveEnv}
                    variables={variables}
                    sending={Boolean(sendingId) && sendingRequestId === activeRequestId}
                    activeTab={activeResponseTab}
                    onTab={(tab) => setResponseTabs((prev) => ({ ...prev, [activeRequestId]: tab }))}
                    testResults={testResults[activeRequestId] || []}
                    onNotify={notify}
                  />

                  {!codeCollapsed && (
                    <div
                      className="splitter splitter-y"
                      onPointerDown={dragCode}
                      title="Drag to resize the code panel"
                    />
                  )}

                  <CodePanel
                    draft={activeDraft}
                    environment={effectiveEnv}
                    collapsed={codeCollapsed}
                    onToggleCollapsed={() => setCodeCollapsed((value) => !value)}
                    onImportCurl={() => setShowCurlModal(true)}
                    onImportCollection={() => void importCollectionFile()}
                    onExportWorkspace={() => void exportWorkspaceFile()}
                    onOpenEnvironments={() => openVariables("environments")}
                    onNotify={notify}
                  />
                </>
              ) : (
                <div className="empty-state full">
                  <img src="./orbLogo.png" alt="" width={56} height={56} style={{ borderRadius: 14 }} />
                  <strong>No request open</strong>
                  <span>Pick a request from the sidebar, press Ctrl+K to search, or create a new one.</span>
                  <button className="send-btn" onClick={() => void newRequest()}>
                    New Request
                  </button>
                </div>
              )}

              <StatusBar
                timeoutMs={activeDraft?.settings?.timeoutMs ?? 60000}
                sending={Boolean(sendingId)}
                consoleOpen={consoleOpen}
                consoleCount={consoleEntries.length}
                onToggleConsole={toggleConsole}
                terminalOpen={terminalOpen}
                onToggleTerminal={toggleTerminal}
                onCancel={cancelSend}
                onSend={() => void send()}
                onSave={() => void saveDraft()}
              />
            </main>

            {insightsVisible && (
              <div
                className="splitter splitter-x"
                onPointerDown={dragInsights}
                title="Drag to resize insights"
              />
            )}

            {insightsVisible && (
              <div className="right-col">
                <div className="env-bar">
                  <span className={`sync-state ${anyDirty ? "dirty" : ""}`}>
                    <span className="sync-dot" />
                    {anyDirty ? "Unsaved" : "Synced"}
                  </span>
                  <select
                    className="env-select"
                    value={workspace.activeEnvironmentId || ""}
                    onChange={(event) => void persist({ activeEnvironmentId: event.target.value })}
                    title="Active environment"
                  >
                    <option value="">No Environment</option>
                    {workspace.environments.map((environment) => (
                      <option key={environment.id} value={environment.id}>
                        {environment.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="icon-btn"
                    onClick={() => openVariables("environments")}
                    title="Manage variables & environments"
                  >
                    <Settings size={14} />
                  </button>
                </div>
                <InsightsPanel
                  history={workspace.history}
                  response={activeResponse}
                  onSelectHistory={showHistoryItem}
                  onViewDrift={() =>
                    activeRequestId && setResponseTabs((prev) => ({ ...prev, [activeRequestId]: "drift" }))
                  }
                  onViewAllHistory={() => setShowHistory(true)}
                  onClose={() => setInsightsVisible(false)}
                />
              </div>
            )}
          </>
        )}
      </div>

      {showEnvModal && (
        <VariablesModal
          workspace={workspace}
          initialTab={varsTab}
          notify={notify}
          onClose={() => setShowEnvModal(false)}
          onSave={async (payload) => {
            await persist({
              globals: payload.globals,
              environments: payload.environments,
              activeEnvironmentId: payload.activeEnvironmentId,
              collections: payload.collections
            });
            setShowEnvModal(false);
            notify("Variables saved", "success");
          }}
        />
      )}
      {showSettings && settings && (
        <SettingsModal
          settings={settings}
          appInfo={appInfo}
          onUpdate={updateSettings}
          onClose={() => setShowSettings(false)}
          onExportWorkspace={() => void exportWorkspaceFile()}
          onExportGit={() => void exportWorkspaceGit()}
          onImportCollection={() => void importCollectionFile()}
          onClearHistory={() => void clearHistory()}
          onOpenWorkspaceFolder={() => void window.orbit.app.openWorkspaceFolder()}
          onOpenVariables={() => {
            setShowSettings(false);
            openVariables("environments");
          }}
        />
      )}
      {runSetup &&
        (() => {
          const target = runSetup;
          const col = workspace?.collections.find((c) => c.id === target.collectionId);
          const reqs = (col?.requests || [])
            .filter((r) => (target.folder ? (r.folder || "") === target.folder : true))
            .map((r) => ({ id: r.id, name: r.name || "Untitled", method: r.method }));
          const title = target.folder ? `${col?.name || ""} / ${target.folder}` : col?.name || "";
          return (
            <RunSetupModal
              title={title}
              requests={reqs}
              initial={col?.runConfig}
              onClose={() => setRunSetup(null)}
              onRun={(result) => void handleRunWithSetup(target, result)}
            />
          );
        })()}
      {runner && (
        <RunnerModal
          state={runner}
          onClose={() => setRunner(null)}
          onRerun={() =>
            lastRun.current &&
            runCollection(lastRun.current.collectionId, lastRun.current.folder, lastRun.current.options)
          }
          onOpenRequest={(requestId) => {
            const found = savedById.get(requestId);
            if (found) {
              openRequest(found.collectionId, found.request);
              setRunner(null);
            }
          }}
        />
      )}
      {showDriftReport && (
        <DriftReportModal
          workspace={workspace}
          onClose={() => setShowDriftReport(false)}
          onOpenRequest={(requestId) => {
            const found = savedById.get(requestId);
            if (found) {
              openRequest(found.collectionId, found.request);
              if (activeRequestId || found) setResponseTabs((prev) => ({ ...prev, [requestId]: "drift" }));
              setShowDriftReport(false);
            }
          }}
        />
      )}
      {showCurlModal && (
        <CurlImportModal
          onClose={() => setShowCurlModal(false)}
          onImport={(request) => void importCurlRequest(request)}
        />
      )}
      {importModal && (
        <ImportCollectionModal
          mode={importModal}
          hasGitToken={hasGitToken}
          onClose={() => setImportModal(null)}
          onImported={onCollectionsImported}
        />
      )}
      {showPalette && (
        <CommandPalette
          workspace={workspace}
          onPick={(collectionId, request) => {
            openRequest(collectionId, request);
            setShowPalette(false);
          }}
          onClose={() => setShowPalette(false)}
        />
      )}
      {showHistory && (
        <HistoryOverlay
          history={workspace.history}
          onPick={showHistoryItem}
          onClear={() => void clearHistory()}
          onClose={() => setShowHistory(false)}
        />
      )}
      <UpdateModal
        status={updateStatus}
        open={showUpdate}
        currentVersion={appInfo?.version}
        onClose={() => setShowUpdate(false)}
        onInstall={() => void installUpdate()}
      />
      {consoleOpen && (
        <ConsolePanel entries={consoleEntries} onClear={clearConsole} onClose={() => setConsoleOpen(false)} />
      )}
      {terminalOpen && <TerminalDrawer notify={notify} onClose={() => setTerminalOpen(false)} />}
      {toast && <div className={`toast ${toast.kind}`}>{toast.message}</div>}
      {sendingId && (
        <div className="sending-pill">
          <Loader2 size={13} className="spin" />
          Sending…
          <button onClick={cancelSend}>
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
