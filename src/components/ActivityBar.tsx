import React from "react";
import {
  Activity,
  FolderClosed,
  Ghost,
  History,
  Import,
  Layers,
  Radar,
  Settings,
  ShieldCheck,
  Video
} from "lucide-react";

export type ActivityItemId =
  | "collections"
  | "environments"
  | "history"
  | "recorder"
  | "ghost"
  | "drift"
  | "secrets"
  | "insights"
  | "import"
  | "settings";

const items: Array<{ id: ActivityItemId; label: string; icon: React.ReactNode }> = [
  { id: "collections", label: "Collections", icon: <FolderClosed size={18} /> },
  { id: "environments", label: "Environments", icon: <Layers size={18} /> },
  { id: "history", label: "History", icon: <History size={18} /> },
  { id: "recorder", label: "Flight Recorder", icon: <Video size={18} /> },
  { id: "ghost", label: "Ghost Server", icon: <Ghost size={18} /> },
  { id: "drift", label: "Drift Radar", icon: <Radar size={18} /> },
  { id: "secrets", label: "Secret Guard", icon: <ShieldCheck size={18} /> },
  { id: "insights", label: "Insights", icon: <Activity size={18} /> },
  { id: "import", label: "Import / Export", icon: <Import size={18} /> },
  { id: "settings", label: "Settings", icon: <Settings size={18} /> }
];

type Props = {
  active: ActivityItemId;
  ghostRunning: boolean;
  onSelect: (id: ActivityItemId) => void;
};

export function ActivityBar({ active, ghostRunning, onSelect }: Props) {
  return (
    <nav className="activity-bar">
      {items.map((item) => (
        <button
          key={item.id}
          className={`activity-item ${item.id === active ? "active" : ""}`}
          onClick={() => onSelect(item.id)}
          title={item.label}
        >
          <span className="activity-icon">
            {item.icon}
            {item.id === "ghost" && ghostRunning && <span className="activity-dot" />}
          </span>
          <span className="activity-label">{item.label}</span>
        </button>
      ))}
    </nav>
  );
}
