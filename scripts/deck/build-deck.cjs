/* Orbittest_Client — investor/demo deck generator (pptxgenjs)
   Run: node build-deck.cjs  ->  writes Orbittest-Deck.pptx to project root */
const path = require("path");
const PptxGenJS = require("pptxgenjs");

const ROOT = path.resolve(__dirname, "..", "..");
const LOGO = path.join(ROOT, "assets", "orbLogo.png");
const SHOT = path.join(ROOT, "docs", "screenshots", "hero.png");

// ---- brand palette (from src/styles.css) ----
const C = {
  bg: "0A0D15",
  bg2: "0D1220",
  card: "111726",
  inset: "0B0F19",
  border: "1B2334",
  text: "DCE4F2",
  mid: "9AA3B8",
  dim: "626B80",
  green: "22C55E",
  blue: "4D9EFF",
  indigo: "818CF8",
  magenta: "E879F9",
  yellow: "FBBF24",
  red: "F87171",
};
const FONT = "Segoe UI";
const FONT_M = "Consolas";

const pptx = new PptxGenJS();
pptx.defineLayout({ name: "W", width: 13.333, height: 7.5 });
pptx.layout = "W";
pptx.author = "Orbittest_Client";
pptx.company = "orbittest.dev";
pptx.title = "Orbittest_Client";

const W = 13.333, H = 7.5;

function bg(slide) {
  slide.background = { color: C.bg };
  // depth glow top-center
  slide.addShape(pptx.ShapeType.ellipse, {
    x: 3.0, y: -3.4, w: 7.3, h: 6.2, fill: { color: "11203F" }, line: { type: "none" },
  });
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: H, fill: { color: C.bg, transparency: 38 }, line: { type: "none" } });
}

function footer(slide, n) {
  slide.addShape(pptx.ShapeType.line, { x: 0.6, y: 7.04, w: W - 1.2, h: 0, line: { color: C.border, width: 1 } });
  slide.addText([
    { text: "● ", options: { color: C.green } },
    { text: "orbittest.dev", options: { color: C.mid } },
  ], { x: 0.6, y: 7.06, w: 5, h: 0.34, fontFace: FONT, fontSize: 10, align: "left", valign: "middle" });
  slide.addText("Orbittest_Client", { x: W / 2 - 1.5, y: 7.06, w: 3, h: 0.34, fontFace: FONT, fontSize: 9, color: C.dim, align: "center", valign: "middle" });
  slide.addText(String(n).padStart(2, "0"), { x: W - 1.6, y: 7.06, w: 1, h: 0.34, fontFace: FONT, fontSize: 10, color: C.dim, align: "right", valign: "middle" });
}

function header(slide, kicker, title, accent = C.green) {
  slide.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.07, h: 0.34, fill: { color: accent }, line: { type: "none" } });
  slide.addText(kicker.toUpperCase(), { x: 0.82, y: 0.6, w: 11, h: 0.38, fontFace: FONT, fontSize: 12, bold: true, color: accent, charSpacing: 2, valign: "middle" });
  slide.addText(title, { x: 0.6, y: 1.02, w: 12.1, h: 0.9, fontFace: FONT, fontSize: 30, bold: true, color: C.text, valign: "top" });
}

function newSlide() { const s = pptx.addSlide(); bg(s); return s; }

// card with optional title + accent dot
function card(slide, x, y, w, h, opts = {}) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x, y, w, h, rectRadius: 0.1,
    fill: { color: opts.fill || C.card },
    line: { color: opts.line || C.border, width: 1 },
    shadow: { type: "outer", color: "000000", opacity: 0.35, blur: 8, offset: 3, angle: 90 },
  });
}

let N = 0;
const num = () => ++N;

/* ============ 1. TITLE ============ */
{
  const s = pptx.addSlide();
  s.background = { color: C.bg };
  s.addShape(pptx.ShapeType.ellipse, { x: 3.4, y: -3.0, w: 6.5, h: 6.0, fill: { color: "16294F" }, line: { type: "none" } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: H, fill: { color: C.bg, transparency: 30 }, line: { type: "none" } });
  s.addImage({ path: LOGO, x: W / 2 - 0.95, y: 1.35, w: 1.9, h: 1.9 });
  s.addText("ORBITTEST_CLIENT", { x: 0, y: 3.4, w: W, h: 0.85, fontFace: FONT, fontSize: 40, bold: true, color: C.text, align: "center", charSpacing: 3 });
  s.addText("Your APIs, under control.", { x: 0, y: 4.25, w: W, h: 0.55, fontFace: FONT, fontSize: 20, color: C.green, align: "center" });
  s.addText("Send requests, read replies — and automatically catch schema drift, leaked secrets,\nand health regressions. Mock a server from your own responses. All on your machine.",
    { x: 1.5, y: 4.85, w: W - 3, h: 0.9, fontFace: FONT, fontSize: 13.5, color: C.mid, align: "center", lineSpacingMultiple: 1.15 });
  s.addShape(pptx.ShapeType.roundRect, { x: W / 2 - 1.5, y: 5.95, w: 3.0, h: 0.5, rectRadius: 0.25, fill: { color: "0E1A30" }, line: { color: C.blue, width: 1 } });
  s.addText("orbittest.dev", { x: W / 2 - 1.5, y: 5.95, w: 3.0, h: 0.5, fontFace: FONT, fontSize: 14, bold: true, color: C.blue, align: "center", valign: "middle" });
}

/* ============ 2. PROBLEM ============ */
{
  const s = newSlide();
  header(s, "The problem", "Most API clients tell you the request worked.\nThey don't tell you what changed.", C.red);
  const items = [
    ["Silent contract drift", "A server quietly changes its response shape and you find out when something breaks in prod.", C.magenta],
    ["Leaked secrets", "Tokens, JWTs and keys slip into responses and headers — and nobody is watching.", C.yellow],
    ["No health signal", "“Is our API healthy?” has no single, honest answer across reliability, stability and speed.", C.blue],
    ["Mocking is a chore", "Need a stand-in server while the backend is down? That's a second tool and a config file.", C.indigo],
  ];
  const cw = 5.8, ch = 1.55, gx = 0.6, gy = 2.5;
  items.forEach((it, i) => {
    const x = 0.6 + (i % 2) * (cw + 0.35);
    const y = gy + Math.floor(i / 2) * (ch + 0.3);
    card(s, x, y, cw, ch);
    s.addShape(pptx.ShapeType.rect, { x: x + 0.0, y: y + 0.18, w: 0.06, h: ch - 0.36, fill: { color: it[2] }, line: { type: "none" } });
    s.addText(it[0], { x: x + 0.35, y: y + 0.22, w: cw - 0.6, h: 0.4, fontFace: FONT, fontSize: 16, bold: true, color: C.text });
    s.addText(it[1], { x: x + 0.35, y: y + 0.66, w: cw - 0.6, h: 0.8, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.1 });
  });
  s.addText("Orbittest_Client answers all four — without your data ever leaving your computer.",
    { x: 0.6, y: 6.35, w: 12.1, h: 0.5, fontFace: FONT, fontSize: 14, italic: true, color: C.green, align: "center" });
  footer(s, num());
}

