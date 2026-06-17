export type ThemePreset = { id: string; name: string; vars: Record<string, string> };
export type AccentOption = { id: string; name: string; color: string; soft: string };

// Each preset overrides a handful of root variables; "dark" is the base (no overrides).
// "light" overrides the full palette (backgrounds, borders AND text/link colors), and the
// matching `:root[data-theme="light"]` block in styles.css adapts the remaining hardcoded
// colors (syntax highlighting, status text, scrollbars, shadows…) for a light background.
export const THEMES: ThemePreset[] = [
  { id: "dark", name: "Orbit Dark", vars: {} },
  {
    id: "light",
    name: "Orbit Light",
    vars: {
      "--bg": "#f4f6f9",
      "--bg-raised": "#ffffff",
      "--bg-panel": "#fbfcfe",
      "--bg-card": "#ffffff",
      "--bg-inset": "#eef1f6",
      "--bg-hover": "#e9edf3",
      "--border": "#d7dde7",
      "--border-soft": "#e6eaf1",
      "--text": "#11161f",
      "--text-mid": "#2b3340",
      "--text-dim": "#5a6678",
      "--link": "#2563eb",
      "--danger": "#dc2626",
      "--warn": "#b45309"
    }
  },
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

// "Auto" is not a palette — it tracks the OS light/dark preference. Exposed as its own card
// in Settings; applyTheme() resolves it to the light or dark preset at apply time.
export const AUTO_THEME_ID = "auto";

export const ACCENTS: AccentOption[] = [
  { id: "emerald", name: "Emerald", color: "#22c55e", soft: "rgba(34, 197, 94, 0.14)" },
  { id: "blue", name: "Blue", color: "#3b82f6", soft: "rgba(59, 130, 246, 0.16)" },
  { id: "violet", name: "Violet", color: "#8b5cf6", soft: "rgba(139, 92, 246, 0.16)" },
  { id: "cyan", name: "Cyan", color: "#06b6d4", soft: "rgba(6, 182, 212, 0.16)" },
  { id: "amber", name: "Amber", color: "#f59e0b", soft: "rgba(245, 158, 11, 0.16)" },
  { id: "rose", name: "Rose", color: "#f43f5e", soft: "rgba(244, 63, 94, 0.16)" }
];

// Every variable a preset is allowed to override. Cleared before each apply so switching from
// the full light palette back to a (sparser) dark preset restores the :root defaults.
const THEMED_VARS = [
  "--bg",
  "--bg-raised",
  "--bg-panel",
  "--bg-card",
  "--bg-inset",
  "--bg-hover",
  "--border",
  "--border-soft",
  "--text",
  "--text-mid",
  "--text-dim",
  "--link",
  "--danger",
  "--warn"
];

function prefersLight(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: light)").matches
    : false;
}

/** Resolve "auto" to the concrete preset id that matches the current OS preference. */
function resolveThemeId(themeId: string): string {
  return themeId === AUTO_THEME_ID ? (prefersLight() ? "light" : "dark") : themeId;
}

// Single live listener for "Auto" mode, so repeated applyTheme() calls don't stack listeners.
let autoMedia: MediaQueryList | null = null;
let autoHandler: (() => void) | null = null;

function setAutoSync(active: boolean, accentId: string) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  if (autoMedia && autoHandler) autoMedia.removeEventListener("change", autoHandler);
  autoMedia = null;
  autoHandler = null;
  if (!active) return;
  autoMedia = window.matchMedia("(prefers-color-scheme: light)");
  autoHandler = () => applyResolvedTheme(AUTO_THEME_ID, accentId);
  autoMedia.addEventListener("change", autoHandler);
}

function applyResolvedTheme(themeId: string, accentId: string) {
  const root = document.documentElement;
  const effectiveId = resolveThemeId(themeId);
  // data-theme drives the CSS overrides for colors that aren't variable-driven.
  root.dataset.theme = effectiveId;

  THEMED_VARS.forEach((name) => root.style.removeProperty(name));
  const theme = THEMES.find((item) => item.id === effectiveId) || THEMES[0];
  for (const [name, value] of Object.entries(theme.vars)) root.style.setProperty(name, value);

  const accent = ACCENTS.find((item) => item.id === accentId) || ACCENTS[0];
  root.style.setProperty("--accent", accent.color);
  root.style.setProperty("--accent-soft", accent.soft);

  syncTitleBarOverlay(root);
}

// Recolor the OS window-controls overlay (min/max/close) to match the titlebar of the active
// theme. Reading the resolved variables keeps every preset in sync, not just light vs dark.
function syncTitleBarOverlay(root: HTMLElement) {
  if (typeof window === "undefined" || !window.orbit?.window?.setTitleBarOverlay) return;
  const styles = getComputedStyle(root);
  const color = styles.getPropertyValue("--bg-raised").trim() || "#0d1220";
  const symbolColor = styles.getPropertyValue("--text-mid").trim() || "#dce7ff";
  void window.orbit.window.setTitleBarOverlay({ color, symbolColor });
}

/** Apply a theme preset (or "auto") + accent by setting CSS custom properties on the root. */
export function applyTheme(themeId: string, accentId: string) {
  setAutoSync(themeId === AUTO_THEME_ID, accentId);
  applyResolvedTheme(themeId, accentId);
}
