// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { AppSettings } from "../vite-env";

// applyTheme is hoisted-mocked so we can assert on it without touching the real DOM theme.
const { applyThemeMock } = vi.hoisted(() => ({ applyThemeMock: vi.fn() }));
vi.mock("./theme", () => ({ applyTheme: applyThemeMock }));

import { useAppSettings } from "./useAppSettings";

const baseSettings: AppSettings = {
  httpVersion: "auto",
  requestTimeoutMs: 0,
  maxResponseSizeMb: 50,
  sslVerify: true,
  sslKeyLog: false,
  disableCookies: false,
  responseFormat: "auto",
  proxyUrl: "",
  clientCerts: [],
  theme: "orbit-dark",
  accent: "green"
};

describe("useAppSettings", () => {
  let get: ReturnType<typeof vi.fn>;
  let set: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    applyThemeMock.mockClear();
    get = vi.fn().mockResolvedValue(baseSettings);
    set = vi.fn().mockResolvedValue(baseSettings);
    Reflect.set(window, "orbit", { settings: { get, set } });
  });

  it("loads settings on mount and applies the saved theme", async () => {
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.settings).toEqual(baseSettings));
    expect(applyThemeMock).toHaveBeenCalledWith("orbit-dark", "green");
  });

  it("merges a patch and persists it through the bridge", async () => {
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    act(() => result.current.updateSettings({ requestTimeoutMs: 5000 }));
    expect(result.current.settings?.requestTimeoutMs).toBe(5000);
    expect(set).toHaveBeenCalledWith({ requestTimeoutMs: 5000 });
  });

  it("re-applies the theme only when theme/accent change", async () => {
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    applyThemeMock.mockClear();

    act(() => result.current.updateSettings({ disableCookies: true }));
    expect(applyThemeMock).not.toHaveBeenCalled();

    act(() => result.current.updateSettings({ accent: "blue" }));
    expect(applyThemeMock).toHaveBeenCalledWith("orbit-dark", "blue");
  });
});