/* ============ 3. WHAT IS IT (screenshot) ============ */
{
  const s = newSlide();
  header(s, "Meet Orbittest_Client", "A desktop API client with a built-in flight deck.");
  const para = "Build and send HTTP & GraphQL requests, inspect every reply, and let the right-hand Insights panel grade, diff and scan each response automatically. Nothing to configure — it works as you send.";
  s.addText(para, { x: 0.6, y: 2.05, w: 5.0, h: 1.8, fontFace: FONT, fontSize: 14, color: C.mid, lineSpacingMultiple: 1.25 });
  const facts = [
    ["Local-first", "Your work lives in one workspace.json — no account, no cloud."],
    ["Built for testing", "Scripts, assertions, environments, collection & CI runs."],
    ["Dark & light themes", "Polished UI with an auto mode that matches your OS."],
    ["Electron desktop", "Cross-platform app; fast, native-feeling, offline-capable."],
  ];
  let fy = 3.82;
  facts.forEach(([t, d]) => {
    s.addShape(pptx.ShapeType.ellipse, { x: 0.62, y: fy + 0.08, w: 0.14, h: 0.14, fill: { color: C.green }, line: { type: "none" } });
    s.addText([{ text: t + "  ", options: { bold: true, color: C.text } }, { text: d, options: { color: C.mid } }],
      { x: 0.92, y: fy - 0.02, w: 4.7, h: 0.7, fontFace: FONT, fontSize: 12.5, lineSpacingMultiple: 1.05 });
    fy += 0.68;
  });
  // screenshot in framed card, taskbar masked
  const sx = 5.95, sy = 1.95, sw = 6.75, sh = sw * (768 / 1366);
  card(s, sx - 0.12, sy - 0.12, sw + 0.24, sh + 0.24, { fill: C.inset });
  s.addImage({ path: SHOT, x: sx, y: sy, w: sw, h: sh });
  // cover the bottom Windows taskbar (~5% of image height)
  s.addShape(pptx.ShapeType.rect, { x: sx, y: sy + sh - sh * 0.052, w: sw, h: sh * 0.052 + 0.02, fill: { color: C.inset }, line: { type: "none" } });
  s.addText("The Orbittest_Client window — sidebar, request builder, response, and the Insights panel.",
    { x: sx - 0.12, y: sy + sh + 0.18, w: sw + 0.24, h: 0.4, fontFace: FONT, fontSize: 10.5, italic: true, color: C.dim, align: "center" });
  footer(s, num());
}

/* ============ 4. CORE LOOP ============ */
{
  const s = newSlide();
  header(s, "The workflow", "One loop you'll repeat all day");
  const steps = [
    ["1", "Build", "Method, URL, headers, auth & body", C.green],
    ["2", "Send", "Ctrl+Enter — or run a whole collection", C.blue],
    ["3", "Read", "Status, timing, body, schema tree", C.indigo],
    ["4", "Validate", "Post-run tests turn green or red", C.magenta],
    ["5", "Save", "Reuse it, share it, version it", C.yellow],
  ];
  const cw = 2.28, gap = 0.18, startX = 0.6, y = 2.7, ch = 2.6;
  steps.forEach((st, i) => {
    const x = startX + i * (cw + gap);
    card(s, x, y, cw, ch);
    s.addShape(pptx.ShapeType.ellipse, { x: x + cw / 2 - 0.4, y: y + 0.35, w: 0.8, h: 0.8, fill: { color: "0E1A30" }, line: { color: st[3], width: 1.5 } });
    s.addText(st[0], { x: x + cw / 2 - 0.4, y: y + 0.35, w: 0.8, h: 0.8, fontFace: FONT, fontSize: 26, bold: true, color: st[3], align: "center", valign: "middle" });
    s.addText(st[1], { x: x + 0.1, y: y + 1.3, w: cw - 0.2, h: 0.45, fontFace: FONT, fontSize: 18, bold: true, color: C.text, align: "center" });
    s.addText(st[2], { x: x + 0.18, y: y + 1.78, w: cw - 0.36, h: 0.7, fontFace: FONT, fontSize: 11.5, color: C.mid, align: "center", lineSpacingMultiple: 1.1 });
    if (i < steps.length - 1) s.addText("›", { x: x + cw - 0.02, y: y, w: gap, h: ch, fontFace: FONT, fontSize: 22, bold: true, color: C.dim, align: "center", valign: "middle" });
  });
  s.addText("Build → Send → Read → Validate → Save. Everything else in Orbittest_Client accelerates this loop.",
    { x: 0.6, y: 5.7, w: 12.1, h: 0.5, fontFace: FONT, fontSize: 14, color: C.green, align: "center", italic: true });
  footer(s, num());
}

/* ============ 5. REQUEST BUILDER ============ */
{
  const s = newSlide();
  header(s, "Build requests", "Compose any request, precisely");
  // method chips
  const methods = [["GET", C.green], ["POST", C.yellow], ["PUT", C.indigo], ["PATCH", C.magenta], ["DELETE", C.red], ["HEAD", C.mid], ["OPTIONS", C.mid]];
  let mx = 0.6;
  s.addText("Methods, colour-coded at a glance:", { x: 0.6, y: 2.0, w: 12, h: 0.35, fontFace: FONT, fontSize: 13, color: C.mid });
  methods.forEach(([m, c]) => {
    const w = 0.55 + m.length * 0.13;
    s.addShape(pptx.ShapeType.roundRect, { x: mx, y: 2.42, w, h: 0.45, rectRadius: 0.08, fill: { color: "0E1626" }, line: { color: c, width: 1 } });
    s.addText(m, { x: mx, y: 2.42, w, h: 0.45, fontFace: FONT_M, fontSize: 12, bold: true, color: c, align: "center", valign: "middle" });
    mx += w + 0.18;
  });
  const feats = [
    ["Params & Headers", "Toggleable key/value rows with descriptions; auto-adds a fresh row as you type."],
    ["Auth, incl. OAuth 2.0", "Bearer, Basic, API key — plus full OAuth 2.0 (Auth Code + PKCE & Client Credentials)."],
    ["Body modes", "JSON (validated), raw text, form URL-encoded, multipart file uploads, and GraphQL."],
    ["{{variables}} + autocomplete", "Type {{ for scope-colored suggestions; unknown names are flagged in red."],
    ["Pre / Post-run scripts", "Real JS with syntax highlighting — prepares values and validates the reply."],
    ["Per-request settings", "Folder, timeout, follow-redirects, skip-TLS, and notes — saved per request."],
  ];
  const cw = 5.85, ch = 1.18, sx = 0.6, sy = 3.2, gx = 0.35, gy = 0.22;
  feats.forEach((f, i) => {
    const x = sx + (i % 2) * (cw + gx);
    const y = sy + Math.floor(i / 2) * (ch + gy);
    card(s, x, y, cw, ch);
    s.addText(f[0], { x: x + 0.3, y: y + 0.16, w: cw - 0.6, h: 0.4, fontFace: FONT, fontSize: 14.5, bold: true, color: C.green });
    s.addText(f[1], { x: x + 0.3, y: y + 0.56, w: cw - 0.6, h: 0.55, fontFace: FONT, fontSize: 11.5, color: C.mid, lineSpacingMultiple: 1.05 });
  });
  footer(s, num());
}

