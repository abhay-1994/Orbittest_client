import type { HistoryItem } from "../vite-env";

const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/json": "json",
  "application/xml": "xml",
  "text/xml": "xml",
  "text/html": "html",
  "text/plain": "txt",
  "text/csv": "csv",
  "image/svg+xml": "svg",
  "image/jpeg": "jpg",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "audio/mpeg": "mp3"
};

/** Best-effort file extension for a download filename, from a lookup table with a fallback to
 *  the content-type's subtype (e.g. "image/png" -> "png"). */
export function extensionFromContentType(contentType: string): string {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (EXTENSION_BY_CONTENT_TYPE[type]) return EXTENSION_BY_CONTENT_TYPE[type];
  const subtype = type.split("/")[1] || "";
  const cleaned = subtype.replace(/^x-/, "").replace(/\+.*$/, "");
  return /^[a-z0-9]+$/.test(cleaned) ? cleaned : "bin";
}

/** Parses filename / filename* (RFC 5987) off a Content-Disposition header, e.g.
 *  `attachment; filename="report.pdf"` or `attachment; filename*=UTF-8''report.pdf`. */
export function filenameFromDisposition(disposition?: string): string | null {
  if (!disposition) return null;
  const star = /filename\*\s*=\s*(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through to plain filename */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1].trim() : null;
}

/** The filename a response should be saved as: the server's own suggestion (Content-Disposition)
 *  when present, otherwise a generated name with an extension inferred from Content-Type. */
export function suggestedFileName(item: HistoryItem): string {
  const contentType = item.headers["content-type"] || "";
  const disposition = item.headers["content-disposition"];
  return (
    filenameFromDisposition(disposition) ||
    `orbittest_client-response-${item.id.slice(0, 8)}.${extensionFromContentType(contentType || "application/json")}`
  );
}

export type SaveResponseResult = { ok: boolean; path?: string; error?: string; canceled?: boolean };

/** Saves a response body to disk via the native Save dialog — text or binary alike, since
 *  binary bodies are already carried as base64 (see `bodyEncoding`) to survive the IPC round trip intact. */
export async function saveResponseToFile(
  item: HistoryItem,
  fileName = suggestedFileName(item)
): Promise<SaveResponseResult> {
  return window.orbit.io.saveResponseFile({
    fileName,
    content: item.rawBody,
    encoding: item.bodyEncoding === "base64" ? "base64" : "utf8"
  });
}
