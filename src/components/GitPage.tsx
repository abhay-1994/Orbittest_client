import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileDiff,
  GitBranch,
  History,
  KeyRound,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  Satellite,
  Settings as SettingsIcon,
  UploadCloud
} from "lucide-react";
import type {
  GitCallConfig,
  GitCommitInfo,
  GitConfig,
  GitFileChange,
  GitStatus,
  Workspace
} from "../vite-env";
import { diffStat, lineDiff, type DiffLine } from "../lib/linediff";
import { collectionVarReport } from "../lib/collection-vars";
import { auditUnflaggedSecrets, formatSecretAudit, type SecretAuditScope } from "../lib/variable-audit";
import type { VarScope } from "../lib/variable-scan";
import { relativeTime } from "../lib/model";
import { confirmDialog } from "../lib/confirm";

const SCOPE_TAG: Record<VarScope, { label: string; cls: string }> = {
  collection: { label: "Collection", cls: "c" },
  environment: { label: "Environment", cls: "e" },
  global: { label: "Global", cls: "g" },
  local: { label: "Local", cls: "l" },
  dynamic: { label: "Dynamic", cls: "d" }
};

function scopeTag(scope: VarScope | null): { label: string; cls: string } {
  return scope ? SCOPE_TAG[scope] : { label: "Unresolved", cls: "u" };
}

function truncate(value: string, max = 48): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

type Props = {
  workspace: Workspace;
  onSaveConfig: (config: GitConfig) => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
};

type View = "changes" | "collections" | "history" | "settings";

const DEFAULT_CONFIG: GitConfig = { remoteUrl: "", branch: "main", authorName: "", authorEmail: "" };

const STATE_LABEL: Record<string, string> = { added: "A", modified: "M", deleted: "D" };

/** "https://github.com/you/repo.git" → "you/repo". */
function shortRepo(url: string): string {
  const match = url.match(/[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/);
  return match ? match[1] : url;
}

/** Up to two uppercase initials from an author name (or the first chars of an email). */
function initials(name: string): string {
  const clean = (name || "").trim();
  if (!clean) return "?";
  const handle = clean.includes("@") ? clean.split("@")[0] : clean;
  const parts = handle.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || handle.slice(0, 2).toUpperCase();
}

/** Stable HSL color from a string, so each author gets a consistent avatar tint. */
function colorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return `hsl(${Math.abs(hash) % 360} 55% 45%)`;
}

