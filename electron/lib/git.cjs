/**
 * Git / GitHub sync engine (main process).
 *
 * Wraps isomorphic-git (pure JS — no system git, SSH, or native addons) to commit and push the
 * workspace to a GitHub remote over HTTPS. The repository working tree is a managed folder under
 * userData; its contents are the git-friendly snapshot produced by buildGitTree() in
 * import-export.cjs, so commits diff and merge cleanly and never contain run history.
 *
 * Security model (mirrors oauth.cjs):
 *   - The Personal Access Token is NEVER written to the workspace. It lives in an OS-encrypted
 *     store (Electron safeStorage / DPAPI) at userData/orbit-git.dat.
 *   - The renderer only learns whether a token exists (hasToken) — never its value.
 *   - Non-secret config (remote URL, branch, author identity) is persisted in the workspace by
 *     the renderer and passed in on each call.
 */
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const gitClient = require("isomorphic-git");
const httpClient = require("isomorphic-git/http/node");
const { buildGitTree, collectionPathById } = require("./import-export.cjs");

let storePath = null;
let safeStorage = null;
let repoDir = null;

function configure(deps) {
  storePath = deps.storePath || null;
  safeStorage = deps.safeStorage || null;
  repoDir = deps.repoDir || null;
}

// ---------- encrypted token store ({ token?: string }) ----------

function canEncrypt() {
  try {
    return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function readStore() {
  if (!storePath) return {};
  let blob;
  try {
    blob = fs.readFileSync(storePath, "utf8");
  } catch {
    return {};
  }
  try {
    if (blob.startsWith("v1:")) {
      if (!canEncrypt()) return {};
      return JSON.parse(safeStorage.decryptString(Buffer.from(blob.slice(3), "base64")));
    }
    if (blob.startsWith("p1:")) return JSON.parse(Buffer.from(blob.slice(3), "base64").toString("utf8"));
  } catch {
    return {};
  }
  return {};
}

function writeStore(map) {
  if (!storePath) return;
  const json = JSON.stringify(map);
  const blob = canEncrypt()
    ? `v1:${safeStorage.encryptString(json).toString("base64")}`
    : `p1:${Buffer.from(json, "utf8").toString("base64")}`;
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(storePath, blob);
  } catch {
    /* storage failure must never crash the app */
  }
}

function setToken(token) {
  writeStore({ ...readStore(), token: String(token || "") });
  return { ok: true };
}

function clearToken() {
  writeStore({});
  return { ok: true };
}

function getToken() {
  return readStore().token || "";
}

function hasToken() {
  return Boolean(getToken());
}

// ---------- repo helpers ----------

async function isRepo() {
  try {
    await fsp.access(path.join(repoDir, ".git"));
    return true;
  } catch {
    return false;
  }
}

async function ensureRepo(branch) {
  await fsp.mkdir(repoDir, { recursive: true });
  if (!(await isRepo())) {
    await gitClient.init({ fs, dir: repoDir, defaultBranch: branch || "main" });
  }
}

// Write the git-friendly snapshot into the working tree, removing any tracked files that the
// current workspace no longer produces (e.g. a deleted collection) so deletions are committed.
async function syncWorkingTree(workspace) {
  const tree = buildGitTree(workspace);
  const wanted = new Set(tree.map((f) => f.path));
  for (const { path: rel, content } of tree) {
    const target = path.join(repoDir, rel);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, content);
  }
  // Drop stale files previously written by us (collections that were removed).
  const existing = await gitClient.listFiles({ fs, dir: repoDir }).catch(() => []);
  for (const rel of existing) {
    if (!wanted.has(rel)) {
      await fsp.rm(path.join(repoDir, rel), { force: true });
    }
  }
  return wanted;
}

async function readRemoteUrl() {
  try {
    const remotes = await gitClient.listRemotes({ fs, dir: repoDir });
    return remotes.find((r) => r.remote === "origin")?.url || "";
  } catch {
    return "";
  }
}

