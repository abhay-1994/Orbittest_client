import { describe, expect, it } from "vitest";
import { buildXtermTheme, isLightColor, parseColor } from "./terminal-theme";

const reader = (vars: Record<string, string>) => (name: string) => vars[name] || "";

describe("parseColor", () => {
  it("parses 6-digit hex", () => {
    expect(parseColor("#0b0f19")).toEqual([11, 15, 25]);
    expect(parseColor("  #FFFFFF ")).toEqual([255, 255, 255]);
  });

  it("parses 3-digit hex", () => {
    expect(parseColor("#fff")).toEqual([255, 255, 255]);
    expect(parseColor("#08c")).toEqual([0, 136, 204]);
  });

  it("parses rgb() and rgba()", () => {
    expect(parseColor("rgb(34, 197, 94)")).toEqual([34, 197, 94]);
    expect(parseColor("rgba(34, 197, 94, 0.14)")).toEqual([34, 197, 94]);
  });

  it("rejects garbage", () => {
    expect(parseColor("")).toBeNull();
    expect(parseColor("tomato")).toBeNull();
    expect(parseColor("#12")).toBeNull();
    expect(parseColor("rgb(999, 0, 0)")).toBeNull();
  });
});

describe("isLightColor", () => {
  it("classifies light and dark backgrounds", () => {
    expect(isLightColor("#ffffff")).toBe(true);
    expect(isLightColor("#eef1f6")).toBe(true); // Orbit Light --bg-inset
    expect(isLightColor("#0b0f19")).toBe(false); // Orbit Dark --bg-inset
    expect(isLightColor("#000000")).toBe(false);
  });

  it("treats unparseable input as dark (safe default)", () => {
    expect(isLightColor("not-a-color")).toBe(false);
  });
});

describe("buildXtermTheme", () => {
  it("derives the dark theme from app CSS variables", () => {
    const theme = buildXtermTheme(
      reader({ "--bg-inset": "#0b0f19", "--text": "#dce4f2", "--accent": "#3b82f6" })
    );
    expect(theme.background).toBe("#0b0f19");
    expect(theme.foreground).toBe("#dce4f2");
    expect(theme.cursor).toBe("#3b82f6"); // follows the accent setting
    expect(theme.cursorAccent).toBe(theme.background);
    expect(theme.green).toBe("#22c55e"); // vivid dark-theme ANSI ramp
  });

  it("switches to the legible ANSI ramp on light backgrounds", () => {
    const theme = buildXtermTheme(
      reader({ "--bg-inset": "#eef1f6", "--text": "#11161f", "--accent": "#22c55e" })
    );
    expect(theme.background).toBe("#eef1f6");
    expect(theme.green).toBe("#15803d"); // darker green for light backgrounds
    expect(theme.brightWhite).toBe("#111827");
  });

  it("falls back to Orbit Dark defaults when variables are missing", () => {
    const theme = buildXtermTheme(reader({}));
    expect(theme.background).toBe("#0b0f19");
    expect(theme.foreground).toBe("#dce4f2");
    expect(theme.cursor).toBe("#22c55e");
  });

  it("trims whitespace that getComputedStyle returns around var values", () => {
    const theme = buildXtermTheme(reader({ "--bg-inset": " #0a0d15 " }));
    expect(theme.background).toBe("#0a0d15");
  });
});
