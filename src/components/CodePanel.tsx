import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Copy, FileJson, Layers, Terminal, Upload } from "lucide-react";
import type { ApiRequest, Environment } from "../vite-env";
import { toAxios, toCurl, toFetch, toPython } from "../lib/codegen";

const targets = [
  { id: "curl", label: "cURL", generate: toCurl },
  { id: "fetch", label: "JavaScript (fetch)", generate: toFetch },
  { id: "axios", label: "Axios", generate: toAxios },
  { id: "python", label: "Python (requests)", generate: toPython }
] as const;

type TargetId = (typeof targets)[number]["id"];

type Props = {
  draft: ApiRequest;
  environment: Environment | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onImportCurl: () => void;
  onImportCollection: () => void;
  onExportWorkspace: () => void;
  onOpenEnvironments: () => void;
  onNotify: (message: string, kind?: "info" | "error" | "success") => void;
};

export function CodePanel(props: Props) {
  const [target, setTarget] = useState<TargetId>("curl");

  const code = useMemo(() => {
    if (!props.draft.url.trim()) return "// Enter a URL to generate code";
    try {
      return targets.find((item) => item.id === target)!.generate(props.draft, props.environment);
    } catch (error) {
      return `// Could not generate code: ${error instanceof Error ? error.message : error}`;
    }
  }, [props.draft, props.environment, target]);

  async function copyCode() {
    await navigator.clipboard.writeText(code);
    props.onNotify("Code snippet copied", "success");
  }

  return (
    <div className={`code-row ${props.collapsed ? "collapsed" : ""}`}>
      <div className="code-panel">
        <div className="code-tabs">
          <span className="code-tabs-label">Code</span>
          {targets.map((item) => (
            <button
              key={item.id}
              className={`code-tab ${target === item.id ? "active" : ""}`}
              onClick={() => setTarget(item.id)}
            >
              {item.label}
            </button>
          ))}
          <button className="icon-btn" title="Copy snippet" onClick={copyCode}>
            <Copy size={13} />
          </button>
          <button
            className="icon-btn"
            title={props.collapsed ? "Expand code panel" : "Collapse code panel"}
            onClick={props.onToggleCollapsed}
          >
            {props.collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
        {!props.collapsed && <pre className="code-output">{code}</pre>}
      </div>

      {!props.collapsed && (
        <div className="tools-panel">
          <div className="tools-title">Tools</div>
          <div className="tools-grid">
            <button className="tool-btn" onClick={props.onImportCurl}>
              <Terminal size={17} />
              Import cURL
            </button>
            <button className="tool-btn" onClick={props.onImportCollection}>
              <FileJson size={17} />
              Import Postman
            </button>
            <button className="tool-btn" onClick={props.onExportWorkspace}>
              <Upload size={17} />
              Export Workspace
            </button>
            <button className="tool-btn" onClick={props.onOpenEnvironments}>
              <Layers size={17} />
              Environment Variables
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