async function setRemote(url) {
  const current = await readRemoteUrl();
  if (current === url) return;
  if (current) await gitClient.deleteRemote({ fs, dir: repoDir, remote: "origin" });
  if (url) await gitClient.addRemote({ fs, dir: repoDir, remote: "origin", url });
}

/**
 * Base the local branch on the remote tip so the next commit descends from it and the push
 * fast-forwards. Without this, the managed repo is a fresh local history that doesn't descend
 * from the remote, so pushing to any repo that already has commits (e.g. created with a README)
 * is rejected as a non-fast-forward. One-way model: workspace content is still authoritative —
 * syncWorkingTree rewrites our files right after this, so we only adopt the remote's *history*.
 * No-ops when there's no remote/token, when the remote branch doesn't exist yet (empty repo), or
 * when we're already up to date. Network/offline failures are swallowed (local ops still work).
 */
async function syncFromRemote(branch, remoteUrl, token) {
  if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl) || !token) return;
  try {
    await gitClient.fetch({
      fs,
      http: httpClient,
      dir: repoDir,
      url: remoteUrl,
      ref: branch,
      singleBranch: true,
      depth: 1,
      onAuth: () => ({ username: token })
    });
  } catch {
    return; // remote/branch doesn't exist yet (fresh repo) — nothing to base on
  }
  let remoteOid;
  try {
    remoteOid = await gitClient.resolveRef({ fs, dir: repoDir, ref: `refs/remotes/origin/${branch}` });
  } catch {
    return;
  }
  let localOid = null;
  try {
    localOid = await gitClient.resolveRef({ fs, dir: repoDir, ref: branch });
  } catch {
    /* unborn branch — adopt the remote tip below */
  }
  if (localOid === remoteOid) return; // already based on the remote tip
  // Point the local branch at the remote tip and materialise its tree (our files are rewritten next).
  await gitClient.writeRef({ fs, dir: repoDir, ref: `refs/heads/${branch}`, value: remoteOid, force: true });
  await gitClient.checkout({ fs, dir: repoDir, ref: branch, force: true });
}

function mapLogEntry(entry) {
  return {
    oid: entry.oid.slice(0, 7),
    message: (entry.commit.message || "").split("\n")[0],
    author: entry.commit.author?.name || "",
    email: entry.commit.author?.email || "",
    when: new Date((entry.commit.author?.timestamp || 0) * 1000).toISOString()
  };
}

async function lastCommit(branch) {
  try {
    const log = await gitClient.log({ fs, dir: repoDir, ref: branch, depth: 1 });
    return log[0] ? mapLogEntry(log[0]) : null;
  } catch {
    return null;
  }
}

