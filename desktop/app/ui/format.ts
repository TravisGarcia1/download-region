import type { Row, View } from "./view";

export function speed(row: Row): string {
  if (row.mbps === null) return "no reading";
  return `${Math.round(row.mbps).toLocaleString("en-US")}${row.capped ? "+" : ""} Mbps`;
}

export function ping(row: Row): string {
  return row.pingMs === null ? "" : `${row.pingMs.toString()} ms`;
}

export function rankingNote(rows: readonly Row[]): string {
  const [first] = rows;
  const fastest = [...rows].sort((a, b) => (b.mbps ?? 0) - (a.mbps ?? 0))[0];
  if (!first || !fastest || first.cell === fastest.cell) return "Fastest first.";
  return `${first.name} goes first. It's about as fast as ${fastest.name} and responds sooner.`;
}

export function steamStatus(view: View): string {
  switch (view.steam) {
    case "missing":
      return "Install Steam, or open it once so Download Region can find it.";
    case "closed":
      return "Steam is closed. A region change applies when it next starts.";
    case "idle":
      return "Steam is open.";
    case "downloading":
      return "Steam is downloading.";
    case "playing":
      return "A game is running. Download Region waits until you close it.";
    case "unknown":
      return "Steam is open, but its download log can't be read, so Download Region won't restart it.";
  }
}

export function when(seconds: number, now: Date): string {
  const date = new Date(seconds * 1000);
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days === -1) return `yesterday at ${time}`;
  return `${date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })} at ${time}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function nextCheck(view: View, now: Date): string {
  if (view.settings.schedule === "manual") return "Automatic checks are off.";
  if (view.nextCheck === null) return "";
  if (view.nextCheck * 1000 <= now.getTime()) return "Next check starts in a moment.";
  return `Next check ${when(view.nextCheck, now)}.`;
}

export function updateNote(view: View): string {
  const { version, source, available } = view.updates;
  const current = `Version ${version}.`;
  if (source === "store") return `${current} Updates come from the Microsoft Store.`;
  if (source === "none") return current;
  if (view.activity.kind === "updating" && available !== null) {
    return `Installing version ${available}. Download Region restarts in a moment.`;
  }
  const automatic = view.settings.autoUpdate;
  if (available !== null) {
    return automatic
      ? `${current} Version ${available} installs once this window is closed.`
      : `${current} Version ${available} is ready to install.`;
  }
  return automatic
    ? `${current} New versions install while this window is closed.`
    : `${current} Download Region checks once a day and shows new versions here.`;
}
