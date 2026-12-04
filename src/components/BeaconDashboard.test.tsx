// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { BeaconDashboard } from "./BeaconDashboard";
import type { BeaconLifetime, BeaconRow } from "../vite-env";

beforeAll(() => {
  // jsdom doesn't implement scrollIntoView; the scope picker calls it when navigating options.
  Element.prototype.scrollIntoView = vi.fn();
});

let seq = 0;
function row(over: Partial<BeaconRow> = {}): BeaconRow {
  seq += 1;
  return {
    id: `r${seq}`,
    seq,
    ts: 1_000_000 + seq * 1000,
    method: "GET",
    scheme: "https",
    host: "alpha.com",
    path: "/v1/items",
    url: "https://alpha.com/v1/items",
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

function statValue(container: HTMLElement, label: string): string | undefined {
  const card = Array.from(container.querySelectorAll<HTMLElement>(".bd-stat")).find((c) =>
    c.textContent?.includes(label)
  );
  return card?.querySelector<HTMLElement>(".bd-stat-value")?.textContent ?? undefined;
}

describe("<BeaconDashboard>", () => {
  it("shows an empty state when there are no transactions", () => {
    const { getByText } = render(<BeaconDashboard rows={[]} running={false} />);
    expect(getByText("No analytics in this window")).toBeInTheDocument();
  });

  it("renders headline metrics from the captured rows", () => {
    const rows = [row(), row(), row({ ok: false, status: 500 }), row({ ok: false, status: 404 })];
    const { container } = render(<BeaconDashboard rows={rows} running />);
    expect(statValue(container, "Requests")).toBe("4");
    // 2 of 4 failed → 50%
    expect(statValue(container, "Error rate")).toBe("50%");
  });

  it("prefers whole-session lifetime totals over the buffer when unfiltered", () => {
    const rows = [row(), row()]; // only 2 in the live buffer
    const lifetime: BeaconLifetime = {
      transactions: 5000,
      tunnels: 12,
      errors: 250,
      bytesIn: 9_000_000,
      bytesOut: 1_000_000,
      durSum: 500_000,
      durMax: 4200,
      status: { "2xx": 4500, "3xx": 250, "4xx": 150, "5xx": 100, err: 0 },
      latHist: [1000, 1500, 1000, 500, 500, 300, 100, 50, 30, 20],
      edges: [50, 100, 200, 300, 500, 800, 1200, 2000, 5000],
      firstTs: 0,
      lastTs: 60_000,
      capped: true
    };
    const { container, getByText } = render(<BeaconDashboard rows={rows} running lifetime={lifetime} />);
    // Cards reflect the 5000-request session, not the 2 buffered rows.
    expect(statValue(container, "Requests")).toBe("5.0k");
    expect(getByText(/whole-session totals/i)).toBeInTheDocument();
  });

  it("re-scopes every metric when a site is picked from the dropdown", () => {
    const rows = [
      row({ host: "alpha.com" }),
      row({ host: "alpha.com" }),
      row({ host: "alpha.com" }),
      row({ host: "beta.com" })
    ];
    const { container } = render(<BeaconDashboard rows={rows} running />);
    expect(statValue(container, "Requests")).toBe("4");

    fireEvent.click(container.querySelector(".bd-scope-btn")!);
    const betaOption = Array.from(container.querySelectorAll<HTMLElement>(".bd-scope-opt")).find((o) =>
      o.textContent?.includes("beta.com")
    );
    expect(betaOption).toBeTruthy();
    fireEvent.click(betaOption!);

    expect(statValue(container, "Requests")).toBe("1");
  });

  it("drills into a request when a Recent-errors row is clicked", () => {
    const onInspect = vi.fn();
    const rows = [row(), row({ id: "boom", ok: false, status: 500, host: "beta.com", path: "/checkout" })];
    const { getAllByTitle } = render(<BeaconDashboard rows={rows} running onInspect={onInspect} />);
    const inspectables = getAllByTitle("Open in Traffic");
    fireEvent.click(inspectables[0]);
    expect(onInspect).toHaveBeenCalledTimes(1);
    expect(typeof onInspect.mock.calls[0][0]).toBe("string");
  });

  it("filters to a host when an endpoint row is clicked", () => {
    const onFilterHost = vi.fn();
    const rows = [row({ host: "alpha.com" }), row({ host: "beta.com" })];
    const { container } = render(<BeaconDashboard rows={rows} running onFilterHost={onFilterHost} />);
    const epRow = container.querySelector<HTMLElement>(".bd-table-row");
    fireEvent.click(epRow!);
    expect(onFilterHost).toHaveBeenCalledTimes(1);
  });

  it("surfaces exposed secrets found in traffic", () => {
    const rows = [row(), row({ id: "leak", secrets: ["Bearer token in request"] })];
    const { getByText, getAllByText } = render(<BeaconDashboard rows={rows} running />);
    expect(getByText("Exposed secrets in traffic")).toBeInTheDocument();
    expect(getByText(/Bearer token in request/)).toBeInTheDocument();
    expect(getAllByText("1 affected").length).toBeGreaterThan(0);
  });

  it("renders all analysis panels without crashing on varied traffic", () => {
    const rows = [
      row({ mime: "application/json", resBytes: 100 }),
      row({ mime: "image/png", resBytes: 50000, cacheControl: false }),
      row({ mime: "text/css", resBytes: 80 * 1024, resEncoded: false }),
      row({ host: "www.google-analytics.com" }),
      row({ ok: false, status: 500 })
    ];
    const { getByText } = render(<BeaconDashboard rows={rows} running />);
    expect(getByText("Content types")).toBeInTheDocument();
    expect(getByText("Third-party traffic")).toBeInTheDocument();
    expect(getByText("Compression & cache")).toBeInTheDocument();
    expect(getByText("Health map")).toBeInTheDocument();
    expect(getByText("Bandwidth")).toBeInTheDocument();
  });

  it("raises an alert banner when a threshold is breached", () => {
    const rows = [row({ ok: false, status: 500 }), row({ ok: false, status: 500 })]; // 100% errors
    const { container, getByText } = render(<BeaconDashboard rows={rows} running />);
    const checkbox = container.querySelector<HTMLInputElement>(".bd-mon-alert input[type=checkbox]");
    fireEvent.click(checkbox!);
    expect(getByText(/exceeds 5%/)).toBeInTheDocument();
  });

  it("sets a baseline and shows deltas", () => {
    const rows = [row(), row()];
    const { getByText } = render(<BeaconDashboard rows={rows} running />);
    fireEvent.click(getByText(/Set baseline/));
    expect(getByText(/vs baseline/)).toBeInTheDocument();
  });
});
