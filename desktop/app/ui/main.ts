import {
  nextCheck,
  offerTitle,
  ping,
  rankingNote,
  speed,
  stayReason,
  steamStatus,
  updateNote,
  when,
} from "./format";
import {
  type Row,
  type Settings,
  type View,
  schedules,
  viewSchema,
  whenFasterChoices,
} from "./view";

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
  dataNote: element("data-note", HTMLParagraphElement),
  whenFaster: element("when-faster", HTMLSelectElement),
  heavier: element("heavier", HTMLInputElement),
  startup: element("startup", HTMLInputElement),
  autoUpdateRow: element("auto-update-row", HTMLLabelElement),
  autoUpdate: element("auto-update", HTMLInputElement),
  updateNote: element("update-note", HTMLParagraphElement),
  updateActions: element("update-actions", HTMLDivElement),
  installUpdate: element("install-update", HTMLButtonElement),
  original: element("original", HTMLDivElement),
  originalNote: element("original-note", HTMLParagraphElement),
  restore: element("restore", HTMLButtonElement),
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
  ui.regionLabel.textContent = missing ? "Download Region can't find" : "Steam downloads from";
  ui.region.textContent = missing ? "Steam" : (view.current?.name ?? "Not known yet");
  ui.steam.textContent = steamStatus(view);
  renderOffer(view, now);
  renderResults(view, now);
  ui.notice.textContent = view.notice ?? "";
  renderSettings(view);
  renderUpdates(view);
}

function renderUpdates(view: View): void {
  const { source, available } = view.updates;
  ui.autoUpdateRow.hidden = source !== "direct";
  ui.autoUpdate.checked = view.settings.autoUpdate;
  ui.updateNote.textContent = updateNote(view);
  ui.updateActions.hidden = source !== "direct" || available === null;
  ui.installUpdate.textContent = available === null ? "" : `Install version ${available} now`;
  ui.installUpdate.disabled = view.activity.kind !== "idle";
}

function renderSettings(view: View): void {
  const settings = view.settings;
  ui.schedule.value = settings.schedule;
  ui.whenFaster.value = settings.whenFaster;
  ui.heavier.checked = settings.heavierTest;
  ui.startup.checked = settings.startWithWindows;
  const megabytes = settings.heavierTest ? "840" : "440";
  ui.dataNote.textContent = `Each check downloads up to about ${megabytes}\u00a0MB. Automatic checks wait while Steam downloads, while a game runs and on metered connections.`;
  const original = view.original;
  ui.original.hidden = original === null;
  if (!original) return;
  const name = original.region?.name;
  const action = name ? `Restoring ${name}` : "Letting Steam pick again";
  const restart = view.steam === "closed" ? "" : ` ${action} restarts Steam.`;
  const before = name ? `Steam used ${name}` : "Steam picked the region itself";
  ui.originalNote.textContent = `${before} before Download Region first changed the region.${restart}`;
  ui.restore.textContent = name ? `Restore ${name}` : "Let Steam pick again";
  ui.restore.disabled = view.activity.kind !== "idle";
}

function renderOffer(view: View, now: Date): void {
  const offer = view.offer;
  const switching = view.activity.kind === "switching";
  const open =
    offer !== null && (!offer.deferred || switching) && view.activity.kind !== "checking";
  ui.offer.hidden = !open;
  const urgent = open && !offer.small;
  ui.check.classList.toggle("primary", !urgent);
  ui.check.classList.toggle("secondary", urgent);
  ui.switch.classList.toggle("primary", urgent);
  ui.switch.classList.toggle("secondary", !urgent);
  if (!offer || !open) return;
  const reading = (cell: number) => view.last?.rows.find((row) => row.cell === cell);
  const to = reading(offer.to.cell);
  const from = reading(offer.from.cell);
  const advice = offer.small && !switching;
  ui.offerTitle.textContent = offerTitle(offer, switching);
  ui.offerDetail.textContent =
    to && from
      ? advice
        ? stayReason(to, from)
        : `${speed(to)} compared with ${speed(from)} on ${offer.from.name}. Checked ${when(offer.at, now)}.`
      : `Checked ${when(offer.at, now)}.`;
  const closed = view.steam === "closed";
  ui.switch.disabled = switching;
  ui.notNow.hidden = switching || offer.small;
  const anyway = offer.small ? " anyway" : "";
  ui.switch.textContent =
    switching && !closed ? "Restarting Steam" : `Switch to ${offer.to.name}${anyway}`;
  ui.offerNote.textContent = closed
    ? "Steam is closed, so it uses the new region the next time it starts."
    : view.activity.kind === "switching" && view.activity.slow
      ? "Waiting for Steam to close. If Steam shows a question, answer it there. Steam reopens after it closes."
      : "Steam restarts to use the new region. A download in progress pauses and picks up again after.";
}

