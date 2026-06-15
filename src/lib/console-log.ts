import { useCallback, useState } from "react";

export type ConsoleEntryKind = "request" | "script" | "info" | "error";

/** One line in the in-app Console. Request entries carry full request/response detail. */
export type ConsoleEntry = {
  id: string;
  ts: number;
  kind: ConsoleEntryKind;
  // request fields
  method?: string;
  url?: string;
  status?: number;
  statusText?: string;
  ok?: boolean;
  durationMs?: number;
  sizeBytes?: number;
  reqHeaders?: Record<string, string>;
  reqBody?: string | null;
  resHeaders?: Record<string, string>;
  resBody?: string;
  error?: string;
  // script / info fields
  source?: "pre" | "test";
  requestName?: string;
  message?: string;
  lines?: string[];
  /** For data-driven runs: which iteration produced this entry. */
  iteration?: number;
};

export type NewConsoleEntry = Omit<ConsoleEntry, "id" | "ts"> & { ts?: number };

const MAX_ENTRIES = 500;

/** Owns the rolling Console buffer. Capped so a long session can't grow unbounded. */
export function useConsole(max = MAX_ENTRIES) {
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);

  const pushLog = useCallback(
    (entry: NewConsoleEntry) => {
      const full: ConsoleEntry = { id: crypto.randomUUID(), ts: Date.now(), ...entry };
      setEntries((prev) => {
        const next = [...prev, full];
        return next.length > max ? next.slice(next.length - max) : next;
      });
    },
    [max]
  );

  const clearConsole = useCallback(() => setEntries([]), []);

  return { entries, pushLog, clearConsole };
}