/* ============ 6. READ RESPONSES ============ */
{
  const s = newSlide();
  header(s, "Read responses", "Inspect every reply like a pro");
  // status badge row
  const badges = [["2xx", C.green, "OK"], ["3xx", C.blue, "Redirect"], ["4xx", C.yellow, "Your fault"], ["5xx", C.red, "Server"]];
  s.addText("Status badge tells you the outcome instantly:", { x: 0.6, y: 2.0, w: 12, h: 0.35, fontFace: FONT, fontSize: 13, color: C.mid });
  let bx = 0.6;
  badges.forEach(([code, c, lbl]) => {
    s.addShape(pptx.ShapeType.roundRect, { x: bx, y: 2.42, w: 2.7, h: 0.55, rectRadius: 0.1, fill: { color: "0E1626" }, line: { color: c, width: 1 } });
    s.addText([{ text: code + "  ", options: { bold: true, color: c, fontFace: FONT_M } }, { text: lbl, options: { color: C.mid } }],
      { x: bx + 0.2, y: 2.42, w: 2.5, h: 0.55, fontFace: FONT, fontSize: 13, valign: "middle" });
    bx += 2.9;
  });
  const feats = [
    ["Three views", "Pretty (syntax-highlighted), Raw (untouched), and Preview (renders HTML replies)."],
    ["Headers & Cookies", "Everything the server sent back, in clean tables."],
    ["Timeline", "Time split between waiting (TTFB) and downloading."],
    ["Inferred schema tree", "The shape of the data — fields and types — with a match %."],
    ["Tests tab", "Pass/fail results from your post-run assertions, in green & red."],
    ["Quick actions", "Copy body, download, or Copy as cURL in one click."],
  ];
  const cw = 5.85, ch = 1.18, sx = 0.6, sy = 3.3, gx = 0.35, gy = 0.2;
  feats.forEach((f, i) => {
    const x = sx + (i % 2) * (cw + gx);
    const y = sy + Math.floor(i / 2) * (ch + gy);
    card(s, x, y, cw, ch);
    s.addText(f[0], { x: x + 0.3, y: y + 0.16, w: cw - 0.6, h: 0.4, fontFace: FONT, fontSize: 14.5, bold: true, color: C.blue });
    s.addText(f[1], { x: x + 0.3, y: y + 0.56, w: cw - 0.6, h: 0.55, fontFace: FONT, fontSize: 11.5, color: C.mid, lineSpacingMultiple: 1.05 });
  });
  footer(s, num());
}

/* ============ 7. DIFFERENTIATORS GRID ============ */
{
  const s = newSlide();
  header(s, "What makes it different", "Six things you won't find in a typical REST client");
  const cards = [
    ["Flight Recorder", "Every send logged locally — click any past run to re-open that exact response.", C.blue],
    ["Contract Drift Radar", "Diffs each response's shape vs. the last run and flags added / removed / retyped fields.", C.magenta],
    ["Ghost Mock Server", "Turns your recorded replies into a live local server with a hit-count dashboard.", C.indigo],
    ["Secret Guard", "Scans responses, headers & URLs for tokens, JWTs, AWS & private keys, passwords.", C.yellow],
    ["Orbit Score", "A 0–100 workspace health grade: reliability + schema stability + speed.", C.green],
    ["Collection & Data Runner", "Run a whole collection — or data-driven iterations from a CSV/JSON file.", C.red],
  ];
  const cw = 3.86, ch = 1.95, sx = 0.6, sy = 2.45, gx = 0.27, gy = 0.27;
  cards.forEach((c, i) => {
    const x = sx + (i % 3) * (cw + gx);
    const y = sy + Math.floor(i / 3) * (ch + gy);
    card(s, x, y, cw, ch);
    s.addShape(pptx.ShapeType.rect, { x, y: y + 0.0, w: cw, h: 0.08, fill: { color: c[2] }, line: { type: "none" } });
    s.addText(c[0], { x: x + 0.28, y: y + 0.28, w: cw - 0.5, h: 0.5, fontFace: FONT, fontSize: 16.5, bold: true, color: C.text });
    s.addText(c[1], { x: x + 0.28, y: y + 0.82, w: cw - 0.5, h: 1.0, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.18 });
  });
  footer(s, num());
}

/* ============ 8. DRIFT RADAR ============ */
{
  const s = newSlide();
  header(s, "Deep dive", "Contract Drift Radar", C.magenta);
  s.addText("Orbittest_Client infers a schema from each JSON response and diffs it against the previous run of the same request. When the server quietly changes its data format, you see it the moment it happens — not in production.",
    { x: 0.6, y: 2.05, w: 6.0, h: 1.8, fontFace: FONT, fontSize: 14, color: C.mid, lineSpacingMultiple: 1.3 });
  const tags = [["+ Added", C.green, "email"], ["– Removed", C.red, "legacyId"], ["~ Modified", C.yellow, "age: string → number"]];
  let ty = 3.95;
  tags.forEach(([lbl, c, ex]) => {
    s.addShape(pptx.ShapeType.roundRect, { x: 0.6, y: ty, w: 1.9, h: 0.5, rectRadius: 0.1, fill: { color: "0E1626" }, line: { color: c, width: 1 } });
    s.addText(lbl, { x: 0.6, y: ty, w: 1.9, h: 0.5, fontFace: FONT, fontSize: 13, bold: true, color: c, align: "center", valign: "middle" });
    s.addText(ex, { x: 2.65, y: ty, w: 3.7, h: 0.5, fontFace: FONT_M, fontSize: 12, color: C.text, valign: "middle" });
    ty += 0.62;
  });
  // right callout
  card(s, 7.1, 2.05, 5.6, 4.4, { fill: C.bg2 });
  s.addText("Workspace Drift Report", { x: 7.4, y: 2.3, w: 5.0, h: 0.45, fontFace: FONT, fontSize: 17, bold: true, color: C.magenta });
  s.addText("One view aggregates drift across every request in your workspace — so you can audit an entire API's stability at a glance, not request by request.",
    { x: 7.4, y: 2.8, w: 5.0, h: 1.3, fontFace: FONT, fontSize: 13, color: C.mid, lineSpacingMultiple: 1.25 });
  s.addShape(pptx.ShapeType.line, { x: 7.4, y: 4.1, w: 5.0, h: 0, line: { color: C.border, width: 1 } });
  s.addText("Also feeds Schema Stability — 30% of your Orbit Score.", { x: 7.4, y: 4.25, w: 5.0, h: 0.6, fontFace: FONT, fontSize: 12.5, italic: true, color: C.text });
  s.addText("Why it matters", { x: 7.4, y: 5.0, w: 5, h: 0.35, fontFace: FONT, fontSize: 12, bold: true, color: C.dim, charSpacing: 1 });
  s.addText("Breaking API changes are the #1 source of silent integration bugs. Drift Radar makes them loud.",
    { x: 7.4, y: 5.35, w: 5.0, h: 0.9, fontFace: FONT, fontSize: 13, color: C.text, lineSpacingMultiple: 1.2 });
  footer(s, num());
}

/* ============ 9. GHOST MOCK ============ */
{
  const s = newSlide();
  header(s, "Deep dive", "Ghost Mock Server", C.indigo);
  s.addText("A stand-in server, built from replies you've already seen — so a frontend can keep developing while the real backend is down or unfinished.",
    { x: 0.6, y: 2.05, w: 12, h: 0.8, fontFace: FONT, fontSize: 14, color: C.mid, lineSpacingMultiple: 1.25 });
  const steps = [
    ["Record", "Send each request you want to mock at least once."],
    ["Toggle on", "Flip the Ghost card in the sidebar."],
    ["Serve", "Live at http://127.0.0.1:4010 — point your app at it."],
    ["Observe", "Open the dashboard at /__orbit__ for live hit counts per route."],
  ];
  const cw = 2.92, ch = 2.4, sx = 0.6, gap = 0.18, y = 3.1;
  steps.forEach((st, i) => {
    const x = sx + i * (cw + gap);
    card(s, x, y, cw, ch, { fill: C.card });
    s.addShape(pptx.ShapeType.ellipse, { x: x + 0.28, y: y + 0.3, w: 0.62, h: 0.62, fill: { color: "0E1A30" }, line: { color: C.indigo, width: 1.5 } });
    s.addText(String(i + 1), { x: x + 0.28, y: y + 0.3, w: 0.62, h: 0.62, fontFace: FONT, fontSize: 20, bold: true, color: C.indigo, align: "center", valign: "middle" });
    s.addText(st[0], { x: x + 0.28, y: y + 1.05, w: cw - 0.5, h: 0.45, fontFace: FONT, fontSize: 16, bold: true, color: C.text });
    s.addText(st[1], { x: x + 0.28, y: y + 1.5, w: cw - 0.56, h: 0.8, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.15 });
    if (i < steps.length - 1) s.addText("→", { x: x + cw - 0.02, y, w: gap, h: ch, fontFace: FONT, fontSize: 18, bold: true, color: C.indigo, align: "center", valign: "middle" });
  });
  s.addText("No mock framework, no fixture files — your real traffic becomes the spec.",
    { x: 0.6, y: 5.85, w: 12.1, h: 0.5, fontFace: FONT, fontSize: 14, italic: true, color: C.indigo, align: "center" });
  footer(s, num());
}

