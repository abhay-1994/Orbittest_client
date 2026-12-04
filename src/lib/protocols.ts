/**
 * Protocol-awareness helpers for Beacon: recognise GraphQL operations and parse Server-Sent Events.
 * Pure functions (no I/O) so they're easy to unit-test and safe in the renderer.
 */

export type GraphQLInfo = {
  isGraphQL: boolean;
  operationType?: "query" | "mutation" | "subscription";
  operationName?: string;
};

/**
 * Detect a GraphQL operation from a request. GraphQL rides over HTTP POST with a JSON body shaped
 * `{ query, operationName?, variables? }` (or an array for batched ops), usually to a `/graphql`
 * endpoint. We pull out the operation type + name so the capture list can show "mutation CreateUser"
 * instead of an opaque "POST /graphql".
 */
export function detectGraphQL(
  method: string,
  url: string,
  headers: Record<string, string>,
  body: string
): GraphQLInfo {
  const m = (method || "").toUpperCase();
  const contentType =
    Object.entries(headers || {}).find(([k]) => k.toLowerCase() === "content-type")?.[1] || "";
  const looksLikeEndpoint = /graphql/i.test(url);
  if (m !== "POST" && !looksLikeEndpoint) return { isGraphQL: false };

  let query = "";
  let opName = "";
  if (body) {
    try {
      const parsed = JSON.parse(body);
      const first = Array.isArray(parsed) ? parsed[0] : parsed;
      if (first && typeof first.query === "string") {
        query = first.query;
        opName = typeof first.operationName === "string" ? first.operationName : "";
      }
    } catch {
      if (/application\/graphql/i.test(contentType)) query = body;
    }
  }
  if (!query && !looksLikeEndpoint) return { isGraphQL: false };

  const match = /\b(query|mutation|subscription)\b\s*([A-Za-z0-9_]*)/.exec(query);
  const operationType =
    (match?.[1] as GraphQLInfo["operationType"]) || (query.trim().startsWith("{") ? "query" : undefined);
  const operationName = opName || match?.[2] || undefined;
  return {
    isGraphQL: Boolean(query) || looksLikeEndpoint,
    operationType,
    operationName: operationName || undefined
  };
}

export function isSse(mime: string): boolean {
  return /text\/event-stream/i.test(mime || "");
}

export type SseEvent = { event?: string; id?: string; data: string };

/**
 * Parse a Server-Sent Events stream body into discrete events. Events are separated by a blank
 * line; within an event, `data:`/`event:`/`id:` fields accumulate (multiple `data:` lines join with
 * newlines, per the SSE spec). Lines starting with `:` are comments and ignored.
 */
export function parseSse(body: string): SseEvent[] {
  if (!body) return [];
  const events: SseEvent[] = [];
  for (const block of body.split(/\r?\n\r?\n/)) {
    if (!block.trim()) continue;
    const dataLines: string[] = [];
    const ev: SseEvent = { data: "" };
    let any = false;
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith(":")) continue;
      const idx = line.indexOf(":");
      const field = idx === -1 ? line : line.slice(0, idx);
      const value = idx === -1 ? "" : line.slice(idx + 1).replace(/^ /, "");
      if (field === "data") {
        dataLines.push(value);
        any = true;
      } else if (field === "event") {
        ev.event = value;
        any = true;
      } else if (field === "id") {
        ev.id = value;
        any = true;
      }
    }
    if (any) {
      ev.data = dataLines.join("\n");
      events.push(ev);
    }
  }
  return events;
}
