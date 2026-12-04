import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightLeft, ClipboardPaste, Copy, Scissors, Variable as VariableIcon } from "lucide-react";
import {
  activeQuery,
  filterVariables,
  scanTokens,
  SCOPE_META,
  type VarInfo,
  type VarToken
} from "../lib/variable-scan";

/** Scopes the right-click "Set as variable" popup can target, each pre-resolved to a display label by the caller. */
export type QuickVariableScope = "global" | "collection" | "environment";
export type QuickVariableTarget = {
  scopes: Array<{ id: QuickVariableScope; label: string }>;
  onSet: (name: string, value: string, scope: QuickVariableScope) => void;
};

type Props = {
  value: string;
  onChange: (value: string) => void;
  variables: VarInfo[];
  /** Wrapper style preset: url bar, standard field, borderless grid cell, or code textarea. */
  variant?: "url" | "field" | "cell" | "code";
  multiline?: boolean;
  placeholder?: string;
  spellCheck?: boolean;
  autoFocus?: boolean;
  className?: string;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  /** Enables the right-click "Set as variable" menu item, which saves the selection into one of these scopes. */
  quickVariable?: QuickVariableTarget;
};

type MenuState = { x: number; y: number; selStart: number; selEnd: number; selectedText: string };
type NamingState = {
  x: number;
  y: number;
  selStart: number;
  selEnd: number;
  value: string;
  name: string;
  scope: QuickVariableScope;
};

const MENU_W = 190;
const MENU_H = 170;

/** Hover card for a `{{token}}` — name, scope, and value (or why it's unresolved). */
function TokenTooltip({ token, known }: { token: VarToken; known: Map<string, VarInfo> }) {
  const info = known.get(token.name);
  if (!info) {
    return (
      <div className="vf-tokentip">
        <div className="vf-tokentip-head">
          <span className="vf-badge vf-unknown-badge">!</span>
          <strong>{token.name}</strong>
        </div>
        <p className="vf-tokentip-note warn">Not defined in any scope — sends as an empty string.</p>
      </div>
    );
  }
  const meta = SCOPE_META[info.scope];
  return (
    <div className="vf-tokentip">
      <div className="vf-tokentip-head">
        <span className={`vf-badge ${meta.cls}`}>{meta.initial}</span>
        <strong>{token.name}</strong>
        <span className="vf-tokentip-scope">{meta.label}</span>
      </div>
      {info.scope === "dynamic" ? (
        <p className="vf-tokentip-note">
          Generated fresh on every send. Preview: <code>{info.value}</code>
        </p>
      ) : info.scope === "local" ? (
        <p className="vf-tokentip-note">
          Set by a script (ot.setVar) — value is only known once the script runs.
        </p>
      ) : info.secret ? (
        <div className="vf-tokentip-val secret">
          •••••••• <span className="vf-tokentip-secret-note">secret — masked</span>
        </div>
      ) : (
        <div className="vf-tokentip-val">{info.value ? info.value : <em>(empty)</em>}</div>
      )}
    </div>
  );
}

/**
 * Single-line input or textarea that highlights `{{variable}}` tokens by scope (unknown names
 * in red with a warning), and offers an autocomplete popup of variables when you type `{{`.
 *
 * The colored text is painted by a backdrop div sitting behind a transparent input that shares
 * its exact box model, so the real caret and selection stay native while tokens appear colored.
 */
