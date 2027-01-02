export interface BoardRow {
  cell: number;
  name: string;
  state: "idle" | "waiting" | "sampling" | "downloading" | "done" | "unlisted";
  pingMs?: number | undefined;
  mbps?: number | undefined;
  shortMbps?: number | undefined;
  capped?: boolean | undefined;
  pick?: boolean;
}

export type Measure = "speed" | "response";

const SCALE_STEPS = [1, 2.5, 5];

const speedOf = (row: BoardRow): number | undefined => row.mbps ?? row.shortMbps;

// While a test runs the scale only moves in big steps, so bars don't shrink each time a faster
// region turns up.
export function scaleTop(speed: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(1, speed)));
  return (SCALE_STEPS.find((step) => step * power >= speed) ?? 10) * power;
}

export function barShares(
  rows: readonly BoardRow[],
  measure: Measure,
  finished: boolean,
): number[] {
  if (measure === "response") {
    const best = Math.min(...rows.map((r) => r.pingMs ?? Infinity));
    return rows.map((r) => (r.pingMs === undefined ? 0 : best / Math.max(1, r.pingMs)));
  }
  const top = Math.max(0, ...rows.map((r) => speedOf(r) ?? 0));
  const full = finished ? top : scaleTop(top);
  return rows.map((r) => (full === 0 ? 0 : (speedOf(r) ?? 0) / full));
}

export function speedText(row: Pick<BoardRow, "mbps" | "capped">): string {
  return `${String(row.mbps)}${row.capped === true ? "+" : ""}`;
}

function speedCell(row: BoardRow, speed: string): string {
  if (row.state === "sampling" || row.state === "downloading") return "Testing";
  if (speed) return `${speed} Mbps`;
  if (row.state === "unlisted") return "Not offered";
  return row.state === "done" && row.pingMs === undefined ? "No answer" : "";
}

function numberText(row: BoardRow): string {
  return row.mbps === undefined ? String(row.shortMbps ?? "") : speedText(row);
}

function setText(parent: ParentNode, selector: string, text: string): void {
  const node = parent.querySelector(selector);
  if (node && node.textContent !== text) node.textContent = text;
}

// Every region has one element in the list, the lanes and the map, in the page from the start.
export function drawBoard(rows: readonly BoardRow[], measure: Measure, finished: boolean): void {
  const shares = barShares(rows, measure, finished);
  rows.forEach((row, i) => {
    const speed = numberText(row);
    const ms = row.pingMs === undefined ? "" : String(row.pingMs);
    const number = measure === "speed" ? speed : ms;
    const nodes = document.querySelectorAll<HTMLElement | SVGElement>(
      `[data-cell="${String(row.cell)}"]`,
    );
    for (const node of nodes) {
      node.dataset.state = row.pick ? "pick" : row.state;
      node.classList.toggle("full", row.mbps !== undefined);
      node.style.setProperty("--share", String(shares[i] ?? 0));
      setText(node, ".speed", speedCell(row, speed));
      setText(node, ".ms", ms && `${ms} ms`);
      setText(node, ".number", number);
    }
  });
}

export function orderList(list: HTMLElement, cells: readonly number[]): void {
  for (const cell of cells) {
    const item = list.querySelector(`[data-cell="${String(cell)}"]`);
    if (item) list.append(item);
  }
}

export function splitName(target: HTMLElement, name: string): void {
  target.style.setProperty("--chars", String(lineChars(name)));
  target.style.setProperty("--len", String(name.length));
  const [country, ...place] = name.split(" - ");
  if (country === undefined || place.length === 0) {
    target.textContent = name;
    return;
  }
  const line = (text: string) => {
    const node = document.createElement("span");
    node.textContent = text;
    return node;
  };
  target.replaceChildren(line(`${country} -`), " ", line(place.join(" - ")));
}

export function lineChars(name: string): number {
  const [country, ...place] = name.split(" - ");
  if (country === undefined || place.length === 0) return name.length;
  return Math.max(country.length + 2, place.join(" - ").length);
}