/* ============ 10. SECRET GUARD ============ */
{
  const s = newSlide();
  header(s, "Deep dive", "Secret Guard", C.yellow);
  s.addText("Every response, its headers, and the URL are scanned for leaked credentials — automatically, on each send. Stored URLs in history are masked so secrets never sit in plain text.",
    { x: 0.6, y: 2.05, w: 6.0, h: 1.6, fontFace: FONT, fontSize: 14, color: C.mid, lineSpacingMultiple: 1.3 });
  const scans = ["Bearer tokens", "JWTs", "AWS access keys", "Private keys", "Password-like values"];
  let sy2 = 3.8;
  scans.forEach((t) => {
    s.addShape(pptx.ShapeType.roundRect, { x: 0.6, y: sy2, w: 5.6, h: 0.5, rectRadius: 0.08, fill: { color: "0E1626" }, line: { color: C.border, width: 1 } });
    s.addShape(pptx.ShapeType.ellipse, { x: 0.82, y: sy2 + 0.16, w: 0.18, h: 0.18, fill: { color: C.yellow }, line: { type: "none" } });
    s.addText(t, { x: 1.15, y: sy2, w: 4.9, h: 0.5, fontFace: FONT, fontSize: 13, color: C.text, valign: "middle" });
    sy2 += 0.6;
  });
  card(s, 7.1, 2.05, 5.6, 4.3, { fill: C.bg2 });
  s.addText("⚠  Heads-up, not noise", { x: 7.4, y: 2.35, w: 5, h: 0.45, fontFace: FONT, fontSize: 17, bold: true, color: C.yellow });
  s.addText("If you're testing auth, a token in the response is expected — Secret Guard simply flags it so an accidental leak never goes unnoticed.",
    { x: 7.4, y: 2.85, w: 5.0, h: 1.3, fontFace: FONT, fontSize: 13, color: C.mid, lineSpacingMultiple: 1.25 });
  s.addShape(pptx.ShapeType.line, { x: 7.4, y: 4.25, w: 5.0, h: 0, line: { color: C.border, width: 1 } });
  s.addText("Security review built into your everyday testing — no extra step, no data leaving your machine.",
    { x: 7.4, y: 4.45, w: 5.0, h: 1.2, fontFace: FONT, fontSize: 13.5, color: C.text, lineSpacingMultiple: 1.25 });
  footer(s, num());
}

/* ============ 11. ORBIT SCORE ============ */
{
  const s = newSlide();
  header(s, "Deep dive", "Orbit Score", C.green);
  // big score dial
  card(s, 0.6, 2.2, 4.2, 4.0, { fill: C.bg2 });
  s.addShape(pptx.ShapeType.ellipse, { x: 1.5, y: 2.7, w: 2.4, h: 2.4, fill: { color: "0E1A30" }, line: { color: C.green, width: 4 } });
  s.addText("100", { x: 1.5, y: 3.05, w: 2.4, h: 1.0, fontFace: FONT, fontSize: 54, bold: true, color: C.green, align: "center" });
  s.addText("Orbit Score", { x: 1.5, y: 4.05, w: 2.4, h: 0.5, fontFace: FONT, fontSize: 15, color: C.mid, align: "center" });
  s.addText("One honest number for workspace health", { x: 0.85, y: 5.35, w: 3.7, h: 0.7, fontFace: FONT, fontSize: 12.5, italic: true, color: C.text, align: "center", lineSpacingMultiple: 1.15 });
  // breakdown
  const parts = [["Reliability", "50%", "How often requests succeed (2xx rate)", C.green],
    ["Schema Stability", "30%", "How often the response shape stays the same", C.magenta],
    ["Speed", "20%", "Average response time", C.blue]];
  let py = 2.35;
  parts.forEach(([t, pct, d, c]) => {
    card(s, 5.2, py, 7.5, 1.18, { fill: C.card });
    s.addShape(pptx.ShapeType.rect, { x: 5.2, y: py + 0.18, w: 0.07, h: 0.82, fill: { color: c }, line: { type: "none" } });
    s.addText(t, { x: 5.5, y: py + 0.18, w: 4.5, h: 0.45, fontFace: FONT, fontSize: 17, bold: true, color: C.text });
    s.addText(pct, { x: 10.5, y: py + 0.12, w: 2.0, h: 0.55, fontFace: FONT, fontSize: 26, bold: true, color: c, align: "right" });
    s.addText(d, { x: 5.5, y: py + 0.64, w: 6.9, h: 0.4, fontFace: FONT, fontSize: 12.5, color: C.mid });
    py += 1.34;
  });
  footer(s, num());
}

/* ============ OAUTH 2.0 (deep dive) ============ */
{
  const s = newSlide();
  header(s, "Deep dive", "OAuth 2.0, built in", C.blue);
  s.addText("Real OAuth 2.0 — not just a token box. Sign in with Authorization Code + PKCE, or fetch a service token with Client Credentials. One click gets a token, and it auto-refreshes on the next send when it expires.",
    { x: 0.6, y: 2.05, w: 6.0, h: 1.9, fontFace: FONT, fontSize: 14, color: C.mid, lineSpacingMultiple: 1.3 });
  const rows = [
    ["Authorization Code + PKCE", "In-app browser login for user-facing APIs."],
    ["Client Credentials", "Machine-to-machine tokens — no browser needed."],
    ["Auto-refresh on send", "Expired tokens are renewed transparently."],
    ["One-click token status", "See expiry; re-authorize or clear in a tap."],
  ];
  let ry = 4.05;
  rows.forEach(([t, d]) => {
    s.addShape(pptx.ShapeType.ellipse, { x: 0.62, y: ry + 0.07, w: 0.16, h: 0.16, fill: { color: C.blue }, line: { type: "none" } });
    s.addText([{ text: t + "  —  ", options: { bold: true, color: C.text } }, { text: d, options: { color: C.mid } }],
      { x: 0.95, y: ry - 0.06, w: 5.6, h: 0.5, fontFace: FONT, fontSize: 12.5, lineSpacingMultiple: 1.05 });
    ry += 0.6;
  });
  // right: security callout
  card(s, 7.1, 2.05, 5.6, 4.4, { fill: C.bg2 });
  s.addText("🔒  Secrets never hit your disk in plain text", { x: 7.4, y: 2.3, w: 5.0, h: 0.7, fontFace: FONT, fontSize: 16, bold: true, color: C.green, lineSpacingMultiple: 1.1 });
  s.addText("The client secret and access / refresh tokens are stored OS-encrypted (Windows DPAPI · macOS Keychain), keyed per request — never written to workspace.json.",
    { x: 7.4, y: 3.15, w: 5.0, h: 1.3, fontFace: FONT, fontSize: 13, color: C.mid, lineSpacingMultiple: 1.25 });
  s.addShape(pptx.ShapeType.line, { x: 7.4, y: 4.55, w: 5.0, h: 0, line: { color: C.border, width: 1 } });
  s.addText("So Secret Guard and git export never see them. Security and convenience, together.",
    { x: 7.4, y: 4.7, w: 5.0, h: 1.0, fontFace: FONT, fontSize: 13.5, color: C.text, lineSpacingMultiple: 1.25 });
  footer(s, num());
}

