// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Sidebar } from "./Sidebar";
import type { ApiRequest, Workspace } from "../vite-env";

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

function workspace(): Workspace {
  return {
    version: 3,
    workspacePath: "",
    activeEnvironmentId: "",
    globals: [],
    environments: [],
    history: [],
    createdAt: "",
    updatedAt: "",
    collections: [
      { id: "col-a", name: "Alpha", requests: [req({ id: "r1", name: "Login" })] },
      { id: "col-b", name: "Beta", requests: [req({ id: "r2", name: "Health", folder: "Ops" })] }
    ]
  } as unknown as Workspace;
}

function renderSidebar(onMoveRequest = vi.fn()) {
  const noop = vi.fn();
  render(
    <Sidebar
      workspace={workspace()}
      selectedRequestId=""
      filter=""
      ghost={{ running: false, port: null }}
      ghostBusy={false}
      ghostLatency="real"
      onSetGhostLatency={noop}
      onFilter={noop}
      onSelectRequest={noop}
      onAddRequest={noop}
      onAddCollection={noop}
      onOpenCollectionFile={noop}
      onImportFrom={noop}
      onRenameCollection={noop}
      onDeleteCollection={noop}
      onDuplicateCollection={noop}
      onExportCollection={noop}
      onSortCollection={noop}
      onRenameRequest={noop}
      onDuplicateRequest={noop}
      onDeleteRequest={noop}
      onMoveRequest={onMoveRequest}
      onRunCollection={noop}
      onToggleGhost={noop}
      onOpenGhostDashboard={noop}
    />
  );
  return { onMoveRequest };
}

// jsdom has no DataTransfer — a minimal stand-in is enough for these handlers.
function dataTransfer() {
  const store: Record<string, string> = {};
  return {
    setData: (type: string, value: string) => {
      store[type] = value;
    },
    getData: (type: string) => store[type] || "",
    effectAllowed: "",
    dropEffect: ""
  };
}

describe("Sidebar drag & drop", () => {
  it("dropping a request on another collection moves it to that collection's root", () => {
    const { onMoveRequest } = renderSidebar();
    const dt = dataTransfer();
    fireEvent.dragStart(screen.getByText("Login"), { dataTransfer: dt });
    const beta = screen.getByText("Beta").closest(".tree-collection")!;
    fireEvent.dragOver(beta, { dataTransfer: dt });
    fireEvent.drop(beta, { dataTransfer: dt });
    expect(onMoveRequest).toHaveBeenCalledWith("col-a", "r1", { collectionId: "col-b" });
  });

  it("dropping on a folder row moves the request into that folder", () => {
    const { onMoveRequest } = renderSidebar();
    const dt = dataTransfer();
    fireEvent.dragStart(screen.getByText("Login"), { dataTransfer: dt });
    const folder = screen.getByText("Ops").closest(".tree-folder-row")!;
    fireEvent.dragOver(folder, { dataTransfer: dt });
    fireEvent.drop(folder, { dataTransfer: dt });
    expect(onMoveRequest).toHaveBeenCalledWith("col-a", "r1", { collectionId: "col-b", folder: "Ops" });
  });

  it("highlights the hovered drop target while dragging", () => {
    renderSidebar();
    const dt = dataTransfer();
    fireEvent.dragStart(screen.getByText("Login"), { dataTransfer: dt });
    const folder = screen.getByText("Ops").closest(".tree-folder-row")!;
    fireEvent.dragOver(folder, { dataTransfer: dt });
    expect(folder.className).toContain("drop-target");
  });

  it("dropping a request back onto its own spot is a no-op", () => {
    const { onMoveRequest } = renderSidebar();
    const dt = dataTransfer();
    fireEvent.dragStart(screen.getByText("Login"), { dataTransfer: dt });
    const alpha = screen.getByText("Alpha").closest(".tree-collection")!;
    fireEvent.dragOver(alpha, { dataTransfer: dt });
    fireEvent.drop(alpha, { dataTransfer: dt });
    expect(onMoveRequest).not.toHaveBeenCalled();
  });

  it("ignores drags that did not start from a request row (e.g. OS file drags)", () => {
    const { onMoveRequest } = renderSidebar();
    const dt = dataTransfer();
    const beta = screen.getByText("Beta").closest(".tree-collection")!;
    fireEvent.dragOver(beta, { dataTransfer: dt });
    fireEvent.drop(beta, { dataTransfer: dt });
    expect(onMoveRequest).not.toHaveBeenCalled();
  });
});
