import { nextCheck, ping, speed, steamStatus, when } from "./format";
import { type Row, type Schedule, type View, schedules, viewSchema } from "./view";

interface Tauri {
  core: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  event: {
    listen: (event: string, handler: (event: { payload: unknown }) => void) => Promise<unknown>;
  };
}

declare global {
  interface Window {
    __TAURI__?: Tauri;
  }
}

function element<T extends HTMLElement>(id: string, kind: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error(`#${id} is missing`);
  return found;
}

const ui = {
  regionLabel: element("region-label", HTMLParagraphElement),
  region: element("region", HTMLHeadingElement),
  steam: element("steam", HTMLParagraphElement),
  offer: element("offer", HTMLElement),
  offerTitle: element("offer-title", HTMLHeadingElement),
  offerDetail: element("offer-detail", HTMLParagraphElement),
  offerNote: element("offer-note", HTMLParagraphElement),
  switch: element("switch", HTMLButtonElement),
  notNow: element("not-now", HTMLButtonElement),
  resultsTitle: element("results-title", HTMLHeadingElement),
  progress: element("progress", HTMLDivElement),
  bar: element("bar", HTMLDivElement),
  resultsNote: element("results-note", HTMLParagraphElement),
  board: element("board", HTMLOListElement),
  check: element("check", HTMLButtonElement),
  next: element("next", HTMLParagraphElement),
  notice: element("notice", HTMLParagraphElement),
  schedule: element("schedule", HTMLSelectElement),
  startup: element("startup", HTMLInputElement),
};

const tauri = window.__TAURI__;
let latest: View | undefined;

function call(command: string, args?: Record<string, unknown>): Promise<unknown> {
  if (!tauri) return Promise.resolve(undefined);
  return tauri.core.invoke(command, args).catch(() => {
    ui.notice.textContent =
      "Download Region did not respond. Close this window and open it again from the tray.";
  });
}

function show(payload: unknown): void {
  const parsed = viewSchema.safeParse(payload);
  if (!parsed.success) {
    ui.notice.textContent = "This window is out of date. Quit Download Region and start it again.";
    return;
  }
  latest = parsed.data;
  render(parsed.data, new Date());
}

function render(view: View, now: Date): void {
  const missing = view.steam === "missing";
  ui.regionLabel.textContent = missing ? "Download Region could not find" : "Steam downloads from";
  ui.region.textContent = missing ? "Steam" : (view.current?.name ?? "No region set yet");
  ui.steam.textContent = steamStatus(view);
  renderOffer(view, now);
  renderResults(view, now);
  ui.notice.textContent = view.notice ?? "";
  ui.schedule.value = view.settings.schedule;
  ui.startup.checked = view.settings.startWithWindows;
}

function renderOffer(view: View, now: Date): void {
  const offer = view.offer?.fresh ? view.offer : null;
  const switching = view.activity.kind === "switching";
  const open =
    offer !== null && (!offer.deferred || switching) && view.activity.kind !== "checking";
  ui.offer.hidden = !open;
  ui.check.classList.toggle("primary", !open);
  ui.check.classList.toggle("secondary", open);
  if (!offer || !open) return;
  const reading = (cell: number) => view.last?.rows.find((row) => row.cell === cell);
  const to = reading(offer.to.cell);
  const from = reading(offer.from.cell);
  ui.offerTitle.textContent = `${offer.to.name} measured clearly faster`;
  ui.offerDetail.textContent =
    to && from
      ? `${speed(to)} against ${speed(from)} from ${offer.from.name}, measured ${when(offer.at, now)}.`
      : `Measured ${when(offer.at, now)}.`;
  ui.switch.disabled = switching;
  ui.notNow.hidden = switching;
  ui.switch.textContent = switching ? "Restarting Steam" : `Restart Steam on ${offer.to.name}`;
  ui.offerNote.textContent =
    view.activity.kind === "switching" && view.activity.slow
      ? "Steam is still closing. If Steam asks you something, answer it there. Steam reopens once it has closed."
      : "Steam closes and reopens, so a download in progress stops while it restarts.";
}

