import React, { useMemo } from "react";
import { CheckCircle2, Radar, X } from "lucide-react";
import type { HistoryItem, Workspace } from "../vite-env";
import { formatStamp, methodClass, methodShort, relativeTime } from "../lib/model";

type Props = {
  workspace: Workspace;
  onClose: () => void;
  onOpenRequest: (requestId: string) => void;
};

type DriftRow = {
  requestId: string;
  name: string;
  method: string;
  latest: HistoryItem;
  added: number;
  removed: number;
  modified: number;
};

export function DriftReportModal({ workspace, onClose, onOpenRequest }: Props) {
  const rows = useMemo<DriftRow[]>(() => {
    const seen = new Set<string>();
    const result: DriftRow[] = [];
    // history is newest-first; take the latest successful run per request.
    for (const item of workspace.history) {
      if (item.error || seen.has(item.requestId)) continue;
      seen.add(item.requestId);
      const diff = item.schemaDiff || [];
      if (!diff.length) continue;
      result.push({
        requestId: item.requestId,
        name: item.requestName,
        method: item.method,
        latest: item,
        added: diff.filter((d) => d.kind === "added").length,
        removed: diff.filter((d) => d.kind === "removed").length,
        modified: diff.filter((d) => d.kind !== "added" && d.kind !== "removed").length
      });
    }
    return result;
  }, [workspace.history]);

  const trackedCount = useMemo(() => {
    const ids = new Set<string>();
    for (const item of workspace.history) if (!item.error && item.schema) ids.add(item.requestId);
    return ids.size;
  }, [workspace.history]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal drift-report-modal">
        <header>
          <strong>
            <Radar size={15} /> Contract Drift Report
          </strong>
          <button className="icon-btn" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </header>

        <div className={`drift-report-summary ${rows.length ? "warn" : "ok"}`}>
          {rows.length ? (
            <>
              <Radar size={16} />
              {rows.length} request(s) drifted from their previous run · {trackedCount} tracked
            </>
          ) : (
            <>
              <CheckCircle2 size={16} />
              No drift detected across {trackedCount} tracked request(s) — every response matches its previous
              run.
            </>
          )}
        </div>

        <div className="drift-report-list">
          {rows.map((row) => (
            <div key={row.requestId} className="drift-report-item">
              <button
                className="drift-report-head"
                onClick={() => onOpenRequest(row.requestId)}
                title="Open request"
              >
                <span className={`method-badge ${methodClass(row.method)}`}>{methodShort(row.method)}</span>
                <span className="drift-report-name">{row.name}</span>
                <span className="drift-chips">
                  {row.added > 0 && <span className="chip added">{row.added} added</span>}
                  {row.removed > 0 && <span className="chip removed">{row.removed} removed</span>}
                  {row.modified > 0 && <span className="chip modified">{row.modified} changed</span>}
                </span>
                <span className="drift-report-when" title={formatStamp(row.latest.createdAt)}>
                  {relativeTime(row.latest.createdAt)}
                </span>
              </button>
              <div className="drift-report-changes">
                {row.latest.schemaDiff.map((entry, index) => (
                  <div key={index} className={`drift-entry k-${entry.kind}`}>
                    <span className="drift-kind">{entry.kind}</span>
                    <code className="drift-path">{entry.path}</code>
                    <span className="drift-detail">
                      {entry.kind === "type"
                        ? `${entry.before} → ${entry.after}`
                        : entry.kind === "added"
                          ? entry.after
                          : entry.before}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!rows.length && (
            <div className="set-empty">
              <CheckCircle2 size={26} />
              <strong>All contracts stable</strong>
              <span>
                Send requests over time and Orbittest_Client will flag any response shape that changes here.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
