import { useState } from "react";
import { Cloud, GitBranch, Link2, Loader2, X } from "lucide-react";
import type { Workspace } from "../vite-env";

export type ImportMode = "url" | "github" | "git";

type Props = {
  mode: ImportMode;
  /** True when a GitHub PAT is already stored (offers to reuse it for private repos). */
  hasGitToken: boolean;
  onClose: () => void;
  onImported: (workspace: Workspace, count: number) => void;
};

const META: Record<ImportMode, { title: string; icon: React.ReactNode; placeholder: string; hint: string }> =
  {
    url: {
      title: "Import from URL",
      icon: <Link2 size={16} />,
      placeholder: "https://example.com/collection.json",
      hint: "Fetches a Postman v2.1 or Orbittest collection JSON from the URL."
    },
    github: {
      title: "Import from GitHub",
      icon: <Cloud size={16} />,
      placeholder: "https://github.com/owner/repo",
      hint: "Clones the repo and imports every collection file it finds (e.g. an Orbittest git export)."
    },
    git: {
      title: "Import from Git repository",
      icon: <GitBranch size={16} />,
      placeholder: "https://git.example.com/team/apis.git",
      hint: "Clones the repo over HTTPS and imports every collection file it finds."
    }
  };

export function ImportCollectionModal({ mode, hasGitToken, onClose, onImported }: Props) {
  const meta = META[mode];
  const isGit = mode === "github" || mode === "git";
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [token, setToken] = useState("");
  const [useStored, setUseStored] = useState(hasGitToken);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!url.trim()) {
      setError("Enter a URL.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = isGit
        ? await window.orbit.io.importCollectionGit({
            url: url.trim(),
            branch: branch.trim() || undefined,
            token: token.trim() || undefined,
            useStoredToken: mode === "github" && useStored && !token.trim()
          })
        : await window.orbit.io.importCollectionUrl(url.trim());
      if (result.ok && result.workspace) {
        onImported(result.workspace, result.count || 1);
        onClose();
      } else {
        setError(result.error || "Import failed.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal import-modal">
        <header>
          <strong>
            {meta.icon} {meta.title}
          </strong>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </header>

        <div className="import-body">
          <label className="field-label">
            {isGit ? "Repository URL" : "Collection URL"}
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={meta.placeholder}
              spellCheck={false}
              autoFocus
              onKeyDown={(e) => e.key === "Enter" && !busy && submit()}
            />
          </label>

          {isGit && (
            <>
              <label className="field-label">
                Branch (optional)
                <input
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="default branch"
                  spellCheck={false}
                />
              </label>
              <label className="field-label">
                {mode === "github" ? "Personal access token (for private repos)" : "Access token (optional)"}
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="leave blank for public repos"
                  spellCheck={false}
                />
              </label>
              {mode === "github" && hasGitToken && !token.trim() && (
                <label className="import-check">
                  <input
                    type="checkbox"
                    checked={useStored}
                    onChange={(e) => setUseStored(e.target.checked)}
                  />
                  Use my saved GitHub token
                </label>
              )}
            </>
          )}

          <p className="import-hint">{meta.hint}</p>
          {error && <p className="import-error">{error}</p>}
        </div>

        <footer>
          <button className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary" onClick={submit} disabled={busy}>
            {busy ? <Loader2 size={14} className="spin" /> : null}
            {busy ? "Importing…" : "Import"}
          </button>
        </footer>
      </div>
    </div>
  );
}
