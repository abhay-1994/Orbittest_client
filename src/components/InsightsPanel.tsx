import React, { useMemo, useState } from "react";
import { Radar, ShieldAlert, ShieldCheck, X } from "lucide-react";
import type { HistoryItem } from "../vite-env";
import { computeOrbitScore, scoreColor } from "../lib/score";
import { formatClock, methodClass, methodShort, relativeTime, statusClass } from "../lib/model";

type Props = {
  history: HistoryItem[];
  response: HistoryItem | null;
  onSelectHistory: (item: HistoryItem) => void;
  onViewDrift: () => void;
  onViewAllHistory: () => void;
  onClose: () => void;
};

function ScoreGauge({ score }: { score: number }) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const color = scoreColor(score);
  return (
    <svg className="score-gauge" viewBox="0 0 84 84" width="84" height="84">
      <circle cx="42" cy="42" r={radius} fill="none" stroke="#1c2435" strokeWidth="7" />
      <circle
        cx="42"
        cy="42"
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - score / 100)}
        transform="rotate(-90 42 42)"
      />
      <text x="42" y="48" textAnchor="middle" className="score-number">
        {score}
      </text>
    </svg>
  );
}

export function InsightsPanel({
  history,
  response,
  onSelectHistory,
  onViewDrift,
  onViewAllHistory,
  onClose
}: Props) {
  const [showScoreDetails, setShowScoreDetails] = useState(false);
  const [showScanReport, setShowScanReport] = useState(false);

  const score = useMemo(() => computeOrbitScore(history), [history]);

  const previousRun = useMemo(
    () =>
      response
        ? history.find(
            (item) => item.requestId === response.requestId && item.id !== response.id && !item.error
          )
        : null,
    [history, response]
  );

  const driftCounts = useMemo(() => {
    const diff = response?.schemaDiff || [];
    return {
      added: diff.filter((entry) => entry.kind === "added").length,
      removed: diff.filter((entry) => entry.kind === "removed").length,
      modified: diff.filter((entry) => entry.kind !== "added" && entry.kind !== "removed").length
    };
  }, [response]);

  const totalDrift = driftCounts.added + driftCounts.removed + driftCounts.modified;
  const findings = response?.secretFindings || [];

  return (
    <aside className="insights-panel">
      <div className="insights-head">
        <span>Insights</span>
        <button className="icon-btn" onClick={onClose} title="Hide insights">
          <X size={14} />
        </button>
      </div>

      <div className="insights-scroll">
        <section className="insight-card">
          <div className="card-title">Orbit Score</div>
          <div className="score-layout">
            <ScoreGauge score={score.score} />
            <div className="score-side">
              <div className="score-grade-row">
                <span className="score-label" style={{ color: scoreColor(score.score) }}>
                  {score.label}
                </span>
                <span className="grade-chip" style={{ background: scoreColor(score.score) }}>
                  {score.grade}
                </span>
              </div>
              <div className="score-metric">
                <span>Reliability</span>
                <strong>{score.reliabilityPct}%</strong>
              </div>
              <div className="score-metric">
                <span>Schema Stability</span>
                <strong>{score.stabilityPct}%</strong>
              </div>
              <div className="score-metric">
                <span>Avg Response Time</span>
                <strong>{score.avgResponseMs ? `${score.avgResponseMs} ms` : "—"}</strong>
              </div>
            </div>
          </div>
          <button className="card-link" onClick={() => setShowScoreDetails(!showScoreDetails)}>
            See scoring details →
          </button>
          {showScoreDetails && (
            <p className="card-note">
              Computed from {score.sampleSize || "no"} recorded run(s): reliability (2xx/3xx rate) weighs 50%,
              schema stability (runs without drift) 30%, and speed (full marks under 300 ms) 20%.
            </p>
          )}
        </section>

        <section className="insight-card">
          <div className="card-title">Contract Drift Radar</div>
          {response ? (
            <>
              <div className={`card-status ${totalDrift ? "warn" : "ok"}`}>
                <Radar size={16} />
                <div>
                  <strong>{totalDrift ? `${totalDrift} schema change(s)` : "No breaking changes"}</strong>
                  <small>
                    {previousRun
                      ? `Compared to ${formatClock(previousRun.createdAt)} (${relativeTime(previousRun.createdAt)})`
                      : "First recorded run for this request"}
                  </small>
                </div>
              </div>
              <div className="drift-chips">
                <span className={`chip ${driftCounts.added ? "added" : ""}`}>{driftCounts.added} Added</span>
                <span className={`chip ${driftCounts.removed ? "removed" : ""}`}>
                  {driftCounts.removed} Removed
                </span>
                <span className={`chip ${driftCounts.modified ? "modified" : ""}`}>
                  {driftCounts.modified} Modified
                </span>
              </div>
              <button className="card-button" onClick={onViewDrift} disabled={!response}>
                View Changes
              </button>
            </>
          ) : (
            <p className="card-note">Send a request to start tracking response schema changes.</p>
          )}
        </section>

        <section className="insight-card">
          <div className="card-title">Secret Guard</div>
          {response ? (
            <>
              <div className={`card-status ${findings.length ? "warn" : "ok"}`}>
                {findings.length ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
                <div>
                  <strong>
                    {findings.length ? `${findings.length} potential secret(s)` : "No secrets detected"}
                  </strong>
                  <small>Scanned response, headers &amp; URL</small>
                </div>
              </div>
              <button className="card-link" onClick={() => setShowScanReport(!showScanReport)}>
                View Scan Report →
              </button>
              {showScanReport && (
                <div className="scan-report">
                  {findings.length ? (
                    findings.map((finding) => (
                      <div key={finding.id} className="scan-finding">
                        <ShieldAlert size={12} />
                        {finding.label}
                      </div>
                    ))
                  ) : (
                    <p className="card-note">
                      Last scan found no bearer tokens, JWTs, AWS keys, private keys, or password-like values.
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="card-note">Each response is scanned for leaked credentials automatically.</p>
          )}
        </section>

        <section className="insight-card">
          <div className="card-title">Flight Recorder</div>
          <div className="card-subtitle">{history.length} requests recorded</div>
          <div className="recorder-list">
            {history.slice(0, 6).map((item) => (
              <button
                key={item.id}
                className={`recorder-row ${response?.id === item.id ? "active" : ""}`}
                onClick={() => onSelectHistory(item)}
                title={item.url}
              >
                <span className={`method-badge ${methodClass(item.method)}`}>{methodShort(item.method)}</span>
                <span className="recorder-name">{item.requestName}</span>
                <span className={`recorder-status ${statusClass(item.status)}`}>{item.status || "ERR"}</span>
                <span className="recorder-ms">{item.durationMs} ms</span>
                <span className="recorder-time">{formatClock(item.createdAt)}</span>
              </button>
            ))}
            {!history.length && <p className="card-note">Every send lands here automatically.</p>}
          </div>
          {history.length > 0 && (
            <button className="card-button" onClick={onViewAllHistory}>
              View All History →
            </button>
          )}
        </section>
      </div>
    </aside>
  );
}
