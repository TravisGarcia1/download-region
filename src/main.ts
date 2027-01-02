import { loadServers } from "./api";
import {
  drawBoard,
  lineChars,
  orderList,
  speedText,
  splitName,
  type BoardRow,
  type Measure,
} from "./board";
import { flyBetween } from "./fly";
import { gainText } from "./gain";
import { setUpMap } from "./map";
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
  pickForFullTest,
  rankByPing,
  rankByShortSpeed,
  rankRegions,
  sameSpeedAsTop,
  type RegionResult,
} from "./rank";
import { REGIONS, SPEED_REGIONS, regionsByArea, type Region } from "./regions";
import { regionsAtOnce } from "./speed";
import { setUpThemeSwitch } from "./theme";
import { setUpMapSwitch, setUpSimpleSwitch } from "./view";

type View = "idle" | "running" | "result" | "error";

class NoRegionsError extends Error {}

const PING_SHARE = 0.1;
const MAX_RETESTS = 10;
const DRAW_EVERY_MS = 100;
const FINISH_MS = 900;
const CAPPED_NOTE = "The test hit its 50 MB limit, so your speed is at least this.";

function el(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found;
}

function drawing(id: string): SVGElement {
  const found = document.getElementById(id);
  if (!(found instanceof SVGElement)) throw new Error(`#${id} is not a drawing`);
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
  running: el("busy"),
  result: el("actions"),
  error: el("error-actions"),
};
const best = el("best");
const copyText = el("copy-text");
const status = el("status");
const bar = el("bar");
const progress = el("progress");
const readout = el("readout");
const readoutLabel = el("readout-label");
const announce = el("announce");
const rankNote = el("rank-note");
const list = el("list");
const svg = drawing("map");
if (!(svg instanceof SVGSVGElement)) throw new Error("#map is not an svg");
const map = setUpMap(svg, drawing("dots"));

const byArea = regionsByArea();
const START_NOTE = rankNote.textContent;
let rows = new Map<number, BoardRow>();
let barsShow: Measure = "speed";
let finished = false;
let drawTimer: ReturnType<typeof setTimeout> | undefined;

function show(view: View): void {
  for (const [name, node] of Object.entries(views)) {
    node.inert = name !== view;
    node.classList.toggle("reveal", name === "result" && view === "result");
  }
  for (const [name, node] of Object.entries(sideFor)) node.inert = name !== view;
}

