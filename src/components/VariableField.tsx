import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeQuery, filterVariables, scanTokens, SCOPE_META, type VarInfo } from "../lib/variable-scan";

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
};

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
  onKeyDown
}: Props) {
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const tokenStart = useRef(0);
  const [activeIndex, setActiveIndex] = useState(0);

  const known = useMemo(() => new Map(variables.map((v) => [v.name, v])), [variables]);
  const tokens = useMemo(() => scanTokens(value, known), [value, known]);
  const suggestions = useMemo(() => (open ? filterVariables(variables, query) : []), [open, variables, query]);

  const unknown = useMemo(() => [...new Set(tokens.filter((t) => t.scope === null).map((t) => t.name))], [tokens]);

  // Segments for the highlight backdrop: plain runs interleaved with colored token spans.
  const segments = useMemo(() => {
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    tokens.forEach((token, i) => {
      if (token.start > cursor) nodes.push(value.slice(cursor, token.start));
      const cls = token.scope ? SCOPE_META[token.scope].cls : "vf-unknown";
      nodes.push(
        <span key={i} className={`vf-token ${cls}`}>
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
    onScroll: syncScroll,
    onBlur: () => setTimeout(() => setOpen(false), 120)
  };

  return (
    <div className={`vf vf-${variant} ${multiline ? "vf-multi" : ""} ${className || ""}`}>
      <div className="vf-backdrop" ref={backdropRef} aria-hidden="true">
        {segments}
      </div>
      {multiline ? (
        <textarea {...shared} />
      ) : (
        <input type="text" {...shared} />
      )}
      {unknown.length > 0 && (
        <span className="vf-warn" title={`Unknown variable${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`}>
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
    </div>
  );
}
