/**
 * Tiny, dependency-free JavaScript tokenizer for syntax highlighting in the script editors.
 * It returns segments that reconstruct the source verbatim (so a highlight overlay aligns
 * exactly with the textarea). It is a *highlighter*, not a parser — good enough to make scripts
 * read like code, not to validate them.
 */
export type CodeSegment = { text: string; cls: string | null };

const KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "new",
  "typeof",
  "instanceof",
  "in",
  "of",
  "await",
  "async",
  "try",
  "catch",
  "finally",
  "throw",
  "delete",
  "void",
  "this",
  "class",
  "extends",
  "super",
  "yield",
  "import",
  "export",
  "from",
  "as"
]);

const LITERALS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);

// Highlight the script API + common built-ins so `ot`, `console`, etc. stand out.
const GLOBALS = new Set([
  "ot",
  "pm",
  "console",
  "JSON",
  "Math",
  "Date",
  "Object",
  "Array",
  "Number",
  "String",
  "Boolean",
  "Promise",
  "RegExp"
]);

// Order matters: comments, then strings, then numbers, then identifiers.
const TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b0[xX][0-9a-fA-F]+\b|\b\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_$][\w$]*)/g;

export function highlightJs(code: string): CodeSegment[] {
  const segments: CodeSegment[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(code))) {
    if (match.index > last) segments.push({ text: code.slice(last, match.index), cls: null });
    const [full, comment, str, num, ident] = match;
    if (comment) segments.push({ text: full, cls: "tok-comment" });
    else if (str) segments.push({ text: full, cls: "tok-string" });
    else if (num) segments.push({ text: full, cls: "tok-number" });
    else {
      const cls = KEYWORDS.has(ident)
        ? "tok-keyword"
        : LITERALS.has(ident)
          ? "tok-literal"
          : GLOBALS.has(ident)
            ? "tok-global"
            : null;
      segments.push({ text: full, cls });
    }
    last = match.index + full.length;
  }
  if (last < code.length) segments.push({ text: code.slice(last), cls: null });
  return segments;
}
