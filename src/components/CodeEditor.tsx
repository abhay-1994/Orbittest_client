import React, { useEffect, useMemo, useRef } from "react";
import { highlightJs } from "../lib/js-highlight";

type Props = {
  value: string;
  onChange: (value: string) => void;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  className?: string;
};

/**
 * A textarea with live JavaScript syntax highlighting. A transparent textarea sits over a
 * highlighted backdrop that shares its exact box model, so the native caret/selection are kept
 * while tokens appear colored. Used by the Pre-Run / Post-Run script editors.
 */
export function CodeEditor({ value, onChange, textareaRef, placeholder, className }: Props) {
  const innerRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? innerRef;
  const backdropRef = useRef<HTMLDivElement>(null);

  const segments = useMemo(() => {
    const nodes = highlightJs(value).map((seg, i) =>
      seg.cls ? (
        <span key={i} className={seg.cls}>
          {seg.text}
        </span>
      ) : (
        <span key={i}>{seg.text}</span>
      )
    );
    // Keep a trailing newline visible so the backdrop height matches the textarea.
    if (value.endsWith("\n")) nodes.push(<span key="tail"> </span>);
    return nodes;
  }, [value]);

  // Plain function on purpose: it only reads refs, so memoizing it buys nothing.
  function syncScroll() {
    const el = ref.current;
    const back = backdropRef.current;
    if (el && back) {
      back.scrollTop = el.scrollTop;
      back.scrollLeft = el.scrollLeft;
    }
  }

  useEffect(() => syncScroll());

  return (
    <div className={`code-editor ${className || ""}`}>
      <div className="code-editor-backdrop" ref={backdropRef} aria-hidden="true">
        {segments}
      </div>
      <textarea
        ref={ref}
        className="code-editor-input"
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onScroll={syncScroll}
      />
    </div>
  );
}
