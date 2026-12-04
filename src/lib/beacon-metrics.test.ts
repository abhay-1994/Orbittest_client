import { describe, expect, it } from "vitest";
import {
  classifyThirdParty,
  compressionAudit,
  computeMetrics,
  contentFamily,
  contentTypeBreakdown,
  entityGroups,
  groupedErrors,
  heaviest,
  normalizePath,
  percentile,
  recentFailures,
  registrableDomain,
  rowInScope,
  secretFindings,
  slowest,
  statusClassOf,
  summarizeLifetime,
  type LifetimeRaw
} from "./beacon-metrics";
import type { BeaconRow } from "../vite-env";

let seq = 0;
function row(over: Partial<BeaconRow> = {}): BeaconRow {
  seq += 1;
  return {
    id: `r${seq}`,
    seq,
    ts: 1_000_000 + seq * 1000,
    method: "GET",
    scheme: "https",
    host: "api.example.com",
    path: "/v1/items",
    url: "https://api.example.com/v1/items",
    status: 200,
    ok: true,
    tunnel: false,
    decrypted: true,
    mime: "application/json",
    durationMs: 100,
    resBytes: 1000,
    error: null,
    secrets: [],
    resEncoded: true,
    cacheControl: true,
    ...over
  };
}

describe("percentile", () => {
  it("returns 0 for an empty set", () => {
    expect(percentile([], 95)).toBe(0);
  });

  it("uses nearest-rank", () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(data, 50)).toBe(5);
    expect(percentile(data, 90)).toBe(9);
    expect(percentile(data, 100)).toBe(10);
    expect(percentile(data, 0)).toBe(1);
  });
});

describe("statusClassOf", () => {
  it("classifies by code and error flag", () => {
    expect(statusClassOf({ status: 200, error: null })).toBe("2xx");
    expect(statusClassOf({ status: 301, error: null })).toBe("3xx");
    expect(statusClassOf({ status: 404, error: null })).toBe("4xx");
    expect(statusClassOf({ status: 503, error: null })).toBe("5xx");
    expect(statusClassOf({ status: 0, error: "boom" })).toBe("err");
    expect(statusClassOf({ status: 200, error: "boom" })).toBe("err");
  });
});

describe("normalizePath", () => {
  it("templatizes ids, uuids and hashes; drops query", () => {
    expect(normalizePath("/users/12345?x=1")).toBe("/users/:id");
    expect(normalizePath("/u/3f8b9a0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c")).toBe("/u/:uuid");
    expect(normalizePath("/blob/deadbeefdeadbeef99")).toBe("/blob/:hash");
    expect(normalizePath("/v1/items")).toBe("/v1/items");
  });

  it("aggregates concrete ids to one template", () => {
    expect(normalizePath("/users/1")).toBe(normalizePath("/users/2"));
  });
});

