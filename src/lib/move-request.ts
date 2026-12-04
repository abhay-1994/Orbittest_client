import type { ApiRequest, Collection } from "../vite-env";

/** Where a dragged request lands: a collection, optionally inside one of its folders. */
export type MoveTarget = { collectionId: string; folder?: string };

export type MoveResult = {
  collections: Collection[];
  /** The relocated request (same id, folder updated to the target). */
  moved: ApiRequest;
};

/**
 * Move a request to another collection and/or folder, immutably.
 *
 * Folders are derived from each request's `folder` string, so "into a folder" is just
 * setting that field — dropping on a collection itself clears it (collection root).
 * The request keeps its id (open tabs, drafts, and history all key off it) and is
 * appended at the end of the target collection, matching where a new request lands.
 *
 * Returns null when there is nothing to do: unknown source/target/request, or the
 * request already sits exactly where it was dropped.
 */
export function moveRequest(
  collections: Collection[],
  sourceCollectionId: string,
  requestId: string,
  target: MoveTarget
): MoveResult | null {
  const source = collections.find((col) => col.id === sourceCollectionId);
  const destination = collections.find((col) => col.id === target.collectionId);
  const request = source?.requests.find((req) => req.id === requestId);
  if (!source || !destination || !request) return null;

  const targetFolder = (target.folder || "").trim();
  const currentFolder = (request.folder || "").trim();
  if (source.id === destination.id && currentFolder === targetFolder) return null;

  const moved: ApiRequest = { ...request, folder: targetFolder };
  const next = collections.map((col) => {
    // Same-collection folder change: remove + re-append in one pass.
    const requests = col.id === source.id ? col.requests.filter((req) => req.id !== requestId) : col.requests;
    return col.id === destination.id
      ? { ...col, requests: [...requests, moved] }
      : col.id === source.id
        ? { ...col, requests }
        : col;
  });
  return { collections: next, moved };
}
