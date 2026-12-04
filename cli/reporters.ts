import type { RunReport } from "./engine";

// Minimal ANSI coloring (skipped when not a TTY or NO_COLOR is set).
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number, text: string) => (useColor ? `[${code}m${text}[0m` : text);
const green = (t: string) => paint(32, t);
const red = (t: string) => paint(31, t);
const dim = (t: string) => paint(90, t);
const bold = (t: string) => paint(1, t);

export function humanReport(report: RunReport): string {
  const lines: string[] = [];
  lines.push("");
  lines.push(bold(`Orbittest run — ${report.collection || "all collections"}  (${report.environment})`));
  lines.push(dim(report.workspace));
  lines.push("");

  let lastIteration = 0;
  for (const r of report.requests) {
    if (report.iterations > 1 && r.iteration !== lastIteration) {
      lines.push(dim(`Iteration ${r.iteration}`));
      lastIteration = r.iteration;
    }
    const failed = r.error || r.assertions.some((a) => !a.passed);
    const mark = failed ? red("✗") : green("✓");
    const meta = r.error ? red(r.error) : dim(`${r.status} · ${r.durationMs}ms`);
    lines.push(`  ${mark} ${bold(r.method)} ${r.name}  ${meta}`);
    for (const a of r.assertions) {
      lines.push(
        a.passed ? green(`      ✓ ${a.name}`) : red(`      ✗ ${a.name}${a.error ? ` — ${a.error}` : ""}`)
      );
    }
  }

  const s = report.summary;
  lines.push("");
  lines.push(bold("Summary"));
  lines.push(`  requests:    ${s.requests}${s.failedRequests ? red(`  (${s.failedRequests} errored)`) : ""}`);
  lines.push(
    `  assertions:  ${green(`${s.passedAssertions} passed`)}${s.failedAssertions ? `, ${red(`${s.failedAssertions} failed`)}` : ""}`
  );
  lines.push(`  duration:    ${report.durationMs}ms`);
  lines.push("");
  return lines.join("\n");
}

export function jsonReport(report: RunReport): string {
  return JSON.stringify(report, null, 2);
}

const XML_ESCAPES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  '"': "&quot;",
  "'": "&apos;"
};
function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (c) => XML_ESCAPES[c]);
}

// JUnit XML: one <testcase> per assertion (plus a synthetic case for transport errors), so CI
// dashboards (GitHub/GitLab/Jenkins) show per-assertion pass/fail.
//
// `classname` is the request's stable path — `Collection/Folder/Request Name` — NOT its URL or
// method. CI dashboards group and track history by classname, so it must survive a request
// moving hosts or changing method; the path form is the identity users actually organize by.
export function junitReport(report: RunReport): string {
  const s = report.summary;
  const failures = s.failedAssertions;
  const errors = s.failedRequests;
  const cases: string[] = [];

  for (const r of report.requests) {
    const path = [r.collection, r.folder, r.name].filter(Boolean).join("/");
    const classname = escapeXml(`${path}${report.iterations > 1 ? ` #${r.iteration}` : ""}`);
    const time = (r.durationMs / 1000).toFixed(3);
    if (r.error) {
      cases.push(
        `    <testcase classname="${classname}" name="request" time="${time}">\n` +
          `      <error message="${escapeXml(r.error)}"/>\n    </testcase>`
      );
    }
    for (const a of r.assertions) {
      const name = escapeXml(a.name);
      if (a.passed) {
        cases.push(`    <testcase classname="${classname}" name="${name}" time="0"/>`);
      } else {
        cases.push(
          `    <testcase classname="${classname}" name="${name}" time="0">\n` +
            `      <failure message="${escapeXml(a.error || "assertion failed")}"/>\n    </testcase>`
        );
      }
    }
  }

  const total = s.assertions + errors;
  const duration = (report.durationMs / 1000).toFixed(3);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<testsuites tests="${total}" failures="${failures}" errors="${errors}" time="${duration}">\n` +
    `  <testsuite name="${escapeXml(report.collection || "Orbittest")}" tests="${total}" failures="${failures}" errors="${errors}" time="${duration}">\n` +
    `${cases.join("\n")}\n` +
    `  </testsuite>\n</testsuites>\n`
  );
}
