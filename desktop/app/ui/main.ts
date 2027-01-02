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
import { flyBetween } from "../../../src/fly";
import { setUpRace } from "./lanes";
import { type Panel, panel, panels, pick } from "./race";
import {
  type Row,
  type Settings,
  type View,
  schedules,
  viewSchema,
  whenFasterChoices,
} from "./view";

interface TauriWindow {
  minimize: () => Promise<void>;
  close: () => Promise<void>;
}

interface Tauri {
  window: { getCurrentWindow: () => TauriWindow };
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
  home: element("home", HTMLElement),
  settings: element("settings", HTMLElement),
  picture: element("picture", HTMLButtonElement),
  pictureLabel: element("picture-label", HTMLSpanElement),
  openSettings: element("open-settings", HTMLButtonElement),
  back: element("back", HTMLButtonElement),
  minimize: element("minimize", HTMLButtonElement),
  close: element("close", HTMLButtonElement),
  lanes: element("lanes", HTMLDivElement),
  map: element("map", HTMLDivElement),
  regionLabel: element("region-label", HTMLParagraphElement),
  region: element("region", HTMLHeadingElement),
  steam: element("steam", HTMLParagraphElement),
  offer: element("offer", HTMLElement),
  offerTitle: element("offer-title", HTMLHeadingElement),
  offerDetail: element("offer-detail", HTMLParagraphElement),
  offerNote: element("offer-note", HTMLParagraphElement),
  switch: element("switch", HTMLButtonElement),
  notNow: element("not-now", HTMLButtonElement),
  checking: element("checking", HTMLElement),
  stage: element("stage", HTMLHeadingElement),
  count: element("count", HTMLParagraphElement),
  progress: element("progress", HTMLDivElement),
  bar: element("bar", HTMLDivElement),
  standing: element("standing", HTMLElement),
  standingTitle: element("standing-title", HTMLHeadingElement),
  standingText: element("standing-text", HTMLParagraphElement),
  switchAnyway: element("switch-anyway", HTMLButtonElement),
  check: element("check", HTMLButtonElement),
  resultsTitle: element("results-title", HTMLHeadingElement),
  board: element("board", HTMLOListElement),
  next: element("next", HTMLParagraphElement),
  notice: element("notice", HTMLParagraphElement),
  settingsNotice: element("settings-notice", HTMLParagraphElement),
  schedule: element("schedule", HTMLSelectElement),
  dataNote: element("data-note", HTMLParagraphElement),
  whenFaster: element("when-faster", HTMLSelectElement),
  heavier: element("heavier", HTMLInputElement),
  startup: element("startup", HTMLInputElement),
  autoUpdateRow: element("auto-update-row", HTMLLabelElement),
  autoUpdate: element("auto-update", HTMLInputElement),
  updateNote: element("update-note", HTMLParagraphElement),
  installUpdate: element("install-update", HTMLButtonElement),
  original: element("original", HTMLDivElement),
  originalNote: element("original-note", HTMLParagraphElement),
  restore: element("restore", HTMLButtonElement),
};

const race = setUpRace(element("race", HTMLDivElement), ui.lanes, ui.map);

const tauri = window.__TAURI__;
let latest: View | undefined;

function notice(text: string): void {
  ui.notice.textContent = text;
  ui.settingsNotice.textContent = text;
}

function call(command: string, args?: Record<string, unknown>): Promise<unknown> {
  if (!tauri) return Promise.resolve(undefined);
  return tauri.core.invoke(command, args).catch(() => {
    notice("Download Region did not respond. Close this window and open it again from the tray.");
  });
}

function show(payload: unknown): void {
  const parsed = viewSchema.safeParse(payload);
  if (!parsed.success) {
    notice("This window is out of date. Quit Download Region and start it again.");
    return;
  }
  latest = parsed.data;
  render(parsed.data, new Date());
}

