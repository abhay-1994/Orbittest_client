import { describe, expect, it } from "vitest";
import { jsonReport, junitReport, humanReport } from "./reporters";
import type { RunReport } from "./engine";

const report: RunReport = {
  workspace: "ws.json",
  collection: "Smoke",
  environment: "Dev",
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:00.500Z",
  durationMs: 500,
  iterations: 1,
  requests: [
    {
      name: "Get User",
      method: "GET",
      url: "https://x/users/1",
      collection: "Smoke",
      folder: "Users",
      iteration: 1,
      status: 200,
      ok: true,
      durationMs: 120,
      sizeBytes: 42,
      assertions: [
        { name: "status is 200", passed: true },
        { name: "is <500", passed: false, error: "expected 200 to be 500" }
      ],
      logs: []
    }
  ],
  summary: { requests: 1, failedRequests: 0, assertions: 2, passedAssertions: 1, failedAssertions: 1 }
};

describe("jsonReport", () => {
  it("round-trips to a parseable object with the summary", () => {
    const parsed = JSON.parse(jsonReport(report));
    expect(parsed.summary.failedAssertions).toBe(1);
    expect(parsed.requests[0].assertions).toHaveLength(2);
  });
});

describe("junitReport", () => {
  it("emits well-formed counts and a failure element with escaped text", () => {
    const xml = junitReport(report);
    expect(xml).toContain('<testsuites tests="2" failures="1" errors="0"');
    expect(xml).toContain('<testcase classname="Smoke/Users/Get User" name="status is 200" time="0"/>');
    expect(xml).toContain('<failure message="expected 200 to be 500"/>');
  });

  it("uses the Collection/Folder/Request path as classname, omitting a missing folder", () => {
    const xml = junitReport({
      ...report,
      requests: [{ ...report.requests[0], folder: undefined }]
    });
    expect(xml).toContain('classname="Smoke/Get User"');
    expect(xml).not.toContain("GET Get User"); // method is no longer part of the identity
  });

  it("suffixes the iteration onto the classname only for multi-iteration runs", () => {
    const xml = junitReport({
      ...report,
      iterations: 3,
      requests: [{ ...report.requests[0], iteration: 2 }]
    });
    expect(xml).toContain('classname="Smoke/Users/Get User #2"');
  });

  it("escapes XML-special characters", () => {
    const xml = junitReport({
      ...report,
      requests: [
        { ...report.requests[0], assertions: [{ name: "a < b & c", passed: false, error: '"quote"' }] }
      ]
    });
    expect(xml).toContain("a &lt; b &amp; c");
    expect(xml).toContain("&quot;quote&quot;");
  });
});

describe("humanReport", () => {
  it("includes the summary counts", () => {
    const out = humanReport(report);
    expect(out).toContain("1 passed");
    expect(out).toContain("requests:");
  });
});
