import { loadServers } from "./api";
import {
  lineChars,
  renderDownloaded,
  renderRest,
  speedText,
  splitName,
  type BoardRow,
} from "./board";
import { drawMap } from "./map";
import {
  FULL_TEST,
  QUICK_TEST,
  SHARED_TEST,
  SHORT_ROUNDS_BYTES,
  SHORT_TEST,
  SLOW_LINE_TEST,
  downloadSpeed,
  pingAll,
  type TestSize,
} from "./measure";
import {
  closeBehind,
  pickForFullTest,
  rankByPing,
  rankByShortSpeed,
  rankRegions,
  respondsSooner,
  type RegionResult,
} from "./rank";
import { REGIONS, SPEED_REGIONS, type Region } from "./regions";
import { regionsAtOnce } from "./speed";
import { setUpThemeSwitch } from "./theme";
import { setUpSimpleSwitch } from "./view";

type View = "idle" | "running" | "result" | "error";

class NoRegionsError extends Error {}

const PING_SHARE = 0.1;
const MAX_RETESTS = 10;

function el(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found;
}

function svg(id: string): SVGSVGElement {
  const found = document.getElementById(id);
  if (!(found instanceof SVGSVGElement)) throw new Error(`#${id} is not an svg`);
  return found;
}

const views: Record<View, HTMLElement> = {
  idle: el("idle"),
  running: el("running"),
  result: el("result"),
  error: el("error"),
};
const sideFor: Record<View, HTMLElement> = {
  idle: el("start"),
  running: el("progress"),
  result: el("actions"),
  error: el("error-actions"),
};
const map = svg("map");
const best = el("best");
const cappedNote = el("capped-note");
const copyText = el("copy-text");
const status = el("status");
const bar = el("bar");
const progress = el("progress");
const readout = el("readout");
const readoutLabel = el("readout-label");
const announce = el("announce");
const rankNote = el("rank-note");
const stayNote = el("stay-note");
const restTitle = el("rest-title");
const restNote = el("rest-note");
const list = el("list");
const rest = el("rest");

let rows = new Map<number, BoardRow>();

function show(view: View): void {
  for (const [name, node] of Object.entries(views)) {
    node.inert = name !== view;
    node.classList.toggle("reveal", name === "result" && view === "result");
  }
  for (const [name, node] of Object.entries(sideFor)) node.inert = name !== view;
  if (view !== "result") cappedNote.inert = true;
}

function setProgress(text: string, fraction: number): void {
  status.textContent = text;
  bar.style.transform = `scaleX(${String(fraction)})`;
  progress.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
}

function setReadout(value: string, label: string): void {
  readout.textContent = value;
  readoutLabel.textContent = label;
}

function drawLive(): void {
  const all = [...rows.values()];
  const downloading = all.filter((r) => r.state === "downloading" || r.mbps !== undefined);
  renderDownloaded(list, downloading, SPEED_REGIONS);
  renderRest(
    rest,
    all.filter((r) => !downloading.includes(r)),
    REGIONS.length,
  );
  drawMap(map, all);
}

function resetBoard(regions: readonly Region[], state: BoardRow["state"]): void {
  rows = new Map(
    regions.map((r) => [
      r.cell,
      { cell: r.cell, name: r.name, state, pingMs: undefined, mbps: undefined },
    ]),
  );
  stayNote.textContent = "";
  rankNote.textContent = "The 3 fastest get a full download test here.";
  restTitle.textContent = "Short download";
  restNote.textContent = "Every Steam region downloads a little real game data first.";
  drawLive();
}

function updateRow(cell: number, change: Partial<BoardRow>): void {
  const row = rows.get(cell);
  if (!row) return;
  Object.assign(row, change);
  drawLive();
}

function stayingPut(ranked: readonly RegionResult[]): string {
  const [first] = ranked;
  const close = closeBehind(ranked);
  if (!first || close.length === 0) return "";
  const names = close.map((r) => r.region.name).join(" or ");
  const why = close.every((r) => respondsSooner(r, first))
    ? `${close.length === 1 ? "It responds" : "They respond"} sooner, which can matter more than a speed difference this small.`
    : "You may not notice a speed difference this small.";
  return `Already on ${names}? We recommend staying. ${why}`;
}

function rankedBy(ranked: readonly RegionResult[], chunksOk: boolean): string {
  if (!chunksOk) {
    return "Steam's test files are unavailable right now, so regions are ranked by response time only.";
  }
  const [first, second] = ranked;
  if (first?.mbps === undefined) {
    return "No full download finished, so this ranking is less certain. Try again in a minute.";
  }
  return second?.mbps !== undefined && second.mbps > first.mbps
    ? `${first.region.name} goes first. It's about as fast as ${second.region.name} and responds sooner.`
    : "Real Steam game data, measured on your connection just now. Highest speed first.";
}