describe("computeMetrics", () => {
  it("returns an all-zero summary for no rows", () => {
    const m = computeMetrics([]);
    expect(m.summary.total).toBe(0);
    expect(m.summary.errorRate).toBe(0);
    expect(m.summary.apdex).toBe(0);
    expect(m.endpoints).toHaveLength(0);
    expect(m.hosts).toHaveLength(0);
  });

  it("excludes blind tunnels from transaction maths but counts them", () => {
    const rows = [
      row({ durationMs: 100 }),
      row({ tunnel: true, method: "CONNECT", durationMs: 999999, status: 200, ok: true })
    ];
    const m = computeMetrics(rows);
    expect(m.summary.total).toBe(1);
    expect(m.summary.tunnels).toBe(1);
    expect(m.summary.maxLatency).toBe(100); // tunnel duration must not leak in
  });

  it("computes error rate from the ok flag", () => {
    const rows = [
      row({ ok: true, status: 200 }),
      row({ ok: true, status: 200 }),
      row({ ok: false, status: 500 }),
      row({ ok: false, status: 404 })
    ];
    const m = computeMetrics(rows);
    expect(m.summary.total).toBe(4);
    expect(m.summary.okCount).toBe(2);
    expect(m.summary.errorCount).toBe(2);
    expect(m.summary.errorRate).toBeCloseTo(0.5, 5);
  });

  it("scores Apdex against the threshold (satisfied + tolerating/2)", () => {
    const rows = [
      row({ durationMs: 100 }), // satisfied (<=500)
      row({ durationMs: 400 }), // satisfied
      row({ durationMs: 1500 }), // tolerating (<=2000)
      row({ durationMs: 9000 }) // frustrated
    ];
    const m = computeMetrics(rows, { apdexT: 500 });
    // (2 + 1/2) / 4 = 0.625
    expect(m.summary.apdex).toBeCloseTo(0.625, 5);
    expect(m.summary.apdexT).toBe(500);
  });

  it("computes latency percentiles over transactions", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row({ durationMs: (i + 1) * 10 }));
    const m = computeMetrics(rows);
    expect(m.summary.latency.p50).toBe(50);
    expect(m.summary.latency.p90).toBe(90);
    expect(m.summary.maxLatency).toBe(100);
    expect(m.summary.avgLatency).toBeCloseTo(55, 5);
  });

  it("derives requests-per-minute from the captured span", () => {
    // 7 requests spanning exactly 60s → 6 gaps... use explicit timestamps for clarity.
    const rows = [
      row({ ts: 0, durationMs: 10 }),
      row({ ts: 30000, durationMs: 10 }),
      row({ ts: 60000, durationMs: 10 })
    ];
    const m = computeMetrics(rows);
    expect(m.summary.windowMs).toBe(60000);
    expect(m.summary.rpm).toBeCloseTo(3, 5); // 3 requests over a 1-minute window
  });

  it("buckets a status mix and drops empty classes", () => {
    const rows = [row({ status: 200, ok: true }), row({ status: 500, ok: false })];
    const m = computeMetrics(rows);
    const keys = m.status.map((s) => s.key);
    expect(keys).toContain("2xx");
    expect(keys).toContain("5xx");
    expect(keys).not.toContain("3xx");
  });

  it("groups endpoints by method+host+template and ranks by volume", () => {
    const rows = [
      row({ method: "GET", path: "/users/1" }),
      row({ method: "GET", path: "/users/2" }),
      row({ method: "GET", path: "/users/3" }),
      row({ method: "POST", path: "/orders", ok: false, status: 500 })
    ];
    const m = computeMetrics(rows);
    expect(m.endpoints[0].path).toBe("/users/:id");
    expect(m.endpoints[0].count).toBe(3);
    const orders = m.endpoints.find((e) => e.method === "POST");
    expect(orders?.errorRate).toBe(1);
  });

  it("aggregates hosts and strips ports", () => {
    const rows = [
      row({ host: "api.example.com:443" }),
      row({ host: "api.example.com" }),
      row({ host: "cdn.example.com", resBytes: 5000 })
    ];
    const m = computeMetrics(rows);
    const api = m.hosts.find((h) => h.host === "api.example.com");
    expect(api?.count).toBe(2);
    expect(m.hosts.find((h) => h.host === "cdn.example.com")?.bytes).toBe(5000);
  });

  it("produces a histogram that accounts for every transaction", () => {
    const rows = [row({ durationMs: 10 }), row({ durationMs: 250 }), row({ durationMs: 9000 })];
    const m = computeMetrics(rows);
    const total = m.histogram.reduce((sum, b) => sum + b.count, 0);
    expect(total).toBe(3);
    expect(m.histogram[m.histogram.length - 1].count).toBe(1); // the 9000ms outlier lands in the top bin
  });

  it("builds a non-empty time series whose counts sum to the transaction total", () => {
    const rows = Array.from({ length: 20 }, (_, i) => row({ ts: i * 2000, durationMs: 50 }));
    const m = computeMetrics(rows);
    expect(m.series.length).toBeGreaterThan(0);
    const counted = m.series.reduce((sum, b) => sum + b.count, 0);
    expect(counted).toBe(20);
    expect(m.series[0].p50).toBeGreaterThanOrEqual(0);
    expect(m.series[0].p99).toBeGreaterThanOrEqual(0);
  });
});

describe("slowest / recentFailures", () => {
  it("returns the slowest transactions first and ignores tunnels", () => {
    const rows = [
      row({ durationMs: 100 }),
      row({ durationMs: 900 }),
      row({ durationMs: 400 }),
      row({ tunnel: true, durationMs: 99999 })
    ];
    const top = slowest(rows, 2);
    expect(top).toHaveLength(2);
    expect(top[0].durationMs).toBe(900);
    expect(top[1].durationMs).toBe(400);
    expect(top.every((r) => !r.tunnel)).toBe(true);
  });

  it("returns only failures, newest first", () => {
    const rows = [
      row({ ts: 1, ok: true, status: 200 }),
      row({ ts: 2, ok: false, status: 500 }),
      row({ ts: 3, ok: false, status: 404 })
    ];
    const fails = recentFailures(rows);
    expect(fails).toHaveLength(2);
    expect(fails[0].ts).toBe(3);
    expect(fails.every((r) => !r.ok)).toBe(true);
  });

  it("does not mutate the input array", () => {
    const rows = [row({ durationMs: 10 }), row({ durationMs: 20 })];
    const before = rows.map((r) => r.id);
    slowest(rows);
    recentFailures(rows);
    expect(rows.map((r) => r.id)).toEqual(before);
  });
});

