import React, { useEffect, useState } from "react";
import { CopyX, Plus, SquareX, X } from "lucide-react";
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
  onCloseOthers: (requestId: string) => void;
  onCloseAll: () => void;
  onNew: () => void;
};

export function TabStrip({ tabs, activeId, onSelect, onClose, onCloseOthers, onCloseAll, onNew }: Props) {
  const [menu, setMenu] = useState<{ requestId: string; x: number; y: number } | null>(null);

  // Close the context menu on any outside click, another context-menu, or Escape.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const act = (fn: () => void) => (event: React.MouseEvent) => {
    event.stopPropagation();
    setMenu(null);
    fn();
  };

  return (
    <div className="tab-strip">
      <div className="tab-scroll">
        {tabs.map((tab) => (
          <div
            key={tab.requestId}
            className={`req-tab ${tab.requestId === activeId ? "active" : ""}`}
            onMouseDown={(event) => {
              if (event.button === 1) onClose(tab.requestId);
              else if (event.button === 0) onSelect(tab.requestId);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMenu({ requestId: tab.requestId, x: event.clientX, y: event.clientY });
            }}
            title={tab.request.name}
          >
            <span className={`method-badge ${methodClass(tab.request.method)}`}>
              {methodShort(tab.request.method)}
            </span>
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
      {menu &&
        (() => {
          // Keep the menu inside the viewport: clamp left, and shift up when it would overflow the bottom.
          const estHeight = 3 * 32 + 2 * 9 + 12;
          const style = {
            left: Math.min(menu.x, window.innerWidth - 210),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - estHeight - 8))
          };
          return (
            <div className="ctx-menu" style={style} onClick={(event) => event.stopPropagation()}>
              <button className="ctx-item" onClick={act(() => onClose(menu.requestId))}>
                <X size={13} /> Close
              </button>
              <button
                className="ctx-item"
                disabled={tabs.length < 2}
                onClick={act(() => onCloseOthers(menu.requestId))}
              >
                <CopyX size={13} /> Close Others
              </button>
              <div className="ctx-sep" />
              <button className="ctx-item" onClick={act(onCloseAll)}>
                <SquareX size={13} /> Close All
              </button>
            </div>
          );
        })()}
    </div>
  );
}
