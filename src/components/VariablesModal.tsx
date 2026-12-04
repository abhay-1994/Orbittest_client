import React, { useState } from "react";
import { Download, Globe, Layers, Plus, Satellite, Trash2, X } from "lucide-react";
import type { Collection, Environment, KeyValueRow, Workspace } from "../vite-env";
import { KVEditor } from "./RequestEditor";
import { id } from "../lib/model";

type Tab = "globals" | "environments" | "collections";

type SavePayload = {
  globals: KeyValueRow[];
  environments: Environment[];
  activeEnvironmentId: string;
  collections: Collection[];
};

type Props = {
  workspace: Workspace;
  initialTab?: Tab;
  onClose: () => void;
  onSave: (payload: SavePayload) => void;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
};

export function VariablesModal({ workspace, initialTab = "environments", onClose, onSave, notify }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);

  const [globals, setGlobals] = useState<KeyValueRow[]>(() => structuredClone(workspace.globals || []));
  const [environments, setEnvironments] = useState<Environment[]>(() =>
    structuredClone(workspace.environments)
  );
  const [activeId, setActiveId] = useState(workspace.activeEnvironmentId);
  const [collections, setCollections] = useState<Collection[]>(() => structuredClone(workspace.collections));

  const [selectedEnvId, setSelectedEnvId] = useState(
    workspace.activeEnvironmentId || workspace.environments[0]?.id || ""
  );
  const [selectedColId, setSelectedColId] = useState(workspace.collections[0]?.id || "");

  const selectedEnv = environments.find((item) => item.id === selectedEnvId) || environments[0] || null;
  const selectedCol = collections.find((item) => item.id === selectedColId) || collections[0] || null;

  // ----- environments -----
  function updateEnv(patch: Partial<Environment>) {
    if (!selectedEnv) return;
    setEnvironments(environments.map((item) => (item.id === selectedEnv.id ? { ...item, ...patch } : item)));
  }
  function addEnvironment() {
    const environment: Environment = {
      id: id("env"),
      name: `Environment ${environments.length + 1}`,
      variables: []
    };
    setEnvironments([...environments, environment]);
    setSelectedEnvId(environment.id);
  }
  function removeEnvironment(environmentId: string) {
    if (environments.length <= 1) return;
    const next = environments.filter((item) => item.id !== environmentId);
    setEnvironments(next);
    if (selectedEnvId === environmentId) setSelectedEnvId(next[0]?.id || "");
    if (activeId === environmentId) setActiveId(next[0]?.id || "");
  }

  // ----- collections -----
  function updateColVars(variables: KeyValueRow[]) {
    if (!selectedCol) return;
    setCollections(collections.map((item) => (item.id === selectedCol.id ? { ...item, variables } : item)));
  }

  function commit() {
    onSave({
      globals,
      environments,
      activeEnvironmentId: activeId || environments[0]?.id || "",
      collections
    });
  }

  async function exportCurrent() {
    let payload: { kind: "globals" | "environment" | "collection"; name?: string; variables: KeyValueRow[] };
    if (tab === "globals") {
      payload = { kind: "globals", variables: globals };
    } else if (tab === "environments") {
      if (!selectedEnv) return;
      payload = { kind: "environment", name: selectedEnv.name, variables: selectedEnv.variables };
    } else {
      if (!selectedCol) return;
      payload = { kind: "collection", name: selectedCol.name, variables: selectedCol.variables || [] };
    }
    const res = await window.orbit.io.exportVariables(payload);
    if (res.ok) notify(`Exported ${res.count} variable${res.count === 1 ? "" : "s"} to a file.`, "success");
    else if (!res.canceled) notify(res.error || "Export failed.", "error");
  }

  const exportLabel =
    tab === "globals"
      ? "Export globals"
      : tab === "environments"
        ? "Export environment"
        : "Export collection vars";

  const tabs: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: "globals", label: "Globals", icon: <Globe size={14} /> },
    { id: "environments", label: "Environments", icon: <Layers size={14} /> },
    { id: "collections", label: "Collections", icon: <Satellite size={14} /> }
  ];

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal vars-modal">
        <header>
          <strong>Variables</strong>
          <div className="vars-head-actions">
            <button
              className="secondary sm"
              onClick={exportCurrent}
              title={`${exportLabel} to a JSON file (secret values are stripped)`}
            >
              <Download size={13} /> {exportLabel}
            </button>
            <button className="icon-btn" onClick={onClose} title="Close">
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="vars-tabs">
          {tabs.map((item) => (
            <button
              key={item.id}
              className={`vars-tab ${tab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
          <span className="vars-precedence">Resolved: local → environment → collection → global</span>
        </div>

        {tab === "globals" && (
          <div className="vars-body single">
            <p className="vars-hint">
              <strong>Global variables</strong> are available in every request, in every collection and
              environment. They have the lowest precedence — anything more specific overrides them. Reference
              with <code>{"{{name}}"}</code>.
            </p>
            <KVEditor
              rows={globals}
              onChange={setGlobals}
              keyPlaceholder="Variable"
              valuePlaceholder="Value"
            />
            {!globals.length && <p className="muted">No global variables yet.</p>}
          </div>
        )}

        {tab === "environments" && (
          <div className="vars-body split">
            <div className="vars-list">
              {environments.map((environment) => (
                <div
                  key={environment.id}
                  className={`env-row ${environment.id === selectedEnvId ? "active" : ""}`}
                >
                  <button className="env-name" onClick={() => setSelectedEnvId(environment.id)}>
                    {environment.name}
                    {environment.id === activeId && <small>active</small>}
                  </button>
                  <button
                    className="icon-btn danger"
                    title="Delete environment"
                    onClick={() => removeEnvironment(environment.id)}
                    disabled={environments.length <= 1}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              <button className="kv-add" onClick={addEnvironment}>
                <Plus size={14} /> New environment
              </button>
            </div>
            <div className="vars-detail">
              {selectedEnv ? (
                <>
                  <label className="env-field">
                    Name
                    <input
                      value={selectedEnv.name}
                      onChange={(event) => updateEnv({ name: event.target.value })}
                    />
                  </label>
                  <label className="env-field check">
                    <input
                      type="checkbox"
                      checked={activeId === selectedEnv.id}
                      onChange={() => setActiveId(selectedEnv.id)}
                    />
                    Use as active environment
                  </label>
                  <div className="kv-title">Variables — reference with {"{{name}}"}</div>
                  <KVEditor
                    rows={selectedEnv.variables}
                    onChange={(variables) => updateEnv({ variables })}
                    keyPlaceholder="Variable"
                    valuePlaceholder="Value"
                  />
                  {!selectedEnv.variables.length && (
                    <p className="muted">No variables in this environment yet.</p>
                  )}
                </>
              ) : (
                <p className="muted">Create an environment to define variables.</p>
              )}
            </div>
          </div>
        )}

        {tab === "collections" && (
          <div className="vars-body split">
            <div className="vars-list">
              {collections.map((collection) => (
                <div
                  key={collection.id}
                  className={`env-row ${collection.id === selectedColId ? "active" : ""}`}
                >
                  <button className="env-name" onClick={() => setSelectedColId(collection.id)}>
                    {collection.name}
                    {Boolean(collection.variables?.length) && <small>{collection.variables!.length}</small>}
                  </button>
                </div>
              ))}
              {!collections.length && <p className="muted pad">No collections yet.</p>}
            </div>
            <div className="vars-detail">
              {selectedCol ? (
                <>
                  <p className="vars-hint">
                    <strong>{selectedCol.name}</strong> collection variables apply to every request in this
                    collection. They override globals but are overridden by the active environment.
                  </p>
                  <KVEditor
                    rows={selectedCol.variables || []}
                    onChange={updateColVars}
                    keyPlaceholder="Variable"
                    valuePlaceholder="Value"
                  />
                  {!selectedCol.variables?.length && (
                    <p className="muted">No variables in this collection yet.</p>
                  )}
                </>
              ) : (
                <p className="muted">Create a collection to define variables.</p>
              )}
            </div>
          </div>
        )}

        <footer>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" onClick={commit}>
            Save variables
          </button>
        </footer>
      </div>
    </div>
  );
}