/* ============ 12. VARIABLES & ENVIRONMENTS ============ */
{
  const s = newSlide();
  header(s, "Variables & environments", "Write once, switch contexts in a click");
  s.addText("Use {{name}} in any field. Define values across four scopes and switch between Dev, QA and Production instantly — the same request names work everywhere.",
    { x: 0.6, y: 2.0, w: 12, h: 0.8, fontFace: FONT, fontSize: 14, color: C.mid, lineSpacingMultiple: 1.25 });
  const scopes = [["Local", "this send only", C.yellow], ["Environment", "active env (Dev/QA/Prod)", C.green], ["Collection", "one API", C.indigo], ["Global", "everywhere", C.blue]];
  const cw = 2.92, ch = 1.7, sx = 0.6, gap = 0.18, y = 3.0;
  scopes.forEach((sc, i) => {
    const x = sx + i * (cw + gap);
    card(s, x, y, cw, ch);
    s.addText(sc[0], { x: x + 0.2, y: y + 0.25, w: cw - 0.4, h: 0.5, fontFace: FONT, fontSize: 18, bold: true, color: sc[2], align: "center" });
    s.addText(sc[1], { x: x + 0.2, y: y + 0.85, w: cw - 0.4, h: 0.6, fontFace: FONT, fontSize: 12.5, color: C.mid, align: "center", lineSpacingMultiple: 1.1 });
    if (i < scopes.length - 1) s.addText(">", { x: x + cw - 0.02, y, w: gap, h: ch, fontFace: FONT, fontSize: 20, bold: true, color: C.dim, align: "center", valign: "middle" });
  });
  s.addShape(pptx.ShapeType.roundRect, { x: 0.6, y: 5.1, w: 12.1, h: 0.9, rectRadius: 0.1, fill: { color: "0E1626" }, line: { color: C.border, width: 1 } });
  s.addText([{ text: "Precedence (narrowest wins):   ", options: { color: C.mid } },
    { text: "Local  >  Environment  >  Collection  >  Global", options: { color: C.green, bold: true, fontFace: FONT_M } }],
    { x: 0.6, y: 5.1, w: 12.1, h: 0.9, fontFace: FONT, fontSize: 16, align: "center", valign: "middle" });
  footer(s, num());
}

/* ============ 13. SCRIPTING ============ */
{
  const s = newSlide();
  header(s, "Scripting", "Automate around every request");
  // pre-run
  card(s, 0.6, 2.1, 5.85, 2.0, { fill: C.bg2 });
  s.addText("Pre-Run — before the send", { x: 0.9, y: 2.3, w: 5.3, h: 0.4, fontFace: FONT, fontSize: 15, bold: true, color: C.blue });
  s.addText([{ text: "ot.setVar(", options: { color: C.text } }, { text: "\"requestId\"", options: { color: C.green } }, { text: ", ot.", options: { color: C.text } }, { text: "uuid", options: { color: C.yellow } }, { text: "());", options: { color: C.text } }],
    { x: 0.9, y: 2.75, w: 5.3, h: 0.4, fontFace: FONT_M, fontSize: 12.5 });
  s.addText("Prepare values: setVar, uuid, timestamp, env.get. 10 ready-made snippets included.",
    { x: 0.9, y: 3.25, w: 5.3, h: 0.7, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.15 });
  // post-run
  card(s, 6.85, 2.1, 5.85, 2.0, { fill: C.bg2 });
  s.addText("Post-Run — after the reply", { x: 7.15, y: 2.3, w: 5.3, h: 0.4, fontFace: FONT, fontSize: 15, bold: true, color: C.magenta });
  s.addText([{ text: "ot.test(", options: { color: C.text } }, { text: "\"status is 200\"", options: { color: C.green } }, { text: ", () => {", options: { color: C.text } }],
    { x: 7.15, y: 2.75, w: 5.3, h: 0.35, fontFace: FONT_M, fontSize: 12 });
  s.addText("  ot.expect(ot.response.status).toBe(200); });", { x: 7.15, y: 3.05, w: 5.3, h: 0.35, fontFace: FONT_M, fontSize: 12, color: C.text });
  s.addText("Validate the reply: test + expect matchers. Results land in the Tests tab.",
    { x: 7.15, y: 3.45, w: 5.3, h: 0.6, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.15 });
  // combo callout
  card(s, 0.6, 4.35, 12.1, 1.95, { fill: C.card });
  s.addText("Real-world combo: capture a token, reuse it everywhere", { x: 0.9, y: 4.55, w: 11.5, h: 0.4, fontFace: FONT, fontSize: 15, bold: true, color: C.green });
  s.addText("In a Login request's post-run, save the token to the active environment; then set Auth → Bearer Token to {{token}} in every other request. It flows automatically.",
    { x: 0.9, y: 5.0, w: 11.5, h: 0.7, fontFace: FONT, fontSize: 13, color: C.mid, lineSpacingMultiple: 1.2 });
  s.addText("ot.setEnvVar(\"token\", ot.response.json.token);   //  also: setCollectionVar, setGlobalVar",
    { x: 0.9, y: 5.7, w: 11.5, h: 0.4, fontFace: FONT_M, fontSize: 12, color: C.blue });
  footer(s, num());
}

/* ============ CLI / CI RUNNER ============ */
{
  const s = newSlide();
  header(s, "Run it in CI", "The same tests — now headless", C.green);
  s.addText("Drop Orbittest into your pipeline. The CLI runs a collection or folder outside the app, executing the very same pre/post-run scripts and assertions you wrote — one source of truth, in the app and in CI.",
    { x: 0.6, y: 2.0, w: 12.1, h: 0.8, fontFace: FONT, fontSize: 14, color: C.mid, lineSpacingMultiple: 1.25 });
  // command box
  s.addShape(pptx.ShapeType.roundRect, { x: 0.6, y: 2.92, w: 12.1, h: 0.62, rectRadius: 0.08, fill: { color: C.inset }, line: { color: C.border, width: 1 } });
  s.addText([{ text: "$ ", options: { color: C.green, bold: true } },
    { text: "orbittest run workspace.json -c \"Smoke\" -r human,json,junit", options: { color: C.text } }],
    { x: 0.9, y: 2.92, w: 11.6, h: 0.62, fontFace: FONT_M, fontSize: 14, valign: "middle" });
  const cards = [
    ["Three reporters", "Human console, JSON, and JUnit XML for GitHub / GitLab / Jenkins dashboards.", C.blue],
    ["Build-gating exit codes", "0 = all passed · 1 = test failures · 2 = fatal — fails the pipeline when tests fail.", C.red],
    ["Data-driven runs", "One iteration per row of a CSV / JSON file; filter by collection or folder.", C.yellow],
    ["The same engine", "Variables, auth, scripts & assertions — identical behavior to the desktop app.", C.green],
  ];
  const cw = 5.85, ch = 1.4, sx = 0.6, sy = 3.82, gx = 0.35, gy = 0.22;
  cards.forEach((c, i) => {
    const x = sx + (i % 2) * (cw + gx);
    const y = sy + Math.floor(i / 2) * (ch + gy);
    card(s, x, y, cw, ch);
    s.addShape(pptx.ShapeType.rect, { x, y, w: cw, h: 0.07, fill: { color: c[2] }, line: { type: "none" } });
    s.addText(c[0], { x: x + 0.3, y: y + 0.2, w: cw - 0.6, h: 0.4, fontFace: FONT, fontSize: 15.5, bold: true, color: C.text });
    s.addText(c[1], { x: x + 0.3, y: y + 0.62, w: cw - 0.6, h: 0.7, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.15 });
  });
  footer(s, num());
}