// The class goes again afterwards, because hiding and showing the lanes would replay the finish.
function playFinish(): void {
  const lanes = el("lanes");
  lanes.classList.add("finish");
  setTimeout(() => {
    lanes.classList.remove("finish");
  }, FINISH_MS);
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

function draw(): void {
  clearTimeout(drawTimer);
  drawTimer = undefined;
  drawBoard([...rows.values()], barsShow, finished);
  el("lanes-note").textContent =
    barsShow === "speed"
      ? "Longer is faster. Speeds in Mbps."
      : "Longer answered quicker. Response times in ms.";
}

function resetBoard(listed?: readonly Region[]): void {
  const startState = ({ cell }: Region): BoardRow["state"] => {
    if (!listed) return "idle";
    return listed.some((l) => l.cell === cell) ? "waiting" : "unlisted";
  };
  rows = new Map(byArea.map((r) => [r.cell, { cell: r.cell, name: r.name, state: startState(r) }]));
  finished = false;
  barsShow = "speed";
  rankNote.textContent = START_NOTE;
  orderList(
    list,
    byArea.map((r) => r.cell),
  );
  map.showWorld();
  draw();
}

// A fast line reports hundreds of chunks a second. Drawing each one would take time from the
// downloads being measured.
function updateRow(cell: number, change: Partial<BoardRow>): void {
  const row = rows.get(cell);
  if (!row) return;
  Object.assign(row, change);
  drawTimer ??= setTimeout(draw, DRAW_EVERY_MS);
}

function rankedBy(ranked: readonly RegionResult[], chunksOk: boolean, shared: boolean): string {
  if (!chunksOk) {
    return "Steam's test files are unavailable right now, so regions are ranked by response time only.";
  }
  const sameSpeed = sameSpeedAsTop(ranked).length;
  if (sameSpeed === 0) {
    return "No full download finished, so this ranking is less certain. Try again in a minute.";
  }
  const order =
    sameSpeed > 1
      ? `The top ${String(sameSpeed)} reach about the same speed, so the quickest to answer comes first.`
      : "Fastest first.";
  const others = shared
    ? "The rest got a short one, some at the same time, so they read lower."
    : "The rest got a short one, which can read lower.";
  return `${order} Regions in bold got a full test. ${others}`;
}

function drawRanking(ranked: readonly RegionResult[], chunksOk: boolean, shared: boolean): void {
  ranked.forEach((r, i) => {
    const row = rows.get(r.region.cell);
    if (!row) return;
    const { pingMs, mbps, shortMbps, capped } = r;
    Object.assign(row, { pingMs, mbps, shortMbps, capped, state: "done", pick: i === 0 });
  });
  finished = true;
  if (ranked.every((r) => r.mbps === undefined && r.shortMbps === undefined)) barsShow = "response";
  orderList(list, [...ranked.map((r) => r.region.cell), ...unlistedCells()]);
  rankNote.textContent = rankedBy(ranked, chunksOk, shared);
  if (ranked[0]) map.showAreaOf(ranked[0].region.cell);
  draw();
}

function unlistedCells(): number[] {
  return [...rows.values()].filter((r) => r.state === "unlisted").map((r) => r.cell);
}

// Shares of the bar follow each round's time limit, so the bar moves at an even pace.
function downloadProgress(done: number, total: number): number {
  return total === 0 ? 1 : PING_SHARE + (done / total) * (1 - PING_SHARE);
}

async function sampleTogether(
  group: readonly RegionResult[],
  size: TestSize,
  stopTest: AbortSignal,
): Promise<number> {
  const speeds = new Map<number, number>();
  const total = () => [...speeds.values()].reduce((sum, mbps) => sum + mbps, 0);
  await Promise.all(
    group.map(async (r) => {
      const { cell } = r.region;
      const firstTime = r.shortMbps === undefined;
      const showSpeed = (mbps: number) => {
        speeds.set(cell, mbps);
        readout.textContent = String(total());
        if (firstTime) updateRow(cell, { shortMbps: mbps });
      };
      updateRow(cell, { state: "sampling" });
      const speed = await downloadSpeed(r.region, size, stopTest, showSpeed);
      r.shortMbps = speed?.mbps;
      if (speed) showSpeed(speed.mbps);
      updateRow(cell, { state: "done", shortMbps: r.shortMbps });
    }),
  );
  return total();
}

async function measure(size: TestSize, stopTest: AbortSignal): Promise<RegionResult[]> {
  setProgress("Getting Steam's server list", 0);
  setReadout("0", `of ${String(REGIONS.length)} regions timed`);
  const { regions, chunksOk } = await loadServers(stopTest);
  resetBoard(regions);
  announce.textContent = `Checking response time from ${String(regions.length)} regions.`;
  const pinged = await pingAll(regions, stopTest, (done, result) => {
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
    const mbps = await sampleTogether(group, together ? SHARED_TEST : aloneTest, stopTest);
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
    await sampleTogether([r], SHORT_TEST, stopTest);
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
    const speed = await downloadSpeed(r.region, size, stopTest, (mbps) => {
      readout.textContent = String(mbps);
    });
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
let stopRunning = (): void => undefined;

async function run(size: TestSize): Promise<void> {
  lastSize = size;
  const test = new AbortController();
  stopRunning = () => {
    test.abort();
  };
  el("lanes").classList.remove("opening");
  show("running");
  status.focus({ preventScroll: true });
  const screenLock = keepScreenOn();
  try {
    const ranked = await measure(size, test.signal);
    const top = ranked[0];
    if (top?.pingMs === undefined) {
      throw new NoRegionsError();
    }
    splitName(best, top.region.name);
    el("speed-stat").hidden = top.mbps === undefined;
    el("best-speed").textContent = top.mbps === undefined ? "" : `${speedText(top)} Mbps`;
    el("best-ms").textContent = `${String(top.pingMs)} ms`;
    el("gain").textContent = top.capped && size === QUICK_TEST ? CAPPED_NOTE : gainText(ranked);
    copyText.textContent = "Copy region name";
    show("result");
    playFinish();
    announce.textContent = `Done. Set your Steam download region to ${top.region.name}.`;
    best.focus({ preventScroll: true });
  } catch (error) {
    resetBoard();
    if (test.signal.aborted) {
      announce.textContent = "Test stopped.";
      show("idle");
      el("run").focus({ preventScroll: true });
      return;
    }
    el("error-text").textContent =
      error instanceof NoRegionsError
        ? "None of Steam's regions answered. Check your connection and try again."
        : "Couldn't reach Steam's server list. Try again in a minute.";
    show("error");
    el("error-text").focus({ preventScroll: true });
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
el("stop").addEventListener("click", () => {
  stopRunning();
});
el("copy").addEventListener("click", () => void copyBest());

const linked = document.getElementById(location.hash.slice(1));
if (linked instanceof HTMLDetailsElement) linked.open = true;

setUpThemeSwitch();
setUpSimpleSwitch(el("simple"));
setUpMapSwitch(el("map-view"), (swap) => {
  flyBetween(el("lanes"), el("sea"), () => {
    swap();
    map.draw();
  });
});
const stage = el("stage");
stage.style.setProperty("--min-chars", String(Math.min(...REGIONS.map((r) => lineChars(r.name)))));
stage.style.setProperty("--min-len", String(Math.min(...REGIONS.map((r) => r.name.length))));
resetBoard();
