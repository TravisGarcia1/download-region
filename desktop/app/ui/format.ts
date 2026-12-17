import type { Row, View } from "./view";

export function speed(row: Row): string {
  if (row.mbps === null) return "no reading";
  return `${Math.round(row.mbps).toLocaleString("en-US")}${row.capped ? "+" : ""} Mbps`;
}

export function ping(row: Row): string {
  return row.pingMs === null ? "" : `${row.pingMs.toString()} ms`;
}

export function steamStatus(view: View): string {
  switch (view.steam) {
    case "missing":
      return "Install Steam, or start it once so Windows records where it is.";
    case "closed":
      return "Steam is closed. A new region takes effect when it starts.";
    case "idle":
      return "Steam is open and not downloading.";
    case "downloading":
      return "Steam is downloading.";
    case "playing":
      return "A game is running. Download Region waits until it closes.";
    case "unknown":
      return "Steam is open. Its log could not be read, so Download Region will not restart it.";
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
