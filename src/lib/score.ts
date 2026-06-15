import type { HistoryItem } from "../vite-env";

export type OrbitScore = {
  score: number;
  grade: string;
  label: string;
  reliabilityPct: number;
  stabilityPct: number;
  avgResponseMs: number;
  sampleSize: number;
};

/**
 * Orbit Score blends three signals from the flight recorder:
 *  - Reliability (50%): share of runs that completed with a 2xx/3xx status.
 *  - Schema stability (30%): share of runs whose response schema did not drift.
 *  - Speed (20%): average response time, full marks under 300ms, zero at 3s+.
 */
export function computeOrbitScore(history: HistoryItem[]): OrbitScore {
  const runs = history.filter((item) => item.status > 0 || item.error);
  if (!runs.length) {
    return {
      score: 100,
      grade: "A+",
      label: "Ready for first flight",
      reliabilityPct: 100,
      stabilityPct: 100,
      avgResponseMs: 0,
      sampleSize: 0
    };
  }

  const okRuns = runs.filter((item) => item.ok).length;
  const reliability = okRuns / runs.length;

  const schemaRuns = runs.filter((item) => item.schema);
  const stableRuns = schemaRuns.filter((item) => !(item.schemaDiff || []).length).length;
  const stability = schemaRuns.length ? stableRuns / schemaRuns.length : 1;

  const timedRuns = runs.filter((item) => !item.error);
  const avgMs = timedRuns.length
    ? Math.round(timedRuns.reduce((acc, item) => acc + item.durationMs, 0) / timedRuns.length)
    : 0;
  const speed = avgMs <= 300 ? 1 : avgMs >= 3000 ? 0 : 1 - (avgMs - 300) / 2700;

  const score = Math.round(reliability * 50 + stability * 30 + speed * 20);
  return {
    score,
    grade: gradeFor(score),
    label: labelFor(score),
    reliabilityPct: Math.round(reliability * 100),
    stabilityPct: Math.round(stability * 100),
    avgResponseMs: avgMs,
    sampleSize: runs.length
  };
}

function gradeFor(score: number): string {
  if (score >= 93) return "A+";
  if (score >= 85) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}

function labelFor(score: number): string {
  if (score >= 85) return "Excellent";
  if (score >= 75) return "Good";
  if (score >= 60) return "Fair";
  if (score >= 40) return "Unstable";
  return "Critical";
}

export function scoreColor(score: number): string {
  if (score >= 85) return "#22c55e";
  if (score >= 60) return "#f59e0b";
  return "#ef4444";
}