function render(view: View, now: Date): void {
  const missing = view.steam === "missing";
  ui.regionLabel.textContent = missing ? "Download Region can't find" : "Steam downloads from";
  renderRegion(missing ? "Steam" : (view.current?.name ?? "Not known yet"));
  ui.steam.textContent = steamStatus(view);
  renderRace(view);
  showPanel(panel(view));
  renderOffer(view);
  renderChecking(view);
  renderStanding(view);
  renderResults(view, now);
  notice(view.notice ?? "");
  renderSettings(view);
  renderUpdates(view);
}

function showPanel(shown: Panel): void {
  const focused = panels.find((name) => ui[name].contains(document.activeElement));
  for (const name of panels) ui[name].inert = name !== shown;
  if (focused && focused !== shown) ui[shown].focus();
}

// A new element restarts the animation that lifts the name into place.
function renderRegion(name: string): void {
  if (ui.region.textContent === name) return;
  const text = document.createElement("span");
  text.textContent = name;
  ui.region.style.setProperty("--chars", name.length.toString());
  ui.region.replaceChildren(text);
}

function renderRace(view: View): void {
  const { activity } = view;
  const checking = activity.kind === "checking";
  const rows = checking ? activity.rows : (view.last?.rows ?? []);
  race.draw({
    rows,
    current: view.current?.cell,
    pick: pick(view),
    testing: checking ? (activity.testing ?? undefined) : undefined,
    finished: !checking,
  });
}

function renderUpdates(view: View): void {
  const { source, available } = view.updates;
  ui.autoUpdateRow.hidden = source !== "direct";
  ui.autoUpdate.checked = view.settings.autoUpdate;
  ui.updateNote.textContent = updateNote(view);
  ui.installUpdate.hidden = source !== "direct" || available === null;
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

function renderOffer(view: View): void {
  const { offer, activity } = view;
  if (!offer) return;
  const switching = activity.kind === "switching";
  const closed = view.steam === "closed";
  const reading = (cell: number) => view.last?.rows.find((row) => row.cell === cell);
  const to = reading(offer.to.cell);
  const from = reading(offer.from.cell);
  ui.offerTitle.textContent = offerTitle(offer, switching);
  ui.offerDetail.textContent =
    to && from ? `${speed(to)} compared with ${speed(from)} on ${offer.from.name}.` : "";
  ui.switch.disabled = switching;
  ui.notNow.hidden = switching;
  ui.switch.textContent = switching && !closed ? "Restarting Steam" : `Switch to ${offer.to.name}`;
  ui.offerNote.textContent = closed
    ? "Steam is closed, so it uses the new region the next time it starts."
    : switching && activity.slow
      ? "Waiting for Steam to close. If Steam shows a question, answer it there. Steam reopens after it closes."
      : "Steam restarts to use the new region. A download in progress pauses and picks up again after.";
}

function renderChecking({ activity }: View): void {
  const checking = activity.kind === "checking";
  const share = checking ? checkShare(activity) : 0;
  ui.bar.style.transform = `scaleX(${share.toFixed(3)})`;
  ui.progress.setAttribute("aria-valuenow", Math.round(share * 100).toString());
  if (!checking) return;
  ui.stage.textContent =
    activity.round === "short" ? "Trying every region" : "Testing the fastest few longer";
  ui.count.textContent = checkNote(activity);
}

function renderStanding(view: View): void {
  const { offer, last, activity } = view;
  ui.check.disabled = activity.kind !== "idle";
  ui.switchAnyway.hidden = !offer?.small;
  ui.switchAnyway.disabled = activity.kind !== "idle";
  ui.switchAnyway.textContent = offer ? `Switch to ${offer.to.name} anyway` : "";
  if (!last) {
    ui.standingTitle.textContent = "No check yet";
    ui.standingText.textContent = "A check usually takes 1 to 2 minutes.";
    return;
  }
  if (offer?.deferred) {
    ui.standingTitle.textContent = `${offer.to.name} is next`;
    ui.standingText.textContent = `Download Region switches Steam to ${offer.to.name} the next time you close Steam.`;
    return;
  }
  const reading = (cell: number) => last.rows.find((row) => row.cell === cell);
  const to = offer && reading(offer.to.cell);
  const from = offer && reading(offer.from.cell);
  const best = last.rows.find((row) => row.cell === pick(view));
  if (!best) {
    ui.standingTitle.textContent = "No download finished";
    ui.standingText.textContent = "Check your internet connection, then check again.";
    return;
  }
  ui.standingTitle.textContent = offer ? offerTitle(offer, false) : `${best.name} tested best`;
  ui.standingText.textContent = to && from ? stayReason(to, from) : resultsNote(last);
}

function renderResults(view: View, now: Date): void {
  const { activity, last } = view;
  const checking = activity.kind === "checking";
  const rows = (checking ? activity.rows : (last?.rows ?? [])).filter((row) => row.full);
  ui.next.textContent = checking ? "" : nextCheck(view, now);
  if (checking) ui.resultsTitle.textContent = "Checking now";
  else
    ui.resultsTitle.textContent = last ? `Last check ${when(last.at, now)}` : "What a check does";
  if (rows.length > 0) {
    ui.board.replaceChildren(...rows.map((row) => boardRow(row, view.current?.cell, pick(view))));
  } else {
    ui.board.replaceChildren(
      ...(checking ? ["The longer tests show up here."] : checkSteps).map(step),
    );
  }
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
  "Tests the 3 fastest and your current region longer.",
  "Ranks them by download speed.",
];

function step(text: string): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "step";
  item.textContent = text;
  return item;
}