/* ============ NEW: BEACON — CAPTURE ============ */
{
  const s = newSlide();
  header(s, "New · capture", "Beacon — see every request leave your machine", C.blue);
  s.addText("A built-in capturing proxy (think Charles or Fiddler), inside Orbittest. Start it once and it routes your system traffic through itself, then records every HTTP(S) call — no separate tool, no data leaving your computer.",
    { x: 0.6, y: 1.95, w: 12.1, h: 0.95, fontFace: FONT, fontSize: 13.5, color: C.mid, lineSpacingMultiple: 1.2 });
  const items = [
    ["One-click capture", "Flip Start — Beacon points the system proxy at itself and restores it on stop (even after a crash).", C.green],
    ["HTTPS decryption", "Opt-in MITM via a root CA generated on your machine; the key is OS-encrypted and never shipped.", C.blue],
    ["Pinning-safe by default", "Blind-tunnels unless you decrypt, with a per-host allowlist — won't break cert-pinned apps.", C.indigo],
    ["Replay & export", "Turn a captured call back into a request, scan it with Secret Guard, or export the session as HAR.", C.yellow],
  ];
  const cw = 5.8, ch = 1.5, gy = 3.0;
  items.forEach((it, i) => {
    const x = 0.6 + (i % 2) * (cw + 0.35);
    const y = gy + Math.floor(i / 2) * (ch + 0.3);
    card(s, x, y, cw, ch);
    s.addShape(pptx.ShapeType.rect, { x, y: y + 0.18, w: 0.06, h: ch - 0.36, fill: { color: it[2] }, line: { type: "none" } });
    s.addText(it[0], { x: x + 0.35, y: y + 0.2, w: cw - 0.6, h: 0.4, fontFace: FONT, fontSize: 15.5, bold: true, color: C.text });
    s.addText(it[1], { x: x + 0.35, y: y + 0.62, w: cw - 0.6, h: 0.8, fontFace: FONT, fontSize: 11.5, color: C.mid, lineSpacingMultiple: 1.12 });
  });
  s.addText("Capture HTTP fully, decrypt HTTPS when you choose — all on your machine.",
    { x: 0.6, y: 6.55, w: 12.1, h: 0.4, fontFace: FONT, fontSize: 13, italic: true, color: C.green, align: "center" });
  footer(s, num());
}

/* ============ NEW: BEACON — SERVICE HEALTH ============ */
{
  const s = newSlide();
  header(s, "New · observe", "Service Health — an APM dashboard for any API", C.green);
  s.addText("Beacon's captured traffic becomes a live, New-Relic-style dashboard — the golden signals and more, computed entirely on your machine.",
    { x: 0.6, y: 1.95, w: 12.1, h: 0.7, fontFace: FONT, fontSize: 13.5, color: C.mid, lineSpacingMultiple: 1.2 });
  // metric stat cards
  const stats = [["1.2k", "Throughput", "req / min", C.green], ["0.4%", "Error rate", "golden signal", C.red], ["128 ms", "p95 latency", "p50 · p90 · p99", C.blue], ["0.98", "Apdex", "satisfaction", C.indigo]];
  const sw = 2.92, sh = 1.5, ssx = 0.6, ssy = 2.75, sgx = 0.27;
  stats.forEach((st, i) => {
    const x = ssx + i * (sw + sgx);
    card(s, x, ssy, sw, sh);
    s.addText(st[0], { x: x + 0.1, y: ssy + 0.22, w: sw - 0.2, h: 0.6, fontFace: FONT, fontSize: 26, bold: true, color: st[3], align: "center" });
    s.addText(st[1], { x: x + 0.1, y: ssy + 0.85, w: sw - 0.2, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: C.text, align: "center" });
    s.addText(st[2], { x: x + 0.1, y: ssy + 1.16, w: sw - 0.2, h: 0.3, fontFace: FONT, fontSize: 10.5, color: C.dim, align: "center" });
  });
  // panel pills
  s.addText("Plus the panels that explain the numbers:", { x: 0.6, y: 4.55, w: 12, h: 0.35, fontFace: FONT, fontSize: 12.5, color: C.mid });
  const pills = ["Service map", "Honeycomb health", "Status mix", "Latency histogram", "Top endpoints & hosts", "Exposed secrets", "Bandwidth", "Third-party split", "Compression & cache", "HAR export"];
  let px = 0.6, py = 4.95; const ph = 0.5;
  pills.forEach((p) => {
    const w = 0.32 + p.length * 0.105;
    if (px + w > 12.7) { px = 0.6; py += ph + 0.18; }
    s.addShape(pptx.ShapeType.roundRect, { x: px, y: py, w, h: ph, rectRadius: 0.25, fill: { color: "0E1A30" }, line: { color: C.border, width: 1 } });
    s.addText(p, { x: px, y: py, w, h: ph, fontFace: FONT, fontSize: 11.5, color: C.text, align: "center", valign: "middle" });
    px += w + 0.18;
  });
  s.addText("APM without an agent — observability for APIs you don't even own.",
    { x: 0.6, y: 6.55, w: 12.1, h: 0.4, fontFace: FONT, fontSize: 13, italic: true, color: C.green, align: "center" });
  footer(s, num());
}

/* ============ NEW: PULSAR — SCHEDULED MONITORS ============ */
{
  const s = newSlide();
  header(s, "New · monitor", "Pulsar — scheduled monitoring, on your machine", C.indigo);
  s.addText("Turn any collection into a monitor that runs on a schedule and tracks uptime, latency and test pass-rate over time — a local alternative to cloud uptime monitors, with no per-run billing.",
    { x: 0.6, y: 1.95, w: 12.1, h: 0.9, fontFace: FONT, fontSize: 13.5, color: C.mid, lineSpacingMultiple: 1.2 });
  // left column: dashboard / what it tracks
  card(s, 0.6, 3.0, 5.95, 3.35);
  s.addText("WHAT IT TRACKS", { x: 0.9, y: 3.2, w: 5.4, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: C.indigo, charSpacing: 1 });
  [
    "Uptime, error rate, p95 latency & test pass-rate",
    "Per-run drill-down: All / Passed / Failed / Errors / Console Log",
    "SLO & error-budget tracking over a rolling window",
    "Data-driven runs (one run per CSV/JSON row)",
    "Exportable static status page (self-contained HTML)",
  ].forEach((t, i) => {
    s.addText("›", { x: 0.9, y: 3.62 + i * 0.52, w: 0.3, h: 0.4, fontFace: FONT, fontSize: 14, bold: true, color: C.indigo });
    s.addText(t, { x: 1.2, y: 3.6 + i * 0.52, w: 5.2, h: 0.5, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.05, valign: "middle" });
  });
  // right column: alerts
  card(s, 6.78, 3.0, 5.95, 3.35);
  s.addText("ALERTS", { x: 7.08, y: 3.2, w: 5.4, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: C.green, charSpacing: 1 });
  [
    ["Failure & threshold", "error-rate / p95 breaches, with N-consecutive debounce", C.red],
    ["Schema drift", "the API's response shape changed between runs", C.magenta],
    ["Secret leak", "a credential appeared in a response (Secret Guard)", C.yellow],
    ["Delivery", "desktop notifications + Slack-compatible webhooks", C.blue],
  ].forEach((a, i) => {
    const y = 3.62 + i * 0.62;
    s.addShape(pptx.ShapeType.rect, { x: 7.08, y: y + 0.04, w: 0.05, h: 0.42, fill: { color: a[2] }, line: { type: "none" } });
    s.addText([{ text: a[0] + "  ", options: { bold: true, color: C.text } }, { text: a[1], options: { color: C.mid } }],
      { x: 7.25, y, w: 5.3, h: 0.55, fontFace: FONT, fontSize: 11.5, lineSpacingMultiple: 1.05, valign: "middle" });
  });
  s.addText("Runs while the app is open — or always-on via the CLI (Task Scheduler / cron).",
    { x: 0.6, y: 6.55, w: 12.1, h: 0.4, fontFace: FONT, fontSize: 13, italic: true, color: C.indigo, align: "center" });
  footer(s, num());
}

