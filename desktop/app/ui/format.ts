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
  if (!first || !fastest || first.cell === fastest.cell) return "No other region tested faster.";
  return `${first.name} goes first. It's about as fast as ${fastest.name} and responds sooner.`;
}

export function offerTitle(offer: NonNullable<View["offer"]>, switching: boolean): string {
  if (!offer.small) return `${offer.to.name} tested faster`;
  return switching ? `Switching to ${offer.to.name}` : `We recommend staying on ${offer.from.name}`;
}

const CLEARLY_SOONER_MS = 5;

export function stayReason(to: Row, from: Row): string {
  const gain = Math.round(((to.mbps ?? 0) / (from.mbps ?? Infinity) - 1) * 100);
  if (gain < 1) return `${to.name} is about as fast, so a switch wouldn't get you more speed.`;
  const faster = `${to.name} tested ${gain.toString()}% faster, but you may not notice a difference that small`;
  const sooner = (to.pingMs ?? 0) - (from.pingMs ?? 0);
  return sooner > CLEARLY_SOONER_MS
    ? `${faster}. ${from.name} responds ${sooner.toString()} ms sooner, which can matter more.`
    : `${faster}, and it can change from one check to the next.`;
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
