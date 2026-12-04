import React from "react";
import { ArrowRight, CheckCircle2, Download, Loader2, Rocket, Sparkles, X } from "lucide-react";
import type { UpdateStatus } from "../vite-env";

type Props = {
  status: UpdateStatus | null;
  open: boolean;
  currentVersion?: string;
  onClose: () => void;
  onInstall: () => void;
};

function release(status: UpdateStatus | null) {
  if (status && (status.state === "available" || status.state === "downloaded")) return status;
  return null;
}

export function UpdateModal({ status, open, currentVersion, onClose, onInstall }: Props) {
  if (!open || !status) return null;

  const downloaded = status.state === "downloaded";
  const downloading = status.state === "downloading";
  const rel = release(status);
  const version = rel?.version || "";
  const notes = rel?.releaseNotes || "";

  const title = downloaded
    ? "Update ready to install"
    : downloading
      ? "Downloading update…"
      : "A new version is available";
  const subtitle = downloaded
    ? "The update has been downloaded and verified. Restart to finish installing."
    : downloading
      ? "Hang tight — the new version is downloading in the background."
      : "A newer version of Orbittest_Client is ready. It will download automatically.";

  return (
    <div className="update-overlay" onClick={onClose}>
      <div
        className="update-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <button className="update-close" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>

        <div className="update-hero">
          <div className={`update-glyph ${downloaded ? "ready" : ""}`}>
            {downloaded ? <Rocket size={22} /> : <Sparkles size={22} />}
          </div>
          <div className="update-hero-text">
            <h2>{title}</h2>
            <p>{subtitle}</p>
          </div>
        </div>

        {(currentVersion || version) && (
          <div className="update-flow">
            <span className="update-ver from">v{currentVersion || "—"}</span>
            <ArrowRight size={15} className="update-flow-arrow" />
            <span className="update-ver to">{version ? `v${version}` : "latest"}</span>
            {rel?.releaseDate && (
              <span className="update-date">{new Date(rel.releaseDate).toLocaleDateString()}</span>
            )}
          </div>
        )}

        {notes && (
          <div className="update-notes">
            <div className="update-notes-title">What's new</div>
            <pre className="update-notes-body">{notes}</pre>
          </div>
        )}

        {downloading && (
          <div className="update-progress">
            <div className="update-progress-track">
              <div className="update-progress-bar" style={{ width: `${status.percent}%` }} />
            </div>
            <span className="update-progress-pct">{status.percent}%</span>
          </div>
        )}

        <div className="update-actions">
          {downloaded ? (
            <>
              <button className="update-btn ghost" onClick={onClose}>
                Install on next launch
              </button>
              <button className="update-btn primary" onClick={onInstall}>
                <Rocket size={15} /> Restart &amp; update now
              </button>
            </>
          ) : downloading ? (
            <>
              <span className="update-hint">
                <Loader2 size={13} className="spin" /> Downloading…
              </span>
              <button className="update-btn primary" onClick={onClose}>
                Continue in background
              </button>
            </>
          ) : (
            <>
              <span className="update-hint">
                <Download size={13} /> Will download automatically
              </span>
              <button className="update-btn primary" onClick={onClose}>
                <CheckCircle2 size={15} /> Got it
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
