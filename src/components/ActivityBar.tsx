import React, { useState } from "react";
import {
  Activity,
  FolderClosed,
  Gauge,
  Ghost,
  GitBranch,
  History,
  Layers,
  Orbit,
  Radar,
  RadioTower,
  Settings,
  ShieldCheck,
  SquareTerminal,
  Video,
  Zap
} from "lucide-react";

export type ActivityItemId =
  | "collections"
  | "environments"
  | "history"
  | "recorder"
  | "ghost"
  | "drift"
  | "beacon"
  | "pulsar"
  | "surge"
  | "performance"
  | "terminal"
  | "secrets"
  | "insights"
  | "source-control"
  | "settings";

const items: Array<{ id: ActivityItemId; label: string; icon: React.ReactNode }> = [
  { id: "collections", label: "Collections", icon: <FolderClosed size={18} /> },
  { id: "environments", label: "Environments", icon: <Layers size={18} /> },
  { id: "history", label: "History", icon: <History size={18} /> },
  { id: "recorder", label: "Flight Recorder", icon: <Video size={18} /> },
  { id: "ghost", label: "Ghost Server", icon: <Ghost size={18} /> },
  { id: "drift", label: "Drift Radar", icon: <Radar size={18} /> },
  { id: "beacon", label: "Beacon", icon: <RadioTower size={18} /> },
  { id: "pulsar", label: "Pulsar", icon: <Orbit size={18} /> },
  { id: "surge", label: "Surge", icon: <Zap size={18} /> },
  { id: "performance", label: "Performance", icon: <Gauge size={18} /> },
  { id: "terminal", label: "Terminal", icon: <SquareTerminal size={18} /> },
  { id: "secrets", label: "Secret Guard", icon: <ShieldCheck size={18} /> },
  { id: "insights", label: "Insights", icon: <Activity size={18} /> },
  { id: "source-control", label: "Source Control", icon: <GitBranch size={18} /> },
  { id: "settings", label: "Settings", icon: <Settings size={18} /> }
];

type Props = {
  active: ActivityItemId;
  ghostRunning: boolean;
  beaconRunning: boolean;
  surgeRunning: boolean;
  onSelect: (id: ActivityItemId) => void;
};

export function ActivityBar({ active, ghostRunning, beaconRunning, surgeRunning, onSelect }: Props) {
  // Icon-only rail with a custom hover tooltip. It is fixed-positioned (anchored to the
  // hovered button's edge) so it escapes the rail's own scroll clipping.
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);

  return (
    <>
      <nav className="activity-bar">
        {items.map((item) => (
          <button
            key={item.id}
            className={`activity-item ${item.id === active ? "active" : ""}`}
            onClick={() => onSelect(item.id)}
            onMouseEnter={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setTip({ label: item.label, top: rect.top + rect.height / 2, left: rect.right + 8 });
            }}
            onMouseLeave={() => setTip(null)}
            aria-label={item.label}
          >
            <span className="activity-icon">
              {item.icon}
              {item.id === "ghost" && ghostRunning && <span className="activity-dot" />}
              {item.id === "beacon" && beaconRunning && <span className="activity-dot" />}
              {item.id === "surge" && surgeRunning && <span className="activity-dot" />}
            </span>
          </button>
        ))}
      </nav>
      {tip && (
        <div className="activity-tip" style={{ top: tip.top, left: tip.left }} role="tooltip">
          {tip.label}
        </div>
      )}
    </>
  );
}
