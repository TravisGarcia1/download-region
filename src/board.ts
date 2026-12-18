export interface BoardRow {
  cell: number;
  name: string;
  state: "idle" | "waiting" | "sampling" | "downloading" | "done";
  pingMs: number | undefined;
  mbps: number | undefined;
  shortMbps?: number | undefined;
  capped?: boolean | undefined;
  rank?: number | undefined;
}

function span(className: string, text: string): HTMLSpanElement {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function emptyRows(count: number): HTMLLIElement[] {
  return Array.from({ length: Math.max(0, count) }, () => {
    const row = document.createElement("li");
    row.setAttribute("aria-hidden", "true");
    return row;
  });
}

function pingText(row: BoardRow): string {
  if (row.state === "idle") return "";
  if (row.pingMs !== undefined) return `${String(row.pingMs)} ms`;
  return row.state === "waiting" ? "…" : "Unavailable";
}

export function speedText(row: Pick<BoardRow, "mbps" | "capped">): string {
  return `${String(row.mbps)}${row.capped === true ? "+" : ""}`;
}

function speed(row: BoardRow): HTMLElement {
  if (row.mbps === undefined) return span("working", "Downloading…");
  const node = span("mbps", speedText(row));
  const unit = document.createElement("small");
  unit.textContent = "Mbps";
  node.append(unit);
  return node;
}

export function renderDownloaded(list: HTMLElement, rows: readonly BoardRow[], slots = 0): void {
  const items = rows.map((row) => {
    const item = document.createElement("li");
    if (row.rank === 1) item.className = "pick";
    const sub = `${pingText(row)} response${row.rank === 1 ? ", your pick" : ""}`;
    item.append(span("name", row.name), span("sub", sub), speed(row));
    return item;
  });
  list.replaceChildren(...items, ...emptyRows(slots - items.length));
}

function restText(row: BoardRow): string {
  if (row.shortMbps !== undefined) return `${String(row.shortMbps)} Mbps`;
  return row.state === "sampling" ? "Downloading…" : pingText(row);
}

export function renderRest(list: HTMLElement, rows: readonly BoardRow[], slots = 0): void {
  const items = rows.map((row) => {
    const item = document.createElement("li");
    item.append(span("name", row.name), span("ms", restText(row)));
    return item;
  });
  list.replaceChildren(...items, ...emptyRows(slots - items.length));
}

export function lineChars(name: string): number {
  const [country, ...place] = name.split(" - ");
  if (country === undefined || place.length === 0) return name.length;
  return Math.max(country.length + 2, place.join(" - ").length);
}

export function splitName(target: HTMLElement, name: string): void {
  target.style.setProperty("--chars", String(lineChars(name)));
  target.style.setProperty("--len", String(name.length));
  const [country, ...place] = name.split(" - ");
  if (country === undefined || place.length === 0) {
    target.textContent = name;
    return;
  }
  target.replaceChildren(span("", `${country} -`), " ", span("", place.join(" - ")));
}