function renderResults(view: View, now: Date): void {
  const activity = view.activity;
  const checking = activity.kind === "checking";
  ui.check.disabled = activity.kind !== "idle";
  ui.check.textContent = checking ? "Checking" : "Check now";
  ui.progress.toggleAttribute("data-idle", !checking);
  if (checking) {
    const share = checkShare(activity);
    ui.bar.style.width = `${Math.round(share * 100).toString()}%`;
    ui.progress.setAttribute("aria-valuenow", Math.round(share * 100).toString());
    ui.resultsTitle.textContent = "Checking regions";
    ui.resultsNote.textContent = checkNote(activity);
    board(activity.rows, view.current?.cell, false);
    ui.next.textContent = "";
    return;
  }
  ui.bar.style.width = "0%";
  ui.progress.removeAttribute("aria-valuenow");
  ui.next.textContent = nextCheck(view, now);
  if (!view.last) {
    ui.resultsTitle.textContent = "No check yet";
    ui.resultsNote.textContent = "A check usually takes 1 to 2 minutes:";
    ui.board.replaceChildren(...checkSteps.map(step));
    ui.board.removeAttribute("data-ranked");
    return;
  }
  ui.resultsTitle.textContent = `Last check ${when(view.last.at, now)}`;
  ui.resultsNote.textContent = deferredNote(view) ?? resultsNote(view.last);
  board(view.last.rows, view.last.current ?? undefined, true);
}

type Checking = Extract<View["activity"], { kind: "checking" }>;

// The short downloads from every region take about twice as long as the few full tests.
function checkShare({ round, done, total }: Checking): number {
  if (total === 0) return round === "short" ? 0.1 : 0.7;
  return round === "short" ? 0.1 + (0.6 * done) / total : 0.7 + (0.3 * done) / total;
}

function checkNote({ round, done, total }: Checking): string {
  if (total === 0) return "Timing every region.";
  const count = `${done.toString()} of ${total.toString()} regions`;
  return round === "short" ? `Short download from ${count}.` : `Full test on ${count}.`;
}

const checkSteps = [
  "Downloads a little from every Steam region.",
  "Runs a longer test on the 3 fastest and on the region Steam uses now.",
  "Ranks them by download speed.",
];

function step(text: string): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "step";
  item.textContent = text;
  return item;
}

function deferredNote(view: View): string | undefined {
  const offer = view.offer;
  if (!offer?.deferred) return undefined;
  return `Download Region switches Steam to ${offer.to.name} the next time you close Steam.`;
}

function resultsNote({ duringDownload, rows }: NonNullable<View["last"]>): string {
  return duringDownload
    ? "Steam was downloading during this check, so these speeds may be lower than your connection's full speed."
    : rankingNote(rows.filter((row) => row.full));
}

function board(rows: Row[], current: number | undefined, ranked: boolean): void {
  ui.board.toggleAttribute("data-ranked", ranked);
  ui.board.replaceChildren(
    ...rows
      .filter((row) => row.full)
      .map((row) => {
        const item = document.createElement("li");
        item.className = "row";
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = row.name;
        if (row.cell === current) {
          const here = document.createElement("span");
          here.className = "here";
          here.textContent = "current";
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

function oneOf<T extends string>(choices: readonly T[], value: string): T | undefined {
  return choices.find((choice) => choice === value);
}

function change(update: Partial<Settings>): void {
  if (!latest) return;
  latest.settings = { ...latest.settings, ...update };
  void call("set_settings", { settings: latest.settings });
}

ui.check.addEventListener("click", () => void call("check_now"));
ui.switch.addEventListener("click", () => void call("switch_now"));
ui.notNow.addEventListener("click", () => void call("not_now"));
ui.restore.addEventListener("click", () => void call("restore_original"));
ui.schedule.addEventListener("change", () => {
  const schedule = oneOf(schedules, ui.schedule.value);
  if (schedule) change({ schedule });
});
ui.whenFaster.addEventListener("change", () => {
  const whenFaster = oneOf(whenFasterChoices, ui.whenFaster.value);
  if (whenFaster) change({ whenFaster });
});
ui.heavier.addEventListener("change", () => {
  change({ heavierTest: ui.heavier.checked });
});
ui.startup.addEventListener("change", () => {
  change({ startWithWindows: ui.startup.checked });
});
ui.autoUpdate.addEventListener("change", () => {
  change({ autoUpdate: ui.autoUpdate.checked });
});
ui.installUpdate.addEventListener("click", () => void call("install_update"));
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
