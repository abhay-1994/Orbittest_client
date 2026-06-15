export type ThemePreset = { id: string; name: string; vars: Record<string, string> };
export type AccentOption = { id: string; name: string; color: string; soft: string };

// Each preset overrides a handful of root variables; "dark" is the base (no overrides).
export const THEMES: ThemePreset[] = [
  { id: "dark", name: "Orbit Dark", vars: {} },
  {
    id: "midnight",
    name: "Midnight",
    vars: {
      "--bg": "#05070e",
      "--bg-raised": "#080b15",
      "--bg-panel": "#0a0e1a",
      "--bg-card": "#0d1322",
      "--bg-inset": "#070a12",
      "--bg-hover": "#121a2c",
      "--border": "#19223a",
      "--border-soft": "#121a2c"
    }
  },
  {
    id: "slate",
    name: "Slate",
    vars: {
      "--bg": "#0e1116",
      "--bg-raised": "#12161d",
      "--bg-panel": "#141923",
      "--bg-card": "#171d28",
      "--bg-inset": "#0e1218",
      "--bg-hover": "#1e2530",
      "--border": "#262e3a",
      "--border-soft": "#1c232e"
    }
  },
  {
    id: "graphite",
    name: "Graphite",
    vars: {
      "--bg": "#0c0c0d",
      "--bg-raised": "#121213",
      "--bg-panel": "#141415",
      "--bg-card": "#1a1a1c",
      "--bg-inset": "#0e0e0f",
      "--bg-hover": "#222224",
      "--border": "#2a2a2d",
      "--border-soft": "#1e1e20"
    }
  }
];

export const ACCENTS: AccentOption[] = [
  { id: "emerald", name: "Emerald", color: "#22c55e", soft: "rgba(34, 197, 94, 0.14)" },
  { id: "blue", name: "Blue", color: "#3b82f6", soft: "rgba(59, 130, 246, 0.16)" },
  { id: "violet", name: "Violet", color: "#8b5cf6", soft: "rgba(139, 92, 246, 0.16)" },
  { id: "cyan", name: "Cyan", color: "#06b6d4", soft: "rgba(6, 182, 212, 0.16)" },
  { id: "amber", name: "Amber", color: "#f59e0b", soft: "rgba(245, 158, 11, 0.16)" },
  { id: "rose", name: "Rose", color: "#f43f5e", soft: "rgba(244, 63, 94, 0.16)" }
];

const THEMED_VARS = [
  "--bg",
  "--bg-raised",
  "--bg-panel",
  "--bg-card",
  "--bg-inset",
  "--bg-hover",
  "--border",
  "--border-soft"
];

/** Apply a theme preset + accent by setting CSS custom properties on the document root. */
export function applyTheme(themeId: string, accentId: string) {
  const root = document.documentElement;
  THEMED_VARS.forEach((name) => root.style.removeProperty(name));
  const theme = THEMES.find((item) => item.id === themeId) || THEMES[0];
  for (const [name, value] of Object.entries(theme.vars)) root.style.setProperty(name, value);
  const accent = ACCENTS.find((item) => item.id === accentId) || ACCENTS[0];
  root.style.setProperty("--accent", accent.color);
  root.style.setProperty("--accent-soft", accent.soft);
}
