import { describe, expect, it } from "vitest";
import { moveRequest } from "./move-request";
import type { ApiRequest, Collection } from "../vite-env";

function req(partial: Partial<ApiRequest>): ApiRequest {
  return {
    id: partial.id || "r",
    name: partial.name || "R",
    method: "GET",
    url: "",
    headers: [],
    query: [],
    bodyType: "none",
    body: "",
    formRows: [],
    auth: { type: "none", addTo: "header" },
    ...partial
  };
}

function fixture(): Collection[] {
  return [
    {
      id: "col-a",
      name: "Alpha",
      requests: [req({ id: "r1", name: "Login", folder: "Auth" }), req({ id: "r2", name: "List users" })]
    },
    { id: "col-b", name: "Beta", requests: [req({ id: "r3", name: "Health" })] }
  ];
}

describe("moveRequest", () => {
  it("moves a request to another collection's root, clearing its folder", () => {
    const result = moveRequest(fixture(), "col-a", "r1", { collectionId: "col-b" });
    expect(result).not.toBeNull();
    const [a, b] = result!.collections;
    expect(a.requests.map((r) => r.id)).toEqual(["r2"]);
    expect(b.requests.map((r) => r.id)).toEqual(["r3", "r1"]); // appended at the end
    expect(result!.moved.id).toBe("r1"); // identity survives (tabs/drafts/history key on it)
    expect(result!.moved.folder).toBe("");
  });

  it("moves into a folder of the target collection", () => {
    const result = moveRequest(fixture(), "col-a", "r2", { collectionId: "col-b", folder: "Ops" });
    expect(result!.collections[1].requests.at(-1)?.folder).toBe("Ops");
  });

  it("changes folder within the same collection", () => {
    const result = moveRequest(fixture(), "col-a", "r2", { collectionId: "col-a", folder: "Auth" });
    const a = result!.collections[0];
    expect(a.requests).toHaveLength(2);
    expect(a.requests.find((r) => r.id === "r2")?.folder).toBe("Auth");
  });

  it("is a no-op (null) when dropped exactly where it lives", () => {
    expect(moveRequest(fixture(), "col-a", "r1", { collectionId: "col-a", folder: "Auth" })).toBeNull();
    expect(moveRequest(fixture(), "col-a", "r2", { collectionId: "col-a" })).toBeNull();
    expect(moveRequest(fixture(), "col-a", "r2", { collectionId: "col-a", folder: "  " })).toBeNull(); // blank folder = root
  });

  it("returns null for an unknown request, source, or target", () => {
    expect(moveRequest(fixture(), "col-a", "nope", { collectionId: "col-b" })).toBeNull();
    expect(moveRequest(fixture(), "nope", "r1", { collectionId: "col-b" })).toBeNull();
    expect(moveRequest(fixture(), "col-a", "r1", { collectionId: "nope" })).toBeNull();
  });

  it("does not mutate the input collections", () => {
    const input = fixture();
    const snapshot = JSON.stringify(input);
    moveRequest(input, "col-a", "r1", { collectionId: "col-b", folder: "Ops" });
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("preserves every other field of the moved request", () => {
    const input = fixture();
    input[0].requests[0] = req({
      id: "r1",
      name: "Login",
      folder: "Auth",
      url: "https://x/login",
      testScript: "ot.test('a',()=>{})"
    });
    const result = moveRequest(input, "col-a", "r1", { collectionId: "col-b", folder: "Ops" });
    const moved = result!.collections[1].requests.at(-1)!;
    expect(moved.url).toBe("https://x/login");
    expect(moved.testScript).toBe("ot.test('a',()=>{})");
    expect(moved.name).toBe("Login");
  });
});