/** Recent commits on the branch (newest first). Empty when the repo has no commits yet. */
async function history(config = {}, depth = 30) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  const branch = config.branch || "main";
  try {
    await ensureRepo(branch);
    let log = [];
    try {
      log = await gitClient.log({ fs, dir: repoDir, ref: branch, depth });
    } catch {
      log = []; // no commits on this branch yet
    }
    return { ok: true, commits: log.map(mapLogEntry) };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

/**
 * Diff one path: the committed (HEAD) version vs the live working-tree version. Returns both as
 * strings so the renderer can render a line diff. Either side is "" when the file is new or deleted.
 */
async function diffFile(workspace, config, filepath) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  try {
    await prepare(workspace, config);
    let work = "";
    try {
      work = await fsp.readFile(path.join(repoDir, filepath), "utf8");
    } catch {
      work = ""; // deleted in the working tree
    }
    let head = "";
    try {
      const oid = await gitClient.resolveRef({ fs, dir: repoDir, ref: "HEAD" });
      const { blob } = await gitClient.readBlob({ fs, dir: repoDir, oid, filepath });
      head = Buffer.from(blob).toString("utf8");
    } catch {
      head = ""; // no HEAD yet, or the file is not in HEAD (newly added)
    }
    return { ok: true, path: filepath, head, work };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

// Prepare the working tree: ensure the repo exists, sync the remote, and write the live workspace
// snapshot to disk. Returns the set of paths the workspace currently produces.
async function prepare(workspace, config = {}) {
  const branch = config.branch || "main";
  await ensureRepo(branch);
  if (config.remoteUrl !== undefined) await setRemote((config.remoteUrl || "").trim());
  return syncWorkingTree(workspace);
}

// Classify a statusMatrix row [filepath, HEAD, workdir, stage] into change info, or null if the
// file is unchanged. `staged` = the index differs from HEAD; `unstaged` = the working tree differs
// from the index (the same file can be both, e.g. staged then edited again).
function classifyRow(row) {
  const filepath = row[0];
  const h = row[1];
  const w = row[2];
  const s = row[3];
  if (h === 1 && w === 1 && s === 1) return null; // unchanged
  let state = "modified";
  if (h === 0) state = "added";
  else if (w === 0) state = "deleted";
  const stagedBaseline = h === 1 ? 1 : 0;
  return { path: filepath, state, staged: s !== stagedBaseline, unstaged: w !== s };
}

async function changedFiles() {
  const matrix = await gitClient.statusMatrix({ fs, dir: repoDir });
  return matrix.map(classifyRow).filter(Boolean);
}

// Stage one path: a removed file is staged as a deletion, otherwise added.
async function stagePath(filepath) {
  let exists = true;
  try {
    await fsp.access(path.join(repoDir, filepath));
  } catch {
    exists = false;
  }
  if (exists) await gitClient.add({ fs, dir: repoDir, filepath });
  else await gitClient.remove({ fs, dir: repoDir, filepath });
}

/**
 * Inspect the working tree against HEAD/index. Initialises the repo and writes the live workspace
 * snapshot first so status reflects current data. Pure status — never commits or pushes.
 */
async function status(workspace, config = {}) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  const branch = config.branch || "main";
  try {
    await prepare(workspace, config);
    const files = await changedFiles();
    return {
      ok: true,
      branch,
      remoteUrl: await readRemoteUrl(),
      hasToken: hasToken(),
      files,
      pending: files.length,
      stagedCount: files.filter((f) => f.staged).length,
      lastCommit: await lastCommit(branch)
    };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

// ---------- staging ----------

async function stage(workspace, config, paths) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  try {
    await prepare(workspace, config);
    for (const p of [].concat(paths || [])) await stagePath(p);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

async function unstage(workspace, config, paths) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  try {
    await prepare(workspace, config);
    for (const p of [].concat(paths || [])) await gitClient.resetIndex({ fs, dir: repoDir, filepath: p });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

async function stageAll(workspace, config) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  try {
    await prepare(workspace, config);
    for (const file of await changedFiles()) if (file.unstaged) await stagePath(file.path);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

async function unstageAll(workspace, config) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  try {
    await prepare(workspace, config);
    for (const file of await changedFiles())
      if (file.staged) await gitClient.resetIndex({ fs, dir: repoDir, filepath: file.path });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

// ---------- commit / push ----------

/** Commit the currently-staged changes. Does not stage or push. */
async function commit(workspace, config = {}) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  const author = {
    name: (config.authorName || "").trim() || "Orbittest",
    email: (config.authorEmail || "").trim() || "orbittest@localhost"
  };
  const message = (config.message || "").trim() || "Update Orbittest workspace";
  try {
    await prepare(workspace, config);
    const staged = (await changedFiles()).filter((f) => f.staged);
    if (!staged.length) return { ok: false, error: "No staged changes to commit. Stage files first." };
    const commitOid = await gitClient.commit({ fs, dir: repoDir, message, author, committer: author });
    return { ok: true, commitOid: commitOid.slice(0, 7) };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

/** Push the local branch to the configured GitHub remote over HTTPS using the stored PAT. */
async function push(config = {}) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  const branch = config.branch || "main";
  const remoteUrl = (config.remoteUrl || "").trim();
  if (!remoteUrl) return { ok: false, error: "Set a GitHub repository URL first." };
  if (!/^https?:\/\//i.test(remoteUrl)) {
    return {
      ok: false,
      error: "Repository URL must be an HTTPS URL (e.g. https://github.com/you/repo.git)."
    };
  }
  const token = getToken();
  if (!token) return { ok: false, error: "Add a GitHub personal access token first." };
  try {
    await ensureRepo(branch);
    await setRemote(remoteUrl);
    const pushed = await pushBranch(branch, remoteUrl, token);
    return { ok: true, pushed };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

/**
 * Commit & push only a specific set of paths (used for per-collection pushes). Unstages everything
 * first so the commit contains exactly these paths and nothing else the user happened to stage.
 */
async function commitAndPushPaths(workspace, config = {}, paths = []) {
  if (!repoDir) return { ok: false, error: "Git engine is not configured." };
  const branch = config.branch || "main";
  const remoteUrl = (config.remoteUrl || "").trim();
  if (!remoteUrl) return { ok: false, error: "Set a GitHub repository URL first." };
  if (!/^https?:\/\//i.test(remoteUrl)) {
    return {
      ok: false,
      error: "Repository URL must be an HTTPS URL (e.g. https://github.com/you/repo.git)."
    };
  }
  const token = getToken();
  if (!token) return { ok: false, error: "Add a GitHub personal access token first." };
  const author = {
    name: (config.authorName || "").trim() || "Orbittest",
    email: (config.authorEmail || "").trim() || "orbittest@localhost"
  };
  const message = (config.message || "").trim() || "Update Orbittest workspace";
  try {
    await ensureRepo(branch);
    await setRemote(remoteUrl);
    // Base on the remote tip so the per-collection push fast-forwards onto existing history.
    await syncFromRemote(branch, remoteUrl, token);
    await prepare(workspace, config);
    // Reset the index so only the requested paths end up in this commit.
    for (const file of await changedFiles())
      if (file.staged) await gitClient.resetIndex({ fs, dir: repoDir, filepath: file.path });
    for (const p of paths) await stagePath(p);
    const stagedNow = (await changedFiles()).filter((f) => f.staged);
    if (!stagedNow.length) {
      const pushed = await pushBranch(branch, remoteUrl, token);
      return { ok: true, pushed, nothingToCommit: true, commitOid: null };
    }
    const commitOid = await gitClient.commit({ fs, dir: repoDir, message, author, committer: author });
    const pushed = await pushBranch(branch, remoteUrl, token);
    return { ok: true, pushed, commitOid: commitOid.slice(0, 7), nothingToCommit: false };
  } catch (error) {
    return { ok: false, error: friendlyGitError(error) };
  }
}

/**
 * Push a single collection: its own file (which already contains the collection's variables) plus
 * the index. When `includeShared` is set, also pushes environments.json / globals.json so the
 * Environment/Global variables the collection references travel with it.
 */
async function commitAndPushCollection(workspace, config = {}, collectionId, includeShared = false) {
  const file = collectionPathById(workspace, collectionId);
  if (!file) return { ok: false, error: "Collection not found." };
  const collection = (workspace.collections || []).find((c) => c.id === collectionId);
  const paths = [file, "orbittest.json"];
  if (includeShared) paths.push("environments.json", "globals.json");
  const message = config.message || `Update collection: ${collection?.name || "collection"}`;
  return commitAndPushPaths(workspace, { ...config, message }, paths);
}

/** Convenience one-click: stage everything, commit, then push. */
async function commitAndPush(workspace, config = {}) {
  // Base the local branch on the remote tip first so the push fast-forwards (otherwise pushing to
  // a repo that already has commits is rejected). Best-effort: offline/empty-repo simply skips.
  const branch = config.branch || "main";
  if (repoDir) {
    try {
      await ensureRepo(branch);
      if (config.remoteUrl) await setRemote((config.remoteUrl || "").trim());
      await syncFromRemote(branch, (config.remoteUrl || "").trim(), getToken());
    } catch {
      /* fall through — push will surface a clear error if the remote truly diverged */
    }
  }
  const staged = await stageAll(workspace, config);
  if (!staged.ok) return staged;
  const committed = await commit(workspace, config);
  if (!committed.ok) {
    // Nothing to commit is not fatal — still try to push so a prior failed push can recover.
    if (committed.error && /no staged changes/i.test(committed.error)) {
      const pushed = await push(config);
      return pushed.ok ? { ...pushed, nothingToCommit: true, commitOid: null } : pushed;
    }
    return committed;
  }
  const pushed = await push(config);
  if (!pushed.ok) return pushed;
  return { ok: true, pushed: pushed.pushed, commitOid: committed.commitOid, nothingToCommit: false };
}

async function pushBranch(branch, remoteUrl, token) {
  await gitClient.push({
    fs,
    http: httpClient,
    dir: repoDir,
    url: remoteUrl,
    remote: "origin",
    ref: branch,
    remoteRef: branch,
    force: false,
    // GitHub accepts the PAT as the HTTPS username over Basic auth.
    onAuth: () => ({ username: token })
  });
  return true;
}

function friendlyGitError(error) {
  const code = error?.code || "";
  const data = error?.data || {};
  const statusCode = data.statusCode || error?.statusCode;
  if (statusCode === 401 || (code === "HttpError" && /401/.test(String(error?.message)))) {
    return "GitHub rejected the token (401). Check that your personal access token is valid and not expired.";
  }
  if (statusCode === 403) {
    return "GitHub denied the push (403). The token needs read/write access to this repository's Contents.";
  }
  if (statusCode === 404) {
    return "Repository not found (404). Check the URL and that the token can access this repo.";
  }
  if (code === "PushRejectedError" || /not a simple fast-forward|rejected/i.test(String(error?.message))) {
    return "Push rejected — the remote has commits this workspace doesn't. Pull/merge on GitHub first (two-way sync is coming).";
  }
  if (
    ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT"].includes(code) ||
    /getaddrinfo|ECONNREFUSED|ETIMEDOUT|network/i.test(String(error?.message))
  ) {
    return "Could not reach GitHub. Check the repository URL and your internet connection.";
  }
  return error?.message || "Git operation failed.";
}

// Clone a repo (shallow) into a temp dir, read every JSON file (bounded), and return them parsed
// so the caller can pick out collection files. Powers "Import collection from Git/GitHub".
async function cloneRepoJson({ url, token, branch, useStoredToken } = {}) {
  if (!url) return { ok: false, error: "Repository URL is required." };
  const os = require("node:os");
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "orbit-clone-"));
  const auth = token || (useStoredToken ? getToken() : "");
  try {
    await gitClient.clone({
      fs,
      http: httpClient,
      dir: tmp,
      url,
      singleBranch: true,
      depth: 1,
      ...(branch ? { ref: branch } : {}),
      ...(auth ? { onAuth: () => ({ username: auth }) } : {})
    });
    const files = [];
    const MAX_FILES = 100;
    const walk = async (rel, depth) => {
      if (files.length >= MAX_FILES || depth > 4) return;
      let entries;
      try {
        entries = await fsp.readdir(path.join(tmp, rel), { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (files.length >= MAX_FILES) break;
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(childRel, depth + 1);
        else if (entry.name.toLowerCase().endsWith(".json")) {
          try {
            files.push({
              name: childRel,
              json: JSON.parse(await fsp.readFile(path.join(tmp, childRel), "utf8"))
            });
          } catch {
            /* skip unparseable JSON */
          }
        }
      }
    };
    await walk("", 0);
    return { ok: true, files };
  } catch (error) {
    return { ok: false, error: `Clone failed: ${error.message}` };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  configure,
  cloneRepoJson,
  setToken,
  clearToken,
  hasToken,
  status,
  stage,
  unstage,
  stageAll,
  unstageAll,
  commit,
  push,
  commitAndPush,
  commitAndPushCollection,
  history,
  diffFile
};