describe("registrableDomain", () => {
  it("collapses subdomains to the registrable domain", () => {
    expect(registrableDomain("api.stripe.com")).toBe("stripe.com");
    expect(registrableDomain("a.b.c.example.com")).toBe("example.com");
    expect(registrableDomain("example.com")).toBe("example.com");
  });

  it("handles multi-label public suffixes", () => {
    expect(registrableDomain("api.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("shop.mystore.com.au")).toBe("mystore.com.au");
  });

  it("passes through IPs, localhost and ports", () => {
    expect(registrableDomain("127.0.0.1")).toBe("127.0.0.1");
    expect(registrableDomain("localhost")).toBe("localhost");
    expect(registrableDomain("api.stripe.com:443")).toBe("stripe.com");
  });
});

describe("entityGroups / rowInScope", () => {
  it("groups by domain, clustering subdomains and ignoring tunnels", () => {
    const rows = [
      row({ host: "api.stripe.com" }),
      row({ host: "cdn.stripe.com" }),
      row({ host: "api.github.com" }),
      row({ host: "secure.example.com:443", tunnel: true, method: "CONNECT" })
    ];
    const groups = entityGroups(rows, "domain");
    expect(groups[0]).toMatchObject({ key: "stripe.com", count: 2 });
    expect(groups.find((g) => g.key === "github.com")?.count).toBe(1);
    expect(groups.some((g) => g.key.includes("example"))).toBe(false); // tunnel-only host excluded
  });

  it("groups by exact host when in host mode and strips ports", () => {
    const rows = [
      row({ host: "api.stripe.com:443" }),
      row({ host: "api.stripe.com" }),
      row({ host: "cdn.stripe.com" })
    ];
    const groups = entityGroups(rows, "host");
    expect(groups.find((g) => g.key === "api.stripe.com")?.count).toBe(2);
    expect(groups.find((g) => g.key === "cdn.stripe.com")?.count).toBe(1);
  });

  it("tracks error rate per group", () => {
    const rows = [row({ host: "api.x.com", ok: true }), row({ host: "api.x.com", ok: false, status: 500 })];
    expect(entityGroups(rows, "domain")[0].errorRate).toBeCloseTo(0.5, 5);
  });

  it("rowInScope matches by domain and host, and passes all when unscoped", () => {
    const r = row({ host: "api.stripe.com:443" });
    expect(rowInScope(r, "domain", null)).toBe(true);
    expect(rowInScope(r, "domain", "stripe.com")).toBe(true);
    expect(rowInScope(r, "domain", "github.com")).toBe(false);
    expect(rowInScope(r, "host", "api.stripe.com")).toBe(true);
    expect(rowInScope(r, "host", "cdn.stripe.com")).toBe(false);
  });
});

describe("summarizeLifetime", () => {
  const edges = [50, 100, 200, 300, 500, 800, 1200, 2000, 5000];

  function raw(over: Partial<LifetimeRaw> = {}): LifetimeRaw {
    return {
      transactions: 0,
      tunnels: 0,
      errors: 0,
      bytesIn: 0,
      bytesOut: 0,
      durSum: 0,
      durMax: 0,
      status: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, err: 0 },
      latHist: new Array(edges.length + 1).fill(0),
      edges,
      firstTs: 0,
      lastTs: 0,
      capped: false,
      ...over
    };
  }

  it("returns an all-zero summary for an empty session", () => {
    const s = summarizeLifetime(raw());
    expect(s.total).toBe(0);
    expect(s.errorRate).toBe(0);
    expect(s.apdex).toBe(0);
    expect(s.latency.p95).toBe(0);
  });

  it("computes totals, error rate and throughput from aggregates", () => {
    const s = summarizeLifetime(
      raw({
        transactions: 1000,
        tunnels: 50,
        durSum: 120000,
        durMax: 4000,
        bytesIn: 2_000_000,
        status: { "2xx": 900, "3xx": 20, "4xx": 50, "5xx": 25, err: 5 },
        firstTs: 0,
        lastTs: 120000 // 2 minutes
      })
    );
    expect(s.total).toBe(1000);
    expect(s.tunnels).toBe(50);
    expect(s.okCount).toBe(920);
    expect(s.errorCount).toBe(80);
    expect(s.errorRate).toBeCloseTo(0.08, 5);
    expect(s.avgLatency).toBeCloseTo(120, 5);
    expect(s.rpm).toBeCloseTo(500, 5); // 1000 over 2 minutes
    expect(s.bytes).toBe(2_000_000);
    expect(s.maxLatency).toBe(4000);
  });

  it("estimates percentiles from the histogram within the right bucket", () => {
    // 100 samples all in the 200–300ms bucket (index 3).
    const latHist = new Array(edges.length + 1).fill(0);
    latHist[3] = 100;
    const s = summarizeLifetime(raw({ transactions: 100, durMax: 290, latHist }));
    expect(s.latency.p50).toBeGreaterThanOrEqual(200);
    expect(s.latency.p95).toBeLessThanOrEqual(300);
  });

  it("scores Apdex from the histogram against T", () => {
    // 50 fast (<50ms, satisfied), 50 in 800–1200 (tolerating at T=500 since 1200 ≤ 2000).
    const latHist = new Array(edges.length + 1).fill(0);
    latHist[0] = 50;
    latHist[6] = 50;
    const s = summarizeLifetime(raw({ transactions: 100, latHist }), 500);
    // (50 satisfied + 50/2 tolerating) / 100 = 0.75
    expect(s.apdex).toBeCloseTo(0.75, 5);
  });
});

describe("contentTypeBreakdown", () => {
  it("maps mimes to families and sums bytes", () => {
    expect(contentFamily("application/json; charset=utf-8")).toBe("JSON");
    expect(contentFamily("image/png")).toBe("Image");
    expect(contentFamily("font/woff2")).toBe("Font");
    expect(contentFamily("")).toBe("Other");
    const rows = [
      row({ mime: "application/json", resBytes: 100 }),
      row({ mime: "application/json", resBytes: 200 }),
      row({ mime: "image/png", resBytes: 5000 })
    ];
    const out = contentTypeBreakdown(rows);
    expect(out[0].family).toBe("Image"); // sorted by bytes
    expect(out.find((d) => d.family === "JSON")).toMatchObject({ count: 2, bytes: 300 });
  });
});

describe("heaviest", () => {
  it("returns the largest responses first, ignoring tunnels", () => {
    const rows = [row({ resBytes: 10 }), row({ resBytes: 9000 }), row({ tunnel: true, resBytes: 99999 })];
    const top = heaviest(rows, 5);
    expect(top[0].resBytes).toBe(9000);
    expect(top.every((r) => !r.tunnel)).toBe(true);
  });
});

describe("groupedErrors", () => {
  it("aggregates failures by endpoint+status and keeps a sample id", () => {
    const rows = [
      row({ id: "a", ok: false, status: 500, path: "/orders/1" }),
      row({ id: "b", ok: false, status: 500, path: "/orders/2", ts: 99 }),
      row({ id: "c", ok: false, status: 404, path: "/orders/3" }),
      row({ ok: true, status: 200 })
    ];
    const groups = groupedErrors(rows);
    const five = groups.find((g) => g.label === "500");
    expect(five?.count).toBe(2);
    expect(five?.path).toBe("/orders/:id");
    expect(typeof five?.sampleId).toBe("string");
    expect(groups.some((g) => g.label === "404")).toBe(true);
  });
});

describe("classifyThirdParty", () => {
  it("splits first-party, trackers and others", () => {
    const rows = [
      row({ host: "api.myapp.com" }),
      row({ host: "api.myapp.com" }),
      row({ host: "api.myapp.com" }),
      row({ host: "www.google-analytics.com" }),
      row({ host: "cdn.somelib.com" })
    ];
    const report = classifyThirdParty(rows);
    expect(report.firstParty).toBe("myapp.com");
    expect(report.trackerRequests).toBe(1);
    expect(report.thirdPartyRequests).toBe(2); // GA + somelib (everything not first-party)
    expect(report.domains.find((d) => d.domain === "google-analytics.com")?.category).toBe("tracker");
  });
});

describe("compressionAudit", () => {
  it("flags large uncompressed text and uncacheable static assets", () => {
    const rows = [
      row({ mime: "application/json", resBytes: 80 * 1024, resEncoded: false, cacheControl: true }),
      row({ mime: "application/json", resBytes: 80 * 1024, resEncoded: true, cacheControl: true }), // compressed → ok
      row({ mime: "text/css", resBytes: 2000, resEncoded: true, cacheControl: false }) // static, no cache
    ];
    const audit = compressionAudit(rows);
    expect(audit.uncompressed).toHaveLength(1);
    expect(audit.uncompressedBytes).toBe(80 * 1024);
    expect(audit.uncacheable.some((f) => f.mime === "text/css")).toBe(true);
  });
});

describe("secretFindings", () => {
  it("groups findings by label and lists affected exchanges", () => {
    const rows = [
      row({ id: "x", secrets: ["Bearer token in request"] }),
      row({ id: "y", secrets: ["Bearer token in request", "JWT detected"] }),
      row({ id: "z", secrets: [] })
    ];
    const report = secretFindings(rows);
    expect(report.affectedCount).toBe(2);
    expect(report.groups.find((g) => g.label === "Bearer token in request")?.count).toBe(2);
    expect(report.groups.find((g) => g.label === "JWT detected")?.count).toBe(1);
  });
});
