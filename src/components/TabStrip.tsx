import React from "react";
import { Plus, X } from "lucide-react";
import type { ApiRequest } from "../vite-env";
import { methodClass, methodShort } from "../lib/model";

export type OpenTab = {
  requestId: string;
  request: ApiRequest;
  dirty: boolean;
};

type Props = {
  tabs: OpenTab[];
  activeId: string;
  onSelect: (requestId: string) => void;
  onClose: (requestId: string) => void;
  onNew: () => void;
};

export function TabStrip({ tabs, activeId, onSelect, onClose, onNew }: Props) {
  return (
    <div className="tab-strip">
      <div className="tab-scroll">
        {tabs.map((tab) => (
          <div
            key={tab.requestId}
            className={`req-tab ${tab.requestId === activeId ? "active" : ""}`}
            onMouseDown={(event) => {
              if (event.button === 1) onClose(tab.requestId);
              else onSelect(tab.requestId);
            }}
            title={tab.request.name}
          >
            <span className={`method-badge ${methodClass(tab.request.method)}`}>{methodShort(tab.request.method)}</span>
            <span className="req-tab-name">{tab.request.name || "Untitled"}</span>
            {tab.dirty && <span className="dirty-dot" title="Unsaved changes" />}
            <button
              className="req-tab-close"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onClose(tab.requestId);
              }}
              title="Close tab (middle-click)"
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
      <button className="tab-new" onClick={onNew} title="New request">
        <Plus size={15} />
      </button>
    </div>
  );
}
