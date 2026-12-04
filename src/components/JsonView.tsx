import React, { useMemo } from "react";

type Token = { text: string; kind: string };

/** Tokenize one line of pretty-printed JSON for syntax coloring. */
function tokenizeLine(line: string): Token[] {
  const tokens: Token[] = [];
  const pattern =
    /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+\.?\d*(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}[\],:])|(\s+)|(.)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line))) {
    if (match[1] !== undefined) {
      tokens.push({ text: match[1], kind: match[2] ? "j-key" : "j-string" });
      if (match[2]) tokens.push({ text: match[2], kind: "j-punct" });
    } else if (match[3] !== undefined) tokens.push({ text: match[3], kind: "j-number" });
    else if (match[4] !== undefined) tokens.push({ text: match[4], kind: "j-boolean" });
    else if (match[5] !== undefined) tokens.push({ text: match[5], kind: "j-null" });
    else if (match[6] !== undefined) tokens.push({ text: match[6], kind: "j-punct" });
    else tokens.push({ text: match[7] ?? match[8] ?? "", kind: "j-plain" });
  }
  return tokens;
}

const MAX_RENDER_LINES = 3000;

export function JsonView({ text, highlight = true }: { text: string; highlight?: boolean }) {
  const lines = useMemo(() => text.split("\n"), [text]);
  const shown = lines.slice(0, MAX_RENDER_LINES);
  const clipped = lines.length - shown.length;

  return (
    <div className="json-view">
      <pre>
        {shown.map((line, index) => (
          <div className="json-line" key={index}>
            <span className="json-gutter">{index + 1}</span>
            <span className="json-code">
              {highlight
                ? tokenizeLine(line).map((token, tokenIndex) => (
                    <span key={tokenIndex} className={token.kind}>
                      {token.text}
                    </span>
                  ))
                : line}
            </span>
          </div>
        ))}
        {clipped > 0 && (
          <div className="json-line">
            <span className="json-gutter">…</span>
            <span className="json-code j-plain">
              … {clipped.toLocaleString()} more line(s) — use Raw or copy to see everything
            </span>
          </div>
        )}
      </pre>
    </div>
  );
}
