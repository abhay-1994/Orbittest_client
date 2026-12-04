import { describe, expect, it } from "vitest";
import { diffSessions, endpointKey } from "./session-diff";

describe("endpointKey", () => {
  it("collapses id-like path segments", () => {
    expect(endpointKey("get", "/users/42/orders/507f1f77bcf86cd799439011")).toBe("GET /users/:id/orders/:id");
    expect(endpointKey("POST", "/login")).toBe("POST /login");
  });
});

describe("diffSessions", () => {
  const before = [
    { method: "GET", path: "/users/1", status: 200, durationMs: 100 },
    { method: "GET", path: "/orders", status: 200, durationMs: 50 },
    { method: "DELETE", path: "/legacy", status: 200, durationMs: 30 }
  ];
  const after = [
    { method: "GET", path: "/users/2", status: 500, durationMs: 300 }, // status + latency changed (same endpoint)
    { method: "GET", path: "/orders", status: 200, durationMs: 55 }, // unchanged (status same)
    { method: "POST", path: "/checkout", status: 201, durationMs: 80 } // added
  ];

  it("detects added, removed, and status-changed endpoints", () => {
    const d = diffSessions(before, after);
    expect(d.added.map((x) => x.key)).toContain("POST /checkout");
    expect(d.removed.map((x) => x.key)).toContain("DELETE /legacy");
    const changed = d.changed.find((c) => c.key === "GET /users/:id");
    expect(changed).toBeDefined();
    expect(changed!.fromStatus).toBe(200);
    expect(changed!.toStatus).toBe(500);
    expect(changed!.latencyDeltaMs).toBe(200);
  });

  it("counts status-stable endpoints as unchanged", () => {
    const d = diffSessions(before, after);
    expect(d.unchanged).toBe(1); // GET /orders
  });

  it("handles empty sessions", () => {
    expect(diffSessions([], []).added).toHaveLength(0);
    expect(diffSessions([], after).added.length).toBe(after.length);
    expect(diffSessions(before, []).removed.length).toBe(before.length);
  });
});
