// Builds the xterm.js color theme from the app's CSS variables so the terminal follows
// every theme preset (dark, light, midnight, …) and accent color. Pure: takes a CSS-var
// reader and returns a plain object — see terminal-theme.test.ts.

export type CssVarReader = (name: string) => string;

export type XtermTheme = {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
};

// ANSI ramps tuned per background: vivid hues for dark themes, darker (WCAG-friendly)
// hues so output stays legible on the light theme.
const DARK_ANSI = {
  black: "#1b2334",
  red: "#ef4444",
  green: "#22c55e",
  yellow: "#eab308",
  blue: "#3b82f6",
  magenta: "#a855f7",
  cyan: "#06b6d4",
  white: "#dce4f2",
  brightBlack: "#626b80",
  brightRed: "#f87171",
  brightGreen: "#4ade80",
  brightYellow: "#facc15",
  brightBlue: "#60a5fa",
  brightMagenta: "#c084fc",
  brightCyan: "#22d3ee",
  brightWhite: "#f8fafc"
} as const;

const LIGHT_ANSI = {
  black: "#111827",
  red: "#b91c1c",
  green: "#15803d",
  yellow: "#a16207",
  blue: "#1d4ed8",
  magenta: "#7e22ce",
  cyan: "#0e7490",
  white: "#9aa3b8",
  brightBlack: "#4b5563",
  brightRed: "#dc2626",
  brightGreen: "#16a34a",
  brightYellow: "#ca8a04",
  brightBlue: "#2563eb",
  brightMagenta: "#9333ea",
  brightCyan: "#0891b2",
  brightWhite: "#111827"
} as const;

/** Parse #rgb / #rrggbb / rgb(a) strings into [r, g, b] 0–255, or null when unparseable. */
export function parseColor(input: string): [number, number, number] | null {
  const value = (input || "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const digits = hex[1];
    if (digits.length === 3) {
      return [
        parseInt(digits[0] + digits[0], 16),
        parseInt(digits[1] + digits[1], 16),
        parseInt(digits[2] + digits[2], 16)
      ];
    }
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16)
    ];
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(value);
  if (rgb) {
    const channels = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (channels.every((channel) => channel <= 255)) return channels as [number, number, number];
  }
  return null;
}

/** True when the color reads as light (relative luminance > 0.5); false for unparseable input. */
export function isLightColor(color: string): boolean {
  const rgb = parseColor(color);
  if (!rgb) return false;
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5;
}

export function buildXtermTheme(read: CssVarReader): XtermTheme {
  const val = (name: string, fallback: string) => (read(name) || "").trim() || fallback;
  const background = val("--bg-inset", "#0b0f19");
  const light = isLightColor(background);
  const ansi = light ? LIGHT_ANSI : DARK_ANSI;
  return {
    background,
    foreground: val("--text", light ? "#11161f" : "#dce4f2"),
    cursor: val("--accent", "#22c55e"),
    cursorAccent: background,
    selectionBackground: light ? "rgba(37, 99, 235, 0.25)" : "rgba(148, 163, 184, 0.30)",
    ...ansi
  };
}