function drawRanking(ranked: readonly RegionResult[], chunksOk: boolean, shared: boolean): void {
  const all: BoardRow[] = ranked.map((r, i) => ({
    cell: r.region.cell,
    name: r.region.name,
    state: "done",
    pingMs: r.pingMs,
    mbps: r.mbps,
    capped: r.capped,
    shortMbps: r.shortMbps,
    rank: r.pingMs === undefined ? undefined : i + 1,
  }));
  renderDownloaded(
    list,
    all.filter((r) => r.mbps !== undefined),
    SPEED_REGIONS,
  );
  renderRest(
    rest,
    all.filter((r) => r.mbps === undefined),
    REGIONS.length,
  );
  drawMap(map, all);
  rankNote.textContent = rankedBy(ranked, chunksOk);
  stayNote.textContent = stayingPut(ranked);
  const sampled = ranked.some((r) => r.shortMbps !== undefined);
  restTitle.textContent = sampled ? "Short download" : "Response time only";
  const shortNote = shared
    ? "Fastest first. Regions that shared your connection read lower than they would alone."
    : "Fastest first. A short download can read lower than the full test.";
  restNote.textContent = sampled
    ? shortNote
    : "Quickest first. On the map, stronger dots answered quicker.";
}

// Shares of the bar follow each round's time limit, so the bar moves at an even pace.
function downloadProgress(done: number, total: number): number {
  return total === 0 ? 1 : PING_SHARE + (done / total) * (1 - PING_SHARE);
}

async function sampleTogether(group: readonly RegionResult[], size: TestSize): Promise<number> {
  const speeds = new Map<number, number>();
  const total = () => [...speeds.values()].reduce((sum, mbps) => sum + mbps, 0);
  await Promise.all(
    group.map(async (r) => {
      const { cell } = r.region;
      const showSpeed = (mbps: number) => {
        speeds.set(cell, mbps);
        readout.textContent = String(total());
      };
      updateRow(cell, { state: "sampling", shortMbps: undefined });
      const speed = await downloadSpeed(r.region, showSpeed, size);
      r.shortMbps = speed?.mbps;
      if (speed) showSpeed(speed.mbps);
      updateRow(cell, { state: "done", shortMbps: r.shortMbps });
    }),
  );
  return total();
}

async function measure(size: TestSize): Promise<RegionResult[]> {
  setProgress("Getting Steam's server list", 0);
  setReadout("0", `of ${String(REGIONS.length)} regions timed`);
  const { regions, chunksOk } = await loadServers();
  resetBoard(regions, "waiting");
  announce.textContent = `Checking response time from ${String(regions.length)} regions.`;
  const pinged = await pingAll(regions, (done, result) => {
    updateRow(result.region.cell, { state: "done", pingMs: result.pingMs });
    setProgress("Checking response time", (done / regions.length) * PING_SHARE);
    setReadout(String(done), `of ${String(regions.length)} regions timed`);
  });
  const sampled = chunksOk ? rankByPing(pinged).filter((r) => r.pingMs !== undefined) : [];
  const fullCount = Math.min(SPEED_REGIONS, sampled.length);
  const totalMs = (sampled.length + MAX_RETESTS) * SHORT_TEST.maxMs + fullCount * size.maxMs;
  let doneMs = 0;
  if (sampled.length > 0) {
    announce.textContent = `Downloading a little from ${String(sampled.length)} regions.`;
  }
  // Quickest to answer first, so regions that share the line are about equally far away and
  // compete on even terms.
  const alone: RegionResult[] = [];
  const shared: RegionResult[] = [];
  let lineMbps = 0;
  for (let next = 0; next < sampled.length;) {
    const group = sampled.slice(next, next + regionsAtOnce(lineMbps));
    const together = group.length > 1;
    const unit = together ? "Mbps combined" : "Mbps";
    setProgress("Downloading from every region", downloadProgress(doneMs, totalMs));
    setReadout("0", `${unit}, ${String(next)} of ${String(sampled.length)} regions done`);
    const aloneTest = next === 0 ? SHORT_TEST : SLOW_LINE_TEST;
    const mbps = await sampleTogether(group, together ? SHARED_TEST : aloneTest);
    lineMbps = Math.max(lineMbps, mbps);
    (together ? shared : alone).push(...group);
    next += group.length;
    doneMs += group.length * SHORT_TEST.maxMs;
  }
  // A shared speed depends on which regions it shared with, so only speeds measured alone decide
  // who gets the full test.
  const usedBytes = alone.length * SHORT_TEST.byteCap + shared.length * SHARED_TEST.byteCap;
  const room = Math.floor((SHORT_ROUNDS_BYTES - usedBytes) / SHORT_TEST.byteCap);
  const again = rankByShortSpeed(shared)
    .filter((r) => r.shortMbps !== undefined)
    .slice(0, Math.min(MAX_RETESTS, room));
  for (const [i, r] of again.entries()) {
    setProgress("Testing the fastest again", downloadProgress(doneMs, totalMs));
    setReadout("0", `Mbps from ${r.region.name}, ${String(i + 1)} of ${String(again.length)}`);
    await sampleTogether([r], SHORT_TEST);
    doneMs += SHORT_TEST.maxMs;
  }
  doneMs = (sampled.length + MAX_RETESTS) * SHORT_TEST.maxMs;
  const candidates = pickForFullTest([...alone, ...again], SPEED_REGIONS);
  for (const [i, r] of candidates.entries()) {
    const step = `${String(i + 1)} of ${String(candidates.length)}`;
    setProgress("Measuring download speed", downloadProgress(doneMs, totalMs));
    setReadout("0", `Mbps from ${r.region.name}, full test ${step}`);
    announce.textContent = `Measuring download speed from ${r.region.name}, region ${step}.`;
    updateRow(r.region.cell, { state: "downloading" });
    const speed = await downloadSpeed(
      r.region,
      (mbps) => {
        readout.textContent = String(mbps);
      },
      size,
    );
    r.mbps = speed?.mbps;
    r.capped = speed?.capped === true;
    updateRow(r.region.cell, { state: "done", mbps: r.mbps, capped: r.capped });
    doneMs += size.maxMs;
  }
  setProgress("Done", 1);
  const ranked = rankRegions(pinged);
  drawRanking(ranked, chunksOk, shared.length > 0);
  return ranked;
}