function resultsNote({ duringDownload, rows }: NonNullable<View["last"]>): string {
  return duringDownload
    ? "Steam was downloading during this check, so these speeds may be lower than your connection's full speed."
    : rankingNote(rows.filter((row) => row.full));
}

function boardRow(row: Row, current: number | undefined, best: number | undefined): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "row";
  item.classList.toggle("pick", row.cell === best);
  const cell = (className: string, text: string) => {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    return node;
  };
  const name = cell("name", row.name);
  if (row.cell === current) name.append(cell("here", "current"));
  item.append(name, cell("speed", speed(row)), cell("ping", ping(row)));
  return item;
}

const MAP_KEY = "picture";

function showPicture(map: boolean): void {
  document.documentElement.toggleAttribute("data-map", map);
  ui.pictureLabel.textContent = map ? "Lanes" : "Map";
}

function showSettings(open: boolean): void {
  ui.home.hidden = open;
  ui.settings.hidden = !open;
  ui.picture.hidden = open;
  ui.openSettings.hidden = open;
  ui.back.hidden = !open;
  (open ? ui.back : ui.openSettings).focus();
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
ui.switchAnyway.addEventListener("click", () => void call("switch_now"));
ui.restore.addEventListener("click", () => {
  showSettings(false);
  void call("restore_original");
});
ui.picture.addEventListener("click", () => {
  const map = !document.documentElement.hasAttribute("data-map");
  localStorage.setItem(MAP_KEY, map ? "map" : "lanes");
  flyBetween(ui.lanes, ui.map, () => {
    showPicture(map);
  });
});
ui.openSettings.addEventListener("click", () => {
  showSettings(true);
});
ui.back.addEventListener("click", () => {
  showSettings(false);
});
ui.minimize.addEventListener("click", () => void tauri?.window.getCurrentWindow().minimize());
ui.close.addEventListener("click", () => void tauri?.window.getCurrentWindow().close());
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

showPicture(localStorage.getItem(MAP_KEY) === "map");
race.drop();

if (tauri) {
  void tauri.event.listen("state", (event) => {
    show(event.payload);
  });
  void call("snapshot").then((payload) => {
    if (payload !== undefined) show(payload);
  });
} else {
  notice("Open this window from the Download Region app.");
}