export function GitPage({ workspace, onSaveConfig, notify }: Props) {
  const [view, setView] = useState<View>("changes");
  const [config, setConfig] = useState<GitConfig>({ ...DEFAULT_CONFIG, ...(workspace.git || {}) });
  const [token, setToken] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ path: string; rows: DiffLine[] } | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);
  const [expandedCol, setExpandedCol] = useState<Record<string, boolean>>({});
  const [includeShared, setIncludeShared] = useState<Record<string, boolean>>({});

  const environment = workspace.environments.find((env) => env.id === workspace.activeEnvironmentId) || null;

  const patch = (next: Partial<GitConfig>) => setConfig((prev) => ({ ...prev, ...next }));
  const cfg = (): GitCallConfig => ({ ...config });

  const loadHistory = useCallback(
    async (override?: GitConfig) => {
      const result = await window.orbit.git.history({ ...(override || config) });
      if (result.ok) setCommits(result.commits);
      setHistoryLoaded(true);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [config]
  );

  const refresh = useCallback(
    async (override?: GitConfig) => {
      const useCfg = override || config;
      setHasToken(await window.orbit.git.hasToken());
      setStatus(await window.orbit.git.status({ ...useCfg }));
    },
    [config]
  );

  useEffect(() => {
    void refresh({ ...DEFAULT_CONFIG, ...(workspace.git || {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function goView(next: View) {
    setView(next);
    if (next === "history" && !historyLoaded) void loadHistory();
  }

  // Run a git op with a busy guard, then refresh status (and history if a commit may have changed it).
  async function run(
    label: string,
    op: () => Promise<{ ok: boolean; error?: string }>,
    onOk?: () => void,
    alsoHistory = false
  ) {
    setBusy(label);
    try {
      const result = await op();
      if (result.ok) onOk?.();
      else if (result.error) notify(result.error, "error");
      await refresh();
      if (alsoHistory) await loadHistory();
      return result;
    } finally {
      setBusy(null);
    }
  }

  const stageOne = (path: string) => run("stage", () => window.orbit.git.stage(cfg(), path));
  const unstageOne = (path: string) => run("unstage", () => window.orbit.git.unstage(cfg(), path));
  const stageAll = () => run("stageAll", () => window.orbit.git.stageAll(cfg()));
  const unstageAll = () => run("unstageAll", () => window.orbit.git.unstageAll(cfg()));

  async function openDiff(path: string) {
    setSelectedFile(path);
    setDiff(null);
    setDiffBusy(true);
    try {
      const result = await window.orbit.git.diffFile(cfg(), path);
      if (result.ok) setDiff({ path, rows: lineDiff(result.head, result.work) });
      else notify(result.error, "error");
    } finally {
      setDiffBusy(false);
    }
  }

  function closeDiff() {
    setSelectedFile(null);
    setDiff(null);
  }

  function saveConfig() {
    onSaveConfig(config);
    notify("Source control settings saved.", "success");
    void refresh();
  }

  async function saveToken() {
    const value = token.trim();
    if (!value) return;
    await window.orbit.git.setToken(value);
    setToken("");
    setHasToken(true);
    notify("GitHub token saved (encrypted on this machine).", "success");
  }

  async function removeToken() {
    await window.orbit.git.clearToken();
    setHasToken(false);
    notify("GitHub token removed.");
  }

  async function commit() {
    await run(
      "commit",
      () => window.orbit.git.commit({ ...cfg(), message }),
      () => {
        notify("Committed staged changes.", "success");
        setMessage("");
        closeDiff();
      },
      true
    );
  }

  // Pushes redact variables flagged secret — an unflagged secret-looking value would reach
  // the remote in clear text, so ask before letting one through.
  function confirmSecretAudit(scope?: SecretAuditScope): boolean {
    const hits = auditUnflaggedSecrets(workspace, scope);
    return !hits.length || confirmDialog(formatSecretAudit("this push", hits));
  }

  async function push() {
    if (!config.remoteUrl.trim()) return notify("Set a GitHub repository URL in Settings first.", "error");
    if (!hasToken) return notify("Add a GitHub token in Settings first.", "error");
    if (!confirmSecretAudit()) return;
    await run(
      "push",
      () => window.orbit.git.push(cfg()),
      () => notify(`Pushed to ${config.branch}.`, "success")
    );
  }

  async function commitAndPush() {
    if (!config.remoteUrl.trim()) return notify("Set a GitHub repository URL in Settings first.", "error");
    if (!hasToken) return notify("Add a GitHub token in Settings first.", "error");
    if (!confirmSecretAudit()) return;
    onSaveConfig(config);
    await run(
      "commitAndPush",
      () => window.orbit.git.commitAndPush({ ...cfg(), message }),
      () => {
        notify("Committed and pushed.", "success");
        setMessage("");
        closeDiff();
      },
      true
    );
  }

  async function pushCollection(collectionId: string, shared: boolean, name: string) {
    if (!config.remoteUrl.trim()) return notify("Set a GitHub repository URL in Settings first.", "error");
    if (!hasToken) return notify("Add a GitHub token in Settings first.", "error");
    if (!confirmSecretAudit({ collectionId, includeShared: shared })) return;
    onSaveConfig(config);
    await run(
      "pushCollection",
      () => window.orbit.git.commitAndPushCollection(cfg(), collectionId, shared),
      () => notify(`Pushed collection “${name}”.`, "success"),
      true
    );
  }

  const files: GitFileChange[] = status?.ok ? status.files : [];
  const staged = files.filter((f) => f.staged);
  const unstaged = files.filter((f) => f.unstaged);
  const lastCommit = status?.ok ? status.lastCommit : null;
  const configured = Boolean(config.remoteUrl.trim());
  const loading = busy !== null;

  // Header status chip — honest without a network fetch: clean vs N local change(s).
  const chip =
    status && !status.ok
      ? { cls: "error", text: "Error" }
      : files.length === 0
        ? { cls: "clean", text: "Up to date" }
        : { cls: "changes", text: `${files.length} change${files.length === 1 ? "" : "s"}` };

  function fileRow(file: GitFileChange, kind: "staged" | "unstaged") {
    return (
      <div
        key={`${kind}-${file.path}`}
        className={`git-row k-${file.state} ${selectedFile === file.path ? "active" : ""}`}
      >
        <span className="git-row-state" title={file.state}>
          {STATE_LABEL[file.state] || "?"}
        </span>
        <button
          className="git-row-path"
          title={`View diff · ${file.path}`}
          onClick={() => void openDiff(file.path)}
        >
          {file.path}
        </button>
        {kind === "unstaged" ? (
          <button
            className="git-row-btn"
            title="Stage"
            disabled={loading}
            onClick={() => void stageOne(file.path)}
          >
            <Plus size={14} />
          </button>
        ) : (
          <button
            className="git-row-btn"
            title="Unstage"
            disabled={loading}
            onClick={() => void unstageOne(file.path)}
          >
            <Minus size={14} />
          </button>
        )}
      </div>
    );
  }

  function renderDiff() {
    const stat = diff ? diffStat(diff.rows) : { added: 0, removed: 0 };
    return (
      <div className="git-diff">
        <div className="git-diff-bar">
          <button className="git-diff-back" onClick={closeDiff}>
            <ArrowLeft size={14} /> Back
          </button>
          <code className="git-diff-path">{selectedFile}</code>
          {diff && (
            <span className="git-diff-stat">
              <span className="add">+{stat.added}</span>
              <span className="del">−{stat.removed}</span>
            </span>
          )}
        </div>
        <div className="git-diff-body">
          {diffBusy ? (
            <div className="git-group-empty">Loading diff…</div>
          ) : diff && diff.rows.length ? (
            diff.rows.map((row, index) => (
              <div key={index} className={`diff-line ${row.type}`}>
                <span className="diff-sign">{row.type === "add" ? "+" : row.type === "del" ? "−" : " "}</span>
                <code>{row.text || " "}</code>
              </div>
            ))
          ) : (
            <div className="git-group-empty">No differences for this file.</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <main className="git-page">
      <header className="git-page-head">
        <div className="git-page-title">
          <GitBranch size={16} />
          <strong>Source Control</strong>
          <span className={`git-chip ${chip.cls}`}>{chip.text}</span>
          {configured && (
            <span className="git-page-repo" title={config.remoteUrl}>
              {shortRepo(config.remoteUrl)}
              <span className="git-page-branch">{config.branch || "main"}</span>
            </span>
          )}
        </div>
        <div className="git-page-tabs">
          <button className={view === "changes" ? "active" : ""} onClick={() => goView("changes")}>
            <FileDiff size={13} /> Changes
          </button>
          <button className={view === "collections" ? "active" : ""} onClick={() => goView("collections")}>
            <Layers size={13} /> Collections
          </button>
          <button className={view === "history" ? "active" : ""} onClick={() => goView("history")}>
            <History size={13} /> History
          </button>
          <button className={view === "settings" ? "active" : ""} onClick={() => goView("settings")}>
            <SettingsIcon size={13} /> Settings
          </button>
          <button
            className="icon-btn"
            title="Refresh"
            disabled={loading}
            onClick={() => {
              void refresh();
              if (view === "history") void loadHistory();
            }}
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} />
          </button>
        </div>
      </header>

      {view === "changes" &&
        (selectedFile ? (
          renderDiff()
        ) : (
          <div className="git-page-body">
            {!configured && (
              <div className="git-banner">
                No repository configured yet.{" "}
                <button className="git-link" onClick={() => goView("settings")}>
                  Open Settings
                </button>{" "}
                to add your GitHub repo and token.
              </div>
            )}
            {status && !status.ok && <div className="git-banner error">{status.error}</div>}

            <div className="git-commit-bar">
              <input
                className="set-text"
                value={message}
                spellCheck={false}
                placeholder="Commit message"
                onChange={(event) => setMessage(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void commit();
                }}
              />
              <button
                className="set-btn"
                disabled={loading || !staged.length}
                onClick={() => void commit()}
                title="Commit staged changes"
              >
                <Check size={14} /> Commit
              </button>
              <button
                className="set-btn"
                disabled={loading || !configured}
                onClick={() => void push()}
                title="Push to GitHub"
              >
                <UploadCloud size={14} className={busy === "push" ? "spin" : ""} /> Push
              </button>
              <button
                className="set-btn primary"
                disabled={loading || !configured}
                onClick={() => void commitAndPush()}
                title="Stage all, commit, and push"
              >
                Commit &amp; Push
              </button>
            </div>

            <div className="git-group-head">
              <span>Staged Changes</span>
              <span className="git-group-count">{staged.length}</span>
              {staged.length > 0 && (
                <button className="git-group-action" disabled={loading} onClick={() => void unstageAll()}>
                  Unstage all
                </button>
              )}
            </div>
            <div className="git-group-list">
              {staged.length ? (
                staged.map((file) => fileRow(file, "staged"))
              ) : (
                <div className="git-group-empty">No staged changes</div>
              )}
            </div>

            <div className="git-group-head">
              <span>Changes</span>
              <span className="git-group-count">{unstaged.length}</span>
              {unstaged.length > 0 && (
                <button className="git-group-action" disabled={loading} onClick={() => void stageAll()}>
                  Stage all
                </button>
              )}
            </div>
            <div className="git-group-list">
              {unstaged.length ? (
                unstaged.map((file) => fileRow(file, "unstaged"))
              ) : (
                <div className="git-group-empty">
                  {loading ? "Working…" : "No changes — your workspace matches the last commit."}
                </div>
              )}
            </div>

            {lastCommit && (
              <div className="git-last-commit">
                Last commit <code>{lastCommit.oid}</code> · {lastCommit.message || "(no message)"}
                {lastCommit.author ? ` · ${lastCommit.author}` : ""}
              </div>
            )}
          </div>
        ))}

      {view === "history" && (
        <div className="git-page-body">
          {commits.length ? (
            <div className="git-history">
              {commits.map((c) => (
                <div className="git-commit-row" key={c.oid}>
                  <span className="git-avatar" style={{ background: colorFor(c.author || c.email || c.oid) }}>
                    {initials(c.author || c.email || "")}
                  </span>
                  <div className="git-commit-main">
                    <div className="git-commit-msg" title={c.message}>
                      {c.message || "(no message)"}
                    </div>
                    <div className="git-commit-meta">
                      {c.author || "Unknown"} · {relativeTime(c.when)}
                    </div>
                  </div>
                  <code className="git-commit-sha">{c.oid}</code>
                </div>
              ))}
            </div>
          ) : (
            <div className="git-group-empty">
              {historyLoaded ? "No commits yet — commit your first change in the Changes tab." : "Loading…"}
            </div>
          )}
        </div>
      )}

      {view === "collections" && (
        <div className="git-page-body">
          <p className="set-note">
            Push a single collection to GitHub. The collection's own variables are saved inside its file;
            referenced Environment/Global variables live in the shared files and can be pushed alongside it.
          </p>
          {workspace.collections.length ? (
            workspace.collections.map((collection) => {
              const report = collectionVarReport(workspace, collection, environment);
              const open = Boolean(expandedCol[collection.id]);
              const shared = includeShared[collection.id] ?? true;
              return (
                <div key={collection.id} className="git-col-card">
                  <div
                    className="git-col-head"
                    onClick={() => setExpandedCol((prev) => ({ ...prev, [collection.id]: !open }))}
                  >
                    {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <Satellite size={14} className="git-col-icon" />
                    <span className="git-col-name">{collection.name}</span>
                    <span className="git-col-chip">{collection.requests.length} requests</span>
                    {report.collectionVars.length > 0 && (
                      <span className="git-col-chip">{report.collectionVars.length} vars</span>
                    )}
                    <button
                      className="set-btn primary git-col-push"
                      disabled={loading || !configured}
                      title="Commit & push just this collection"
                      onClick={(event) => {
                        event.stopPropagation();
                        void pushCollection(collection.id, report.usesShared && shared, collection.name);
                      }}
                    >
                      <UploadCloud size={13} /> Push
                    </button>
                  </div>
                  {open && (
                    <div className="git-col-body">
                      <div className="git-col-subtitle">Collection variables</div>
                      {report.collectionVars.length ? (
                        <div className="git-var-list">
                          {report.collectionVars.map((v) => (
                            <div key={v.id} className="git-var-row">
                              <code className="git-var-key">{v.key}</code>
                              <span className="git-var-val">
                                {v.secret ? "••••••" : truncate(v.value || "")}
                              </span>
                              <span className="git-scope c">Collection</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="set-note muted">No collection-scoped variables.</p>
                      )}

                      <div className="git-col-subtitle">Variables used in requests</div>
                      {report.used.length ? (
                        <div className="git-var-list">
                          {report.used.map((u) => {
                            const tag = scopeTag(u.scope);
                            return (
                              <div key={u.name} className="git-var-row">
                                <code className="git-var-key">{`{{${u.name}}}`}</code>
                                <span className="git-var-val">
                                  {u.secret ? "••••••" : u.value ? truncate(u.value) : ""}
                                </span>
                                <span
                                  className={`git-scope ${tag.cls}`}
                                  title={u.scope ? "" : "Not defined in any scope"}
                                >
                                  {tag.label}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="set-note muted">No variables referenced by this collection.</p>
                      )}

                      {report.usesShared && (
                        <label className="git-col-shared">
                          <input
                            type="checkbox"
                            checked={shared}
                            onChange={(event) =>
                              setIncludeShared((prev) => ({ ...prev, [collection.id]: event.target.checked }))
                            }
                          />
                          Also push shared <code>environments.json</code> &amp; <code>globals.json</code>{" "}
                          (holds the Environment/Global variable values this collection uses)
                        </label>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div className="git-group-empty">No collections in this workspace yet.</div>
          )}
        </div>
      )}

      {view === "settings" && (
        <div className="git-page-body git-settings">
          <p className="set-note">
            Commit and push your workspace (collections, environments &amp; global variables) to a GitHub
            repository. Request history is never included. Two-way sync (pull) is coming later.
          </p>

          <div className="set-group-title">Repository</div>
          <label className="git-field">
            <span>GitHub repository URL</span>
            <input
              className="set-text"
              value={config.remoteUrl}
              spellCheck={false}
              placeholder="https://github.com/you/your-repo.git"
              onChange={(event) => patch({ remoteUrl: event.target.value })}
            />
          </label>
          <div className="git-field-row">
            <label className="git-field">
              <span>Branch</span>
              <input
                className="set-text"
                value={config.branch}
                spellCheck={false}
                placeholder="main"
                onChange={(event) => patch({ branch: event.target.value })}
              />
            </label>
            <label className="git-field">
              <span>Author name</span>
              <input
                className="set-text"
                value={config.authorName}
                spellCheck={false}
                placeholder="Your Name"
                onChange={(event) => patch({ authorName: event.target.value })}
              />
            </label>
            <label className="git-field">
              <span>Author email</span>
              <input
                className="set-text"
                value={config.authorEmail}
                spellCheck={false}
                placeholder="you@example.com"
                onChange={(event) => patch({ authorEmail: event.target.value })}
              />
            </label>
          </div>
          <div className="git-actions-row">
            <button className="set-btn" onClick={saveConfig}>
              Save settings
            </button>
          </div>

          <div className="set-group-title">
            <KeyRound size={13} /> GitHub access token
          </div>
          <p className="set-note">
            A fine-grained personal access token with <strong>Contents: Read and write</strong> on the repo.
            Stored encrypted on this machine (OS keychain) — it never enters the workspace file or a commit.
          </p>
          {hasToken ? (
            <div className="git-token-saved">
              <span className="git-token-ok">
                <CheckCircle2 size={14} /> Token saved
              </span>
              <button className="set-btn danger" onClick={() => void removeToken()}>
                Remove token
              </button>
            </div>
          ) : (
            <div className="git-field-row">
              <input
                className="set-text git-token-input"
                type="password"
                value={token}
                spellCheck={false}
                placeholder="github_pat_… / ghp_…"
                onChange={(event) => setToken(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && void saveToken()}
              />
              <button className="set-btn" onClick={() => void saveToken()} disabled={!token.trim()}>
                Save token
              </button>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