/* ============ NEW: SYNC & IMPORT ============ */
{
  const s = newSlide();
  header(s, "New · sync & import", "Push to GitHub. Import from anywhere.", C.blue);
  // Source control column
  card(s, 0.6, 2.2, 5.95, 4.0);
  s.addText("SOURCE CONTROL", { x: 0.9, y: 2.42, w: 5.4, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: C.blue, charSpacing: 1 });
  s.addText("Commit & push your workspace to GitHub from inside the app — no external Git client.",
    { x: 0.9, y: 2.78, w: 5.4, h: 0.7, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.15 });
  [
    "Real staging: stage / unstage / stage-all",
    "Separate Commit & Push, or one-click Commit & Push",
    "Per-collection push",
    "Inline diffs + commit history",
    "PAT stored OS-encrypted, never shown to the UI",
    "Secret variables redacted before every push",
  ].forEach((t, i) => {
    s.addText("✓", { x: 0.9, y: 3.55 + i * 0.42, w: 0.3, h: 0.35, fontFace: FONT, fontSize: 12, bold: true, color: C.green });
    s.addText(t, { x: 1.2, y: 3.55 + i * 0.42, w: 5.2, h: 0.35, fontFace: FONT, fontSize: 11.5, color: C.text, valign: "middle" });
  });
  // Import column
  card(s, 6.78, 2.2, 5.95, 4.0);
  s.addText("IMPORT FROM ANYWHERE", { x: 7.08, y: 2.42, w: 5.4, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: C.green, charSpacing: 1 });
  s.addText("The Collections “+” menu creates or imports collections from four sources:",
    { x: 7.08, y: 2.78, w: 5.4, h: 0.7, fontFace: FONT, fontSize: 12, color: C.mid, lineSpacingMultiple: 1.15 });
  [
    ["File", "a Postman v2.1 or Orbittest collection .json"],
    ["URL", "fetch a collection JSON straight from a link"],
    ["GitHub", "clone a repo and import every collection it finds"],
    ["Git repository", "any HTTPS repo, with branch + token for private"],
  ].forEach((it, i) => {
    const y = 3.55 + i * 0.62;
    s.addShape(pptx.ShapeType.roundRect, { x: 7.08, y, w: 1.65, h: 0.46, rectRadius: 0.1, fill: { color: "0E1A30" }, line: { color: C.blue, width: 1 } });
    s.addText(it[0], { x: 7.08, y, w: 1.65, h: 0.46, fontFace: FONT, fontSize: 11.5, bold: true, color: C.blue, align: "center", valign: "middle" });
    s.addText(it[1], { x: 8.85, y, w: 3.7, h: 0.46, fontFace: FONT, fontSize: 11, color: C.mid, valign: "middle" });
  });
  s.addText("Postman & Orbittest formats — variables and environments come along.",
    { x: 0.6, y: 6.5, w: 12.1, h: 0.4, fontFace: FONT, fontSize: 13, italic: true, color: C.blue, align: "center" });
  footer(s, num());
}

/* ============ 14. INTEGRATE & SHARE ============ */
{
  const s = newSlide();
  header(s, "Integrate & share", "Fits the rest of your toolchain");
  const cards = [
    ["Code generation", "Turn any request into cURL, JavaScript fetch, Axios, or Python requests — always in sync with the open request.", C.green],
    ["Import", "Paste a cURL command, or open a Postman v2.1 collection (folders preserved).", C.blue],
    ["Git-friendly export", "Write one stably-ordered file per collection for clean version-control diffs.", C.indigo],
    ["Client certificates (mTLS)", "Attach a client cert/key per host, with *.example.com wildcard support.", C.magenta],
  ];
  const cw = 5.85, ch = 1.85, sx = 0.6, sy = 2.3, gx = 0.35, gy = 0.3;
  cards.forEach((c, i) => {
    const x = sx + (i % 2) * (cw + gx);
    const y = sy + Math.floor(i / 2) * (ch + gy);
    card(s, x, y, cw, ch);
    s.addShape(pptx.ShapeType.rect, { x, y, w: cw, h: 0.08, fill: { color: c[2] }, line: { type: "none" } });
    s.addText(c[0], { x: x + 0.3, y: y + 0.3, w: cw - 0.6, h: 0.45, fontFace: FONT, fontSize: 16.5, bold: true, color: C.text });
    s.addText(c[1], { x: x + 0.3, y: y + 0.82, w: cw - 0.6, h: 0.9, fontFace: FONT, fontSize: 12.5, color: C.mid, lineSpacingMultiple: 1.2 });
  });
  footer(s, num());
}

/* ============ 15. LOCAL-FIRST / PRIVACY ============ */
{
  const s = newSlide();
  header(s, "Privacy by design", "Everything stays on your machine");
  s.addShape(pptx.ShapeType.ellipse, { x: 0.9, y: 2.6, w: 1.2, h: 1.2, fill: { color: "0E1A30" }, line: { color: C.green, width: 3 } });
  s.addText("🔒", { x: 0.9, y: 2.6, w: 1.2, h: 1.2, fontSize: 36, align: "center", valign: "middle" });
  const pts = [
    ["No account, no cloud", "There's no login and nothing to sign up for. Your data never leaves the device."],
    ["One workspace file", "All collections, environments and history live in Documents/Orbittest/workspace.json."],
    ["Crash-safe writes", "The workspace is written atomically — a crash mid-save won't corrupt it."],
    ["Yours to back up", "Copy the file or use Export Workspace; switch projects with the workspace menu."],
  ];
  let py = 2.45;
  pts.forEach(([t, d]) => {
    s.addShape(pptx.ShapeType.ellipse, { x: 2.6, y: py + 0.1, w: 0.16, h: 0.16, fill: { color: C.green }, line: { type: "none" } });
    s.addText([{ text: t + "  —  ", options: { bold: true, color: C.text } }, { text: d, options: { color: C.mid } }],
      { x: 2.9, y: py - 0.04, w: 9.7, h: 0.6, fontFace: FONT, fontSize: 14, lineSpacingMultiple: 1.1 });
    py += 0.95;
  });
  footer(s, num());
}

/* ============ 16. LIVE DEMO ============ */
{
  const s = newSlide();
  header(s, "Live demo", "Create a user, then verify it — in 60 seconds", C.blue);
  const steps = [
    ["New request", "+ on a collection. Name it “Create User”, folder “Users”."],
    ["Method & URL", "POST  https://jsonplaceholder.typicode.com/users"],
    ["Body (JSON)", "{ \"name\": \"Jane Cooper\", \"email\": \"jane@example.test\" }"],
    ["Post-Run test", "ot.expect([200,201]).toContain(ot.response.status)"],
    ["Send (Ctrl+Enter)", "201 Created, the user echoed back, a green pass in Tests."],
    ["Save (Ctrl+S)", "It's in your sidebar to reuse anytime."],
  ];
  let py = 2.4;
  steps.forEach((st, i) => {
    s.addShape(pptx.ShapeType.ellipse, { x: 0.7, y: py, w: 0.55, h: 0.55, fill: { color: "0E1A30" }, line: { color: C.blue, width: 1.5 } });
    s.addText(String(i + 1), { x: 0.7, y: py, w: 0.55, h: 0.55, fontFace: FONT, fontSize: 18, bold: true, color: C.blue, align: "center", valign: "middle" });
    s.addText([{ text: st[0] + "   ", options: { bold: true, color: C.text, fontFace: FONT } },
      { text: st[1], options: { color: C.mid, fontFace: st[1].match(/[{}().]/) ? FONT_M : FONT, fontSize: 12.5 } }],
      { x: 1.45, y: py + 0.02, w: 11.2, h: 0.55, fontFace: FONT, fontSize: 14.5, valign: "middle" });
    py += 0.72;
  });
  footer(s, num());
}

