import { speedText, type BoardRow } from "./board";

const SVG_NS = "http://www.w3.org/2000/svg";
const QUICK_MS = 60;
const SLOW_MS = 130;
const LABEL_FLIP_X = 800;

// Positions on public/world.svg (Equal Earth, centred on 10°E, 1000 x 470), by Steam cell id.
export const MAP_POINTS: Readonly<Record<number, readonly [number, number]>> = {
  1: [262.4, 108.3],
  4: [477.1, 79.1],
  5: [497, 83.1],
  14: [482.3, 86.8],
  15: [488.5, 76.7],
  25: [348.9, 344.4],
  26: [547.7, 353.8],
  31: [190.8, 90.5],
  32: [827.7, 128.5],
  33: [779.1, 175],
  35: [760.7, 252.4],
  38: [524.8, 77],
  50: [259, 135],
  52: [860.3, 380.4],
  63: [284.1, 117.9],
  64: [173.1, 134],
  65: [226, 138.3],
  66: [517, 58],
  76: [254, 98.5],
  92: [514.8, 88.7],
  116: [326.2, 382.8],
  117: [293.7, 379],
  118: [260.6, 302.5],
  127: [620.1, 164.7],
};

function shape(tag: string, attrs: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function spotClass(row: BoardRow): string {
  if (row.pingMs === undefined) return "spot";
  if (row.pingMs < QUICK_MS) return "spot spot-quick";
  return row.pingMs < SLOW_MS ? "spot spot-mid" : "spot spot-slow";
}

const LABEL_WIDTH = 170;

function labelSide(x: number, y: number, others: readonly (readonly [number, number])[]): 1 | -1 {
  if (x > LABEL_FLIP_X) return -1;
  const crowd = (side: 1 | -1): number =>
    others.filter(([ox, oy]) => {
      const dx = (ox - x) * side;
      return dx > 0 && dx < LABEL_WIDTH && y - oy > -12 && y - oy < 70;
    }).length;
  return crowd(-1) < crowd(1) ? -1 : 1;
}

function pin(x: number, y: number, row: BoardRow, flip: 1 | -1): SVGElement[] {
  const tx = x + flip * 36;
  const anchor = flip > 0 ? "start" : "end";
  const name = shape("text", { x: tx, y: y - 38, "text-anchor": anchor, "font-size": 22 });
  name.setAttribute("class", "pin-name");
  name.textContent = row.name.split(" - ").at(-1) ?? row.name;
  const parts = [
    shape("circle", { cx: x, cy: y, r: 15, class: "halo" }),
    shape("circle", { cx: x, cy: y, r: 7, class: "spot spot-pick" }),
    shape("line", {
      x1: x + flip * 9,
      y1: y - 9,
      x2: x + flip * 30,
      y2: y - 30,
      class: "pin-line",
    }),
    name,
  ];
  if (row.mbps !== undefined) {
    const speed = shape("text", { x: tx, y: y - 17, "text-anchor": anchor, "font-size": 19 });
    speed.setAttribute("class", "pin-speed");
    speed.textContent = `${speedText(row)} Mbps`;
    parts.push(speed);
  }
  return parts;
}

export function drawMap(svg: SVGSVGElement, rows: readonly BoardRow[]): void {
  const shapes: SVGElement[] = [];
  let pick: SVGElement[] = [];
  const others = rows
    .filter((r) => r.rank !== 1)
    .flatMap((r) => {
      const point = MAP_POINTS[r.cell];
      return point ? [point] : [];
    });
  for (const row of rows) {
    const point = MAP_POINTS[row.cell];
    if (!point) continue;
    const [x, y] = point;
    if (row.rank === 1) {
      pick = pin(x, y, row, labelSide(x, y, others));
      continue;
    }
    if (row.state === "downloading" || row.state === "sampling") {
      shapes.push(shape("circle", { cx: x, cy: y, r: 11, class: "spot spot-downloading" }));
    }
    const r = row.mbps === undefined ? 4.5 : 5.5;
    shapes.push(shape("circle", { cx: x, cy: y, r, class: spotClass(row) }));
  }
  svg.replaceChildren(...shapes, ...pick);
}
