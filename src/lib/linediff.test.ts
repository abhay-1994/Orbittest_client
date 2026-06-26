import { describe, expect, it } from "vitest";
import { lineDiff, diffStat } from "./linediff";

describe("lineDiff", () => {
  it("returns all-context when nothing changed", () => {
    const rows = lineDiff("a\nb\nc", "a\nb\nc");
    expect(rows.every((r) => r.type === "ctx")).toBe(true);
    expect(rows).toHaveLength(3);
  });

  it("marks a new file as all additions", () => {
    const rows = lineDiff("", "x\ny");
    expect(rows).toEqual([
      { type: "add", text: "x" },
      { type: "add", text: "y" }
    ]);
  });

  it("marks a deleted file as all removals", () => {
    const rows = lineDiff("x\ny", "");
    expect(rows.every((r) => r.type === "del")).toBe(true);
    expect(rows).toHaveLength(2);
  });

  it("detects an inserted line and keeps surrounding context", () => {
    const rows = lineDiff("a\nc", "a\nb\nc");
    expect(rows).toEqual([
      { type: "ctx", text: "a" },
      { type: "add", text: "b" },
      { type: "ctx", text: "c" }
    ]);
  });

  it("represents a changed line as a delete + add", () => {
    const rows = lineDiff('  "id": 1', '  "id": 2');
    expect(rows).toEqual([
      { type: "del", text: '  "id": 1' },
      { type: "add", text: '  "id": 2' }
    ]);
  });

  it("diffStat counts adds and removes", () => {
    const rows = lineDiff("a\nb", "a\nc\nd");
    expect(diffStat(rows)).toEqual({ added: 2, removed: 1 });
  });

  it("falls back gracefully on very large inputs", () => {
    const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
    const big2 = big + "\nextra";
    const rows = lineDiff(big, big2);
    // Fallback path: everything removed then everything added (no crash / no hang).
    expect(rows.length).toBe(3000 + 3001);
  });
});