function renderResults(view: View, now: Date): void {
  const activity = view.activity;
  const checking = activity.kind === "checking";
  ui.check.disabled = activity.kind !== "idle";
  ui.check.textContent = checking ? "Checking" : "Check now";
  ui.progress.toggleAttribute("data-idle", !checking);
  if (checking) {
    const share = activity.total === 0 ? 0.1 : 0.1 + (0.9 * activity.done) / activity.total;
    ui.bar.style.width = `${Math.round(share * 100).toString()}%`;
    ui.progress.setAttribute("aria-valuenow", Math.round(share * 100).toString());
    ui.resultsTitle.textContent = "Checking regions";
    ui.resultsNote.textContent =
      activity.total === 0
        ? "Finding Steam's servers and pinging every region."
        : `Downloaded from ${activity.done.toString()} of ${activity.total.toString()} regions.`;
    board(activity.rows, view.current?.cell, false);
    ui.next.textContent = "";
    return;
  }
  ui.bar.style.width = "0%";
  ui.progress.removeAttribute("aria-valuenow");
  ui.next.textContent = nextCheck(view, now);
  if (!view.last) {
    ui.resultsTitle.textContent = "No check yet";
    ui.resultsNote.textContent = "";
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent =
      "Download Region measures the regions closest to you and the one Steam uses. It runs a few minutes after it starts, then on the schedule below. Check now runs it right away.";
    ui.board.replaceChildren(empty);
    ui.board.removeAttribute("data-ranked");
    return;
  }
  ui.resultsTitle.textContent = `Last check ${when(view.last.at, now)}`;
  ui.resultsNote.textContent = deferredNote(view) ?? resultsNote(view.last.duringDownload);
  board(view.last.rows, view.last.current ?? undefined, true);
}

function deferredNote(view: View): string | undefined {
  const offer = view.offer;
  if (!offer?.deferred || !offer.fresh) return undefined;
  return `Download Region switches Steam to ${offer.to.name} the next time Steam is closed.`;
}

function resultsNote(duringDownload: boolean): string {
  return duringDownload
    ? "Measured while Steam was downloading, so these speeds show spare capacity, not full speed."
    : "Fastest first. Speeds within 15% count as a tie, and the closer region goes first.";
}

function board(rows: Row[], current: number | undefined, ranked: boolean): void {
  ui.board.toggleAttribute("data-ranked", ranked);
  ui.board.replaceChildren(
    ...rows.map((row) => {
      const item = document.createElement("li");
      item.className = "row";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = row.name;
      if (row.cell === current) {
        const here = document.createElement("span");
        here.className = "here";
        here.textContent = "now";
        name.append(here);
      }
      const rate = document.createElement("span");
      rate.className = "speed";
      rate.textContent = speed(row);
      const latency = document.createElement("span");
      latency.className = "ping";
      latency.textContent = ping(row);
      item.append(name, rate, latency);
      return item;
    }),
  );
}

function isSchedule(value: string): value is Schedule {
  return (schedules as readonly string[]).includes(value);
}

ui.check.addEventListener("click", () => void call("check_now"));
ui.switch.addEventListener("click", () => void call("switch_now"));
ui.notNow.addEventListener("click", () => void call("not_now"));
ui.schedule.addEventListener("change", () => {
  if (isSchedule(ui.schedule.value)) void call("set_schedule", { schedule: ui.schedule.value });
});
ui.startup.addEventListener("change", () => {
  void call("set_start_with_windows", { enabled: ui.startup.checked });
});
window.addEventListener("focus", () => void call("refresh"));
setInterval(() => {
  if (latest) render(latest, new Date());
}, 60_000);

if (tauri) {
  void tauri.event.listen("state", (event) => {
    show(event.payload);
  });
  void call("snapshot").then((payload) => {
    if (payload !== undefined) show(payload);
  });
} else {
  ui.notice.textContent = "Open this window from the Download Region app.";
}
