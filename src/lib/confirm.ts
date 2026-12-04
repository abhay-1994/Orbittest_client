// window.confirm() shows a native OS dialog that Electron manages outside the app's own
// showOpenDialog/showSaveDialog wrappers (electron/main.cjs) — on Windows, the parent window can
// be left with mouse/click input silently broken after that dialog closes, even though it still
// looks and otherwise behaves normally (keyboard keeps working, since it's routed differently
// than mouse hit-testing). Every call site that needs a native confirm should go through this
// instead of calling window.confirm() directly, so the window is always restored afterward.
export function confirmDialog(message: string): boolean {
  const ok = window.confirm(message);
  void window.orbit.app.refocus();
  return ok;
}
