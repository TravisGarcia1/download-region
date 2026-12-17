import { loadServers } from "./api";
import {
  FULL_TEST,
  QUICK_TEST,
  SPEED_REGIONS,
  downloadSpeed,
  pingAll,
  type TestSize,
} from "./measure";
import { rankByPing, rankRegions, type RegionResult } from "./rank";

const formatMbps = (r: RegionResult) => `${String(r.mbps)}${r.capped === true ? "+" : ""} Mbps`;

type View = "idle" | "running" | "result" | "error";

class NoRegionsError extends Error {}

function el(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found;
}

function button(id: string): HTMLButtonElement {
  const found = el(id);
  if (!(found instanceof HTMLButtonElement)) throw new Error(`#${id} is not a button`);
  return found;
}

const views: Record<View, HTMLElement> = {
  idle: el("idle"),
  running: el("running"),
  result: el("result"),
  error: el("error"),
};
const runButton = button("run");
const runFullButton = button("run-full");
const copyButton = button("copy");
const status = el("status");
const bar = el("bar");
const ranking = el("ranking");
const list = el("list");
const progress = el("progress");

function show(view: View): void {
  for (const [name, node] of Object.entries(views)) node.hidden = name !== view;
  views[view].classList.toggle("reveal", view === "result");
}

function setProgress(text: string, fraction: number): void {
  const percent = String(Math.round(fraction * 100));
  status.textContent = text;
  bar.style.width = `${percent}%`;
  progress.setAttribute("aria-valuenow", percent);
}

function cell(text: string, className: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

function renderList(ranked: readonly RegionResult[]): void {
  const fastest = Math.max(...ranked.map((r) => r.mbps ?? 0), 1);
  list.replaceChildren(
    ...ranked.map((r, i) => {
      const row = document.createElement("li");
      row.className =
        "grid grid-cols-[minmax(0,1fr)_6rem_4.5rem] items-center gap-x-3 gap-y-1 py-1.5";
      const track = document.createElement("div");
      track.className = "col-span-3 h-1.5 rounded-full bg-track";
      const fill = document.createElement("div");
      fill.className = `h-full rounded-full ${i === 0 ? "bg-primary" : "bg-muted/50"}`;
      fill.style.width = `${String(r.mbps === undefined ? 0 : Math.max(2, (r.mbps / fastest) * 100))}%`;
      track.append(fill);
      row.append(
        cell(r.region.name, i === 0 ? "font-semibold" : ""),
        cell(r.mbps === undefined ? "" : formatMbps(r), "num text-right"),
        cell(
          r.pingMs === undefined ? "no reply" : `${String(r.pingMs)} ms`,
          "num text-right text-muted",
        ),
        track,
      );
      return row;
    }),
  );
}

async function measure(size: TestSize): Promise<RegionResult[]> {
  setProgress("Getting Steam's server list", 0);
  const { regions, chunksOk } = await loadServers();
  el("rank-note").textContent = chunksOk
    ? "Download speed is measured on the regions that answered fastest. The rest show response time."
    : "Steam's test files are unavailable right now, so regions are ranked by response time only.";
  const total = regions.length + SPEED_REGIONS;
  const pinged = await pingAll(regions, (done) => {
    setProgress(
      `Checking response time: ${String(done)} of ${String(regions.length)} regions`,
      done / total,
    );
  });
  const candidates = rankByPing(pinged)
    .filter((r) => r.pingMs !== undefined)
    .slice(0, chunksOk ? SPEED_REGIONS : 0);
  for (const [i, r] of candidates.entries()) {
    setProgress(`Measuring download speed from ${r.region.name}`, (regions.length + i) / total);
    const speed = await downloadSpeed(r.region, undefined, size);
    r.mbps = speed?.mbps;
    r.capped = speed?.capped === true;
  }
  setProgress("Done", 1);
  return rankRegions(pinged);
}

let lastSize = QUICK_TEST;

async function run(size: TestSize): Promise<void> {
  lastSize = size;
  runButton.disabled = true;
  runFullButton.disabled = true;
  ranking.hidden = true;
  show("running");
  status.focus();
  try {
    const ranked = await measure(size);
    const best = ranked[0];
    if (best?.pingMs === undefined) {
      throw new NoRegionsError();
    }
    el("best").textContent = best.region.name;
    el("best-speed").textContent =
      best.mbps === undefined ? "Speed not measured" : formatMbps(best);
    el("best-ms").textContent = `${String(best.pingMs)} ms`;
    copyButton.textContent = "Copy region name";
    el("capped-note").hidden = !(best.capped === true && size === QUICK_TEST);
    renderList(ranked);
    ranking.hidden = false;
    show("result");
    el("best").focus();
  } catch (error) {
    el("error-text").textContent =
      error instanceof NoRegionsError
        ? "None of Steam's regions answered. Check your connection and try again."
        : "Couldn't reach Steam's server list. Try again in a minute.";
    show("error");
    el("error-text").focus();
  } finally {
    runButton.disabled = false;
    runFullButton.disabled = false;
  }
}

async function copyBest(): Promise<void> {
  const best = el("best");
  try {
    await navigator.clipboard.writeText(best.textContent);
    copyButton.textContent = "Region name copied";
  } catch {
    getSelection()?.selectAllChildren(best);
    copyButton.textContent = "Couldn't copy. Name selected for you";
  }
}

el("run").addEventListener("click", () => void run(QUICK_TEST));
for (const id of ["again", "retry"]) {
  el(id).addEventListener("click", () => void run(lastSize));
}
for (const id of ["run-full", "again-full"]) {
  el(id).addEventListener("click", () => void run(FULL_TEST));
}
copyButton.addEventListener("click", () => void copyBest());