/* ============ 17. COMPARISON ============ */
{
  const s = newSlide();
  header(s, "Why Orbittest_Client", "What a typical API client leaves on the table");
  const cross = { text: "✗", options: { color: C.red, bold: true, align: "center", valign: "middle" } };
  const checkG = (t) => ({ text: t, options: { color: C.green, bold: true, align: "center", valign: "middle" } });
  const mid = (t) => ({ text: t, options: { color: C.mid, align: "center", valign: "middle", italic: true } });
  const cap = (t) => ({ text: t, options: { color: C.text, align: "left", valign: "middle", bold: true } });
  const hdr = (t, c) => ({ text: t, options: { color: c, bold: true, align: "center", valign: "middle", fill: { color: "0E1A30" }, fontSize: 14 } });
  const rows = [
    [{ text: "Capability", options: { color: C.dim, align: "left", valign: "middle", bold: true, fill: { color: "0E1A30" } } },
      hdr("Typical API client", C.mid), hdr("Orbittest_Client", C.green)],
    [cap("Send requests & read responses"), checkG("✓"), checkG("✓")],
    [cap("Detect response-shape (contract) drift"), cross, checkG("✓")],
    [cap("Scan replies & headers for leaked secrets"), cross, checkG("✓")],
    [cap("Single workspace health score"), cross, checkG("✓")],
    [cap("Mock a server from your real responses"), mid("separate tool"), checkG("✓ built in")],
    [cap("Run in CI with JUnit reports"), mid("separate tool (Newman)"), checkG("✓ built-in CLI")],
    [cap("Full local log of every send"), mid("limited"), checkG("✓")],
    [cap("Fully offline — no account, no cloud"), mid("sign-in / sync"), checkG("✓ local-first")],
  ];
  s.addTable(rows, {
    x: 0.6, y: 2.1, w: 12.13, colW: [6.13, 3.0, 3.0],
    rowH: 0.45, fontFace: FONT, fontSize: 13, color: C.text,
    border: { type: "solid", color: C.border, pt: 1 },
    fill: { color: C.card }, valign: "middle", margin: [2, 8, 2, 8],
  });
  s.addText("Same everyday workflow — plus an Insights layer that watches your back. No extra tools, no data leaving the machine.",
    { x: 0.6, y: 6.45, w: 12.1, h: 0.45, fontFace: FONT, fontSize: 13.5, italic: true, color: C.green, align: "center" });
  footer(s, num());
}

/* ============ 18. CLOSING ============ */
{
  const s = pptx.addSlide();
  s.background = { color: C.bg };
  s.addShape(pptx.ShapeType.ellipse, { x: 3.6, y: 0.4, w: 6.1, h: 5.5, fill: { color: "16294F" }, line: { type: "none" } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: H, fill: { color: C.bg, transparency: 32 }, line: { type: "none" } });
  s.addImage({ path: LOGO, x: W / 2 - 0.7, y: 1.5, w: 1.4, h: 1.4 });
  s.addText("Test with confidence.", { x: 0, y: 3.05, w: W, h: 0.9, fontFace: FONT, fontSize: 44, bold: true, color: C.text, align: "center" });
  s.addText("Build, send, validate — and let Orbittest_Client catch the drift, leaks and regressions for you.",
    { x: 1.5, y: 4.0, w: W - 3, h: 0.6, fontFace: FONT, fontSize: 16, color: C.mid, align: "center" });
  s.addShape(pptx.ShapeType.roundRect, { x: W / 2 - 1.85, y: 4.95, w: 3.7, h: 0.62, rectRadius: 0.31, fill: { color: C.green } });
  s.addText("orbittest.dev", { x: W / 2 - 1.85, y: 4.95, w: 3.7, h: 0.62, fontFace: FONT, fontSize: 18, bold: true, color: "06210F", align: "center", valign: "middle" });
  s.addText("Local-first  ·  No account  ·  No cloud", { x: 0, y: 5.85, w: W, h: 0.4, fontFace: FONT, fontSize: 12, color: C.dim, align: "center", charSpacing: 1 });
}

/* ============ 19. THE MIND BEHIND IT (photo) ============ */
{
  const fs = require("fs");
  const PHOTO = path.join(ROOT, "assets", "founder.png");
  const gold = "C9A24B";
  const s = pptx.addSlide();
  s.background = { color: C.bg };
  s.addShape(pptx.ShapeType.ellipse, { x: 6.4, y: 0.3, w: 6.4, h: 6.9, fill: { color: "16294F" }, line: { type: "none" } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: H, fill: { color: C.bg, transparency: 34 }, line: { type: "none" } });

  // left text column
  s.addShape(pptx.ShapeType.rect, { x: 0.8, y: 1.55, w: 0.07, h: 0.34, fill: { color: gold }, line: { type: "none" } });
  s.addText("THE MIND BEHIND IT", { x: 1.02, y: 1.5, w: 6, h: 0.4, fontFace: FONT, fontSize: 13, bold: true, color: gold, charSpacing: 2, valign: "middle" });
  s.addText("Abhay", { x: 0.8, y: 2.1, w: 6.6, h: 1.0, fontFace: FONT, fontSize: 52, bold: true, color: C.text });
  s.addText("Creator of Orbittest_Client", { x: 0.82, y: 3.15, w: 6.6, h: 0.5, fontFace: FONT, fontSize: 18, color: C.green });
  s.addText("“I build tools I wish I had.”", { x: 0.82, y: 3.95, w: 6.4, h: 0.7, fontFace: FONT, fontSize: 17, italic: true, color: C.mid });
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 4.95, w: 3.0, h: 0.55, rectRadius: 0.27, fill: { color: "0E1A30" }, line: { color: C.blue, width: 1 } });
  s.addText("orbittest.dev", { x: 0.82, y: 4.95, w: 3.0, h: 0.55, fontFace: FONT, fontSize: 15, bold: true, color: C.blue, align: "center", valign: "middle" });

  // LinkedIn QR
  const QR = path.join(ROOT, "assets", "linkedin-qr.png");
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 5.75, w: 1.35, h: 1.35, rectRadius: 0.08, fill: { color: "FFFFFF" }, line: { type: "none" } });
  if (require("fs").existsSync(QR)) s.addImage({ path: QR, x: 0.92, y: 5.85, w: 1.15, h: 1.15 });
  s.addText([{ text: "Connect on LinkedIn\n", options: { bold: true, color: C.text } },
    { text: "linkedin.com/in/abhay-kumar-qa", options: { color: C.mid, fontSize: 11 } }],
    { x: 2.35, y: 5.85, w: 4.0, h: 1.15, fontFace: FONT, fontSize: 13.5, valign: "middle", lineSpacingMultiple: 1.2 });

  // right: circular photo with gold orbit ring
  const d = 4.3, px = 8.0, py = 1.6;
  s.addShape(pptx.ShapeType.ellipse, { x: px - 0.13, y: py - 0.13, w: d + 0.26, h: d + 0.26, fill: { type: "none" }, line: { color: gold, width: 2.5 } });
  if (fs.existsSync(PHOTO)) {
    s.addImage({ path: PHOTO, x: px, y: py, w: d, h: d, rounding: true });
  } else {
    s.addShape(pptx.ShapeType.ellipse, { x: px, y: py, w: d, h: d, fill: { color: "0E1A30" }, line: { color: C.border, width: 1 } });
    s.addText("Save photo to\nassets/founder.png", { x: px, y: py, w: d, h: d, fontFace: FONT, fontSize: 14, color: C.dim, align: "center", valign: "middle" });
  }
  s.addText("Thank you", { x: px, y: py + d + 0.15, w: d, h: 0.45, fontFace: FONT, fontSize: 15, italic: true, color: C.dim, align: "center" });
}

const out = path.join(ROOT, process.env.DECK_OUT || "Orbittest_Client-Deck.pptx");
pptx.writeFile({ fileName: out }).then((f) => console.log("WROTE:", f)).catch((e) => { console.error(e); process.exit(1); });
