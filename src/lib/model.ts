import type { ApiRequest, KeyValueRow } from "../vite-env";

export function id(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function emptyRow(): KeyValueRow {
  return { id: id("row"), key: "", value: "", enabled: true };
}

export function freshRequest(): ApiRequest {
  return {
    id: id("req"),
    name: "New Request",
    method: "GET",
    url: "",
    headers: [],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none", addTo: "header" }
  };
}

export function formatJson(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2) ?? "";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function methodClass(method: string): string {
  return `m-${method.toLowerCase()}`;
}

export function methodShort(method: string): string {
  return method === "DELETE" ? "DEL" : method === "OPTIONS" ? "OPT" : method;
}

export function statusClass(status: number): string {
  if (status >= 200 && status < 300) return "s-ok";
  if (status >= 300 && status < 400) return "s-redirect";
  if (status >= 400 && status < 500) return "s-client";
  if (status >= 500) return "s-server";
  return "s-error";
}

export function formatClock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatStamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString([], {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
}

export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const deltaSec = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (deltaSec < 60) return "just now";
  if (deltaSec < 3600) return `${Math.floor(deltaSec / 60)}m ago`;
  if (deltaSec < 86400) return `${Math.floor(deltaSec / 3600)}h ago`;
  return `${Math.floor(deltaSec / 86400)}d ago`;
}