export function VariableField({
  value,
  onChange,
  variables,
  variant = "field",
  multiline = false,
  placeholder,
  spellCheck = false,
  autoFocus = false,
  className,
  onKeyDown,
  quickVariable
}: Props) {
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const tokenStart = useRef(0);
  const [activeIndex, setActiveIndex] = useState(0);

  const [menu, setMenu] = useState<MenuState | null>(null);
  const [naming, setNaming] = useState<NamingState | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const namePopRef = useRef<HTMLDivElement>(null);
  const showEncodeDecode = variant === "url";
  const showSetVariable = Boolean(quickVariable?.scopes.length);

  const [hoverToken, setHoverToken] = useState<{ x: number; y: number; token: VarToken } | null>(null);
  const lastHoverIdxRef = useRef<number | null>(null);

  const known = useMemo(() => new Map(variables.map((v) => [v.name, v])), [variables]);
  const tokens = useMemo(() => scanTokens(value, known), [value, known]);
  const suggestions = useMemo(
    () => (open ? filterVariables(variables, query) : []),
    [open, variables, query]
  );

  const unknown = useMemo(
    () => [...new Set(tokens.filter((t) => t.scope === null).map((t) => t.name))],
    [tokens]
  );

  // Segments for the highlight backdrop: plain runs interleaved with colored token spans.
  const segments = useMemo(() => {
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    tokens.forEach((token, i) => {
      if (token.start > cursor) nodes.push(value.slice(cursor, token.start));
      const cls = token.scope ? SCOPE_META[token.scope].cls : "vf-unknown";
      nodes.push(
        <span key={i} className={`vf-token ${cls}`} data-token-idx={i}>
          {token.raw}
        </span>
      );
      cursor = token.end;
    });
    if (cursor < value.length) nodes.push(value.slice(cursor));
    // A trailing newline would otherwise collapse in the div — keep heights in sync.
    if (multiline && value.endsWith("\n")) nodes.push(" ");
    return nodes;
  }, [tokens, value, multiline]);

  const refreshQuery = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const found = activeQuery(el.value, el.selectionStart ?? el.value.length);
    if (found) {
      tokenStart.current = found.tokenStart;
      setQuery(found.query);
      setActiveIndex(0);
      setOpen(true);
    } else {
      setOpen(false);
    }
  }, []);

  const syncScroll = useCallback(() => {
    const el = inputRef.current;
    const back = backdropRef.current;
    if (el && back) {
      back.scrollTop = el.scrollTop;
      back.scrollLeft = el.scrollLeft;
    }
  }, []);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  // Keep the backdrop aligned with the input after value changes (e.g. long URLs that scroll).
  useEffect(syncScroll);

  const accept = useCallback(
    (name: string) => {
      const el = inputRef.current;
      if (!el) return;
      const caret = el.selectionStart ?? el.value.length;
      const start = tokenStart.current;
      // Swallow an already-typed closing `}}` so we don't double it.
      const end = el.value.slice(caret, caret + 2) === "}}" ? caret + 2 : caret;
      const insert = `{{${name}}}`;
      const next = el.value.slice(0, start) + insert + el.value.slice(end);
      onChange(next);
      setOpen(false);
      const caretPos = start + insert.length;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(caretPos, caretPos);
      });
    },
    [onChange]
  );

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (open && suggestions.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((i) => (i + 1) % suggestions.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }
      // Let Ctrl/Cmd+Enter fall through to the global "Send" shortcut.
      if ((event.key === "Enter" && !event.ctrlKey && !event.metaKey) || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        accept(suggestions[activeIndex].name);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
    }
    onKeyDown?.(event);
  }

  // The real input sits above the backdrop (transparent text, native caret) and captures every
  // real mouse event, so hovering a colored token span underneath can't fire its own listeners.
  // elementsFromPoint hit-tests the full stack at the cursor regardless — token spans opt back
  // into pointer-events (see .vf-token in styles.css) purely so they show up in that stack.
  function handleMouseMove(event: React.MouseEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const stack = document.elementsFromPoint(event.clientX, event.clientY);
    const hit = stack.find(
      (node): node is HTMLElement => node instanceof HTMLElement && node.hasAttribute("data-token-idx")
    );
    const idx = hit ? Number(hit.getAttribute("data-token-idx")) : null;
    if (idx === lastHoverIdxRef.current) return;
    lastHoverIdxRef.current = idx;
    const token = idx !== null ? tokens[idx] : undefined;
    setHoverToken(token ? { x: event.clientX, y: event.clientY, token } : null);
  }

  function clearHover() {
    lastHoverIdxRef.current = null;
    setHoverToken(null);
  }

  function handleContextMenu(event: React.MouseEvent<HTMLInputElement | HTMLTextAreaElement>) {
    event.preventDefault();
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    setOpen(false);
    clearHover();
    const selStart = el.selectionStart ?? 0;
    const selEnd = el.selectionEnd ?? 0;
    setMenuError(null);
    setNaming(null);
    setMenu({
      x: Math.min(event.clientX, window.innerWidth - MENU_W - 8),
      y: Math.min(event.clientY, window.innerHeight - MENU_H - 8),
      selStart,
      selEnd,
      selectedText: el.value.slice(selStart, selEnd)
    });
  }

  // Dismiss the menu/popover on an outside click or Escape.
  useEffect(() => {
    if (!menu && !naming) return;
    function onDocMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || namePopRef.current?.contains(target)) return;
      setMenu(null);
      setNaming(null);
    }
    function onDocKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenu(null);
        setNaming(null);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onDocKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onDocKeyDown);
    };
  }, [menu, naming]);

  async function doCut() {
    const el = inputRef.current;
    if (!el || !menu || menu.selStart === menu.selEnd) return;
    try {
      await navigator.clipboard.writeText(menu.selectedText);
    } catch {
      /* clipboard unavailable — still remove the selection like a real cut */
    }
    const next = el.value.slice(0, menu.selStart) + el.value.slice(menu.selEnd);
    onChange(next);
    setMenu(null);
    const caret = menu.selStart;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  async function doCopy() {
    if (!menu || menu.selStart === menu.selEnd) return;
    try {
      await navigator.clipboard.writeText(menu.selectedText);
    } catch {
      /* clipboard unavailable — nothing more we can do */
    }
    setMenu(null);
  }

  async function doPaste() {
    const el = inputRef.current;
    if (!el || !menu) return;
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setMenu(null);
      return;
    }
    const next = el.value.slice(0, menu.selStart) + text + el.value.slice(menu.selEnd);
    onChange(next);
    setMenu(null);
    const caret = menu.selStart + text.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  function applyTransform(fn: (input: string) => string) {
    const el = inputRef.current;
    if (!el || !menu) return;
    const hasSelection = menu.selStart !== menu.selEnd;
    const target = hasSelection ? menu.selectedText : el.value;
    try {
      const transformed = fn(target);
      const next = hasSelection
        ? el.value.slice(0, menu.selStart) + transformed + el.value.slice(menu.selEnd)
        : transformed;
      onChange(next);
      setMenu(null);
      const caret = hasSelection ? menu.selStart + transformed.length : transformed.length;
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(caret, caret);
      });
    } catch {
      setMenuError("Can't decode — invalid % sequence");
    }
  }

  function openSetVariable() {
    if (!menu || menu.selStart === menu.selEnd || !quickVariable || quickVariable.scopes.length === 0) return;
    const defaultScope =
      quickVariable.scopes.find((s) => s.id === "environment")?.id || quickVariable.scopes[0].id;
    setNaming({
      x: menu.x,
      y: menu.y,
      selStart: menu.selStart,
      selEnd: menu.selEnd,
      value: menu.selectedText,
      name: "",
      scope: defaultScope
    });
    setMenu(null);
  }

  function commitSetVariable() {
    const el = inputRef.current;
    if (!el || !naming || !quickVariable) return;
    const name = naming.name.trim();
    if (!name) return;
    quickVariable.onSet(name, naming.value, naming.scope);
    const insert = `{{${name}}}`;
    const next = el.value.slice(0, naming.selStart) + insert + el.value.slice(naming.selEnd);
    onChange(next);
    setNaming(null);
    const caret = naming.selStart + insert.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  const shared = {
    ref: inputRef,
    className: "vf-input",
    value,
    placeholder,
    spellCheck,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(event.target.value);
      requestAnimationFrame(refreshQuery);
    },
    onKeyDown: handleKeyDown,
    onKeyUp: refreshQuery,
    onClick: refreshQuery,
    onContextMenu: handleContextMenu,
    onMouseMove: handleMouseMove,
    onMouseLeave: clearHover,
    onScroll: () => {
      syncScroll();
      clearHover();
    },
    onBlur: () => {
      setTimeout(() => setOpen(false), 120);
      clearHover();
    }
  };

  return (
    <div className={`vf vf-${variant} ${multiline ? "vf-multi" : ""} ${className || ""}`}>
      <div className="vf-backdrop" ref={backdropRef} aria-hidden="true">
        {segments}
      </div>
      {multiline ? <textarea {...shared} /> : <input type="text" {...shared} />}
      {unknown.length > 0 && (
        <span
          className="vf-warn"
          title={`Unknown variable${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`}
        >
          !
        </span>
      )}
      {open && suggestions.length > 0 && (
        <div className="vf-suggest">
          {suggestions.map((item, i) => (
            <button
              key={item.name}
              type="button"
              className={`vf-suggest-row ${i === activeIndex ? "active" : ""}`}
              // mousedown fires before the input's blur, so the popup survives the click.
              onMouseDown={(event) => {
                event.preventDefault();
                accept(item.name);
              }}
              onMouseEnter={() => setActiveIndex(i)}
            >
              <span className={`vf-badge ${SCOPE_META[item.scope].cls}`} title={SCOPE_META[item.scope].label}>
                {SCOPE_META[item.scope].initial}
              </span>
              <span className="vf-suggest-name">{item.name}</span>
              {item.secret ? (
                <span className="vf-suggest-val secret">••••••</span>
              ) : (
                item.value && <span className="vf-suggest-val">{item.value}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {menu &&
        createPortal(
          <div className="vf-menu" style={{ left: menu.x, top: menu.y }} ref={menuRef}>
            <button
              type="button"
              className="vf-menu-item"
              disabled={menu.selStart === menu.selEnd}
              onClick={() => void doCut()}
            >
              <Scissors size={13} /> Cut
            </button>
            <button
              type="button"
              className="vf-menu-item"
              disabled={menu.selStart === menu.selEnd}
              onClick={() => void doCopy()}
            >
              <Copy size={13} /> Copy
            </button>
            <button type="button" className="vf-menu-item" onClick={() => void doPaste()}>
              <ClipboardPaste size={13} /> Paste
            </button>
            {showEncodeDecode && (
              <>
                <div className="vf-menu-sep" />
                <button
                  type="button"
                  className="vf-menu-item"
                  onClick={() => applyTransform(encodeURIComponent)}
                >
                  <ArrowRightLeft size={13} /> EncodeURIComponent
                </button>
                <button
                  type="button"
                  className="vf-menu-item"
                  onClick={() => applyTransform(decodeURIComponent)}
                >
                  <ArrowRightLeft size={13} /> DecodeURIComponent
                </button>
                {menuError && <div className="vf-menu-error">{menuError}</div>}
              </>
            )}
            {showSetVariable && (
              <>
                <div className="vf-menu-sep" />
                <button
                  type="button"
                  className="vf-menu-item"
                  disabled={menu.selStart === menu.selEnd}
                  onClick={openSetVariable}
                >
                  <VariableIcon size={13} /> Set as variable
                </button>
              </>
            )}
          </div>,
          document.body
        )}
      {naming &&
        createPortal(
          <div className="vf-menu vf-namepop" style={{ left: naming.x, top: naming.y }} ref={namePopRef}>
            <div className="vf-namepop-val" title={naming.value}>
              {naming.value}
            </div>
            <input
              autoFocus
              className="vf-namepop-input"
              placeholder="Variable name"
              spellCheck={false}
              value={naming.name}
              onChange={(event) => setNaming({ ...naming, name: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitSetVariable();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setNaming(null);
                }
              }}
            />
            {quickVariable && quickVariable.scopes.length > 1 && (
              <div className="vf-namepop-scopes">
                {quickVariable.scopes.map((s) => (
                  <button
                    type="button"
                    key={s.id}
                    className={`vf-namepop-scope ${naming.scope === s.id ? "active" : ""}`}
                    title={s.label}
                    onClick={() => setNaming({ ...naming, scope: s.id })}
                  >
                    <span className={`vf-badge ${SCOPE_META[s.id].cls}`}>{SCOPE_META[s.id].initial}</span>
                    <span className="vf-namepop-scope-label">{s.label}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="vf-namepop-actions">
              <button type="button" className="vf-namepop-cancel" onClick={() => setNaming(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="vf-namepop-save"
                disabled={!naming.name.trim()}
                onClick={commitSetVariable}
              >
                Save
              </button>
            </div>
          </div>,
          document.body
        )}
      {hoverToken &&
        !menu &&
        !naming &&
        createPortal(
          <div
            className="vf-tokentip-wrap"
            style={{ left: Math.min(hoverToken.x + 14, window.innerWidth - 260), top: hoverToken.y + 18 }}
          >
            <TokenTooltip token={hoverToken.token} known={known} />
          </div>,
          document.body
        )}
    </div>
  );
}
