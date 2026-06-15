// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useToast } from "./useToast";

describe("useToast", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("starts with no toast", () => {
    const { result } = renderHook(() => useToast());
    expect(result.current.toast).toBeNull();
  });

  it("notify sets a toast with the given message and kind", () => {
    const { result } = renderHook(() => useToast());
    act(() => result.current.notify("Saved", "success"));
    expect(result.current.toast).toEqual({ message: "Saved", kind: "success" });
  });

  it("defaults the kind to info", () => {
    const { result } = renderHook(() => useToast());
    act(() => result.current.notify("Heads up"));
    expect(result.current.toast?.kind).toBe("info");
  });

  it("auto-dismisses after the timeout", () => {
    const { result } = renderHook(() => useToast());
    act(() => result.current.notify("bye"));
    expect(result.current.toast).not.toBeNull();
    act(() => vi.advanceTimersByTime(3200));
    expect(result.current.toast).toBeNull();
  });

  it("a fresh notify resets the dismiss timer", () => {
    const { result } = renderHook(() => useToast());
    act(() => result.current.notify("first"));
    act(() => vi.advanceTimersByTime(3000));
    act(() => result.current.notify("second"));
    // 3000ms after the second call is still under the 3200ms budget.
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.toast?.message).toBe("second");
    act(() => vi.advanceTimersByTime(300));
    expect(result.current.toast).toBeNull();
  });

  it("keeps a stable notify identity across renders", () => {
    const { result, rerender } = renderHook(() => useToast());
    const first = result.current.notify;
    rerender();
    expect(result.current.notify).toBe(first);
  });
});