// A phone that turns its screen off mid-test slows or stops the downloads.
async function keepScreenOn(): Promise<WakeLockSentinel | undefined> {
  try {
    return await navigator.wakeLock.request("screen");
  } catch {
    return undefined;
  }
}

let lastSize = QUICK_TEST;

async function run(size: TestSize): Promise<void> {
  lastSize = size;
  show("running");
  status.focus();
  const screenLock = keepScreenOn();
  try {
    const ranked = await measure(size);
    const top = ranked[0];
    if (top?.pingMs === undefined) {
      throw new NoRegionsError();
    }
    splitName(best, top.region.name);
    el("speed-stat").hidden = top.mbps === undefined;
    el("best-speed").textContent = top.mbps === undefined ? "" : `${speedText(top)} Mbps`;
    el("best-ms").textContent = `${String(top.pingMs)} ms`;
    cappedNote.inert = !(top.capped === true && size === QUICK_TEST);
    copyText.textContent = "Copy region name";
    show("result");
    announce.textContent = `Done. Set your Steam download region to ${top.region.name}.`;
    best.focus();
  } catch (error) {
    resetBoard(REGIONS, "idle");
    el("error-text").textContent =
      error instanceof NoRegionsError
        ? "None of Steam's regions answered. Check your connection and try again."
        : "Couldn't reach Steam's server list. Try again in a minute.";
    show("error");
    el("error-text").focus();
  } finally {
    void screenLock.then((lock) => lock?.release());
  }
}

async function copyBest(): Promise<void> {
  try {
    await navigator.clipboard.writeText(best.textContent);
    copyText.textContent = "Region name copied";
  } catch {
    getSelection()?.selectAllChildren(best);
    copyText.textContent = "Couldn't copy. Name selected for you";
  }
}

el("run").addEventListener("click", () => void run(QUICK_TEST));
for (const id of ["again", "retry"]) {
  el(id).addEventListener("click", () => void run(lastSize));
}
for (const id of ["run-full", "again-full"]) {
  el(id).addEventListener("click", () => void run(FULL_TEST));
}
el("copy").addEventListener("click", () => void copyBest());

function openSection(hash: string): void {
  const target = document.getElementById(hash.slice(1));
  if (target instanceof HTMLDetailsElement) target.open = true;
}

for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
  link.addEventListener("click", () => {
    openSection(link.hash);
  });
}
openSection(location.hash);
setUpThemeSwitch(el("theme"));
setUpSimpleSwitch(el("simple"));
const stage = el("stage");
stage.style.setProperty("--min-chars", String(Math.min(...REGIONS.map((r) => lineChars(r.name)))));
stage.style.setProperty("--min-len", String(Math.min(...REGIONS.map((r) => r.name.length))));
resetBoard(REGIONS, "idle");
