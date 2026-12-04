/**
 * Compare two captured Beacon sessions (e.g. before vs after a deploy) by endpoint. Pure function,
 * unit-tested. Endpoints are keyed by `METHOD path`, with numeric / UUID / ObjectId path segments
 * collapsed to `:id` so /users/1 and /users/2 compare as the same endpoint.
 */

export type DiffRow = {
  method: string;
  path: string;
  url?: string;
  status?: number;
  durationMs?: number;
};

export type SessionDiff = {
  added: Array<{ key: string; row: DiffRow }>;
  removed: Array<{ key: string; row: DiffRow }>;
  changed: Array<{
    key: string;
    fromStatus?: number;
    toStatus?: number;
    statusChanged: boolean;
    fromMs?: number;
    toMs?: number;
    latencyDeltaMs: number;
  }>;
  unchanged: number;
};

const ID_SEG =
  /^(\d+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]{24})$/;

export function endpointKey(method: string, path: string): string {
  const norm = (path || "/")
    .split("/")
    .map((seg) => (seg && ID_SEG.test(seg) ? ":id" : seg))
    .join("/");
  return `${(method || "").toUpperCase()} ${norm}`;
}

/** Keep the last-seen row per endpoint key (matches the "most recent wins" intuition). */
function indexByEndpoint(rows: DiffRow[]): Map<string, DiffRow> {
  const map = new Map<string, DiffRow>();
  for (const row of rows) map.set(endpointKey(row.method, row.path), row);
  return map;
}

export function diffSessions(before: DiffRow[], after: DiffRow[]): SessionDiff {
  const a = indexByEndpoint(before || []);
  const b = indexByEndpoint(after || []);
  const diff: SessionDiff = { added: [], removed: [], changed: [], unchanged: 0 };

  for (const [key, row] of b) {
    if (!a.has(key)) diff.added.push({ key, row });
  }
  for (const [key, row] of a) {
    if (!b.has(key)) {
      diff.removed.push({ key, row });
      continue;
    }
    const after_ = b.get(key)!;
    const statusChanged = (row.status ?? 0) !== (after_.status ?? 0);
    const latencyDeltaMs = (after_.durationMs ?? 0) - (row.durationMs ?? 0);
    if (statusChanged) {
      diff.changed.push({
        key,
        fromStatus: row.status,
        toStatus: after_.status,
        statusChanged: true,
        fromMs: row.durationMs,
        toMs: after_.durationMs,
        latencyDeltaMs
      });
    } else {
      diff.unchanged += 1;
    }
  }
  return diff;
}
