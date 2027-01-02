import { AREAS, placeName, regionsByArea } from "./regions";

const SVG_NS = "http://www.w3.org/2000/svg";
const ZOOM_MS = 600;

type Box = readonly [x: number, y: number, width: number, height: number];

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

const WORLD: Box = [95, 25, 815, 405];
const AREA_BOXES: Readonly<Record<string, Box>> = {
  "North America": [120, 62, 220, 160],
  "South America": [205, 275, 200, 140],
  Europe: [452, 46, 100, 58],
  "Africa and Middle East": [470, 140, 240, 240],
  "Asia Pacific": [680, 105, 260, 300],
};
const LABEL_ON_LEFT = new Set([4, 14, 52, 64, 117]);

function shape(tag: string, attrs: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function dot(cell: number, name: string): SVGElement[] {
  const [x, y] = MAP_POINTS[cell] ?? [0, 0];
  const group = shape("g", {
    "data-cell": String(cell),
    "data-state": "idle",
    transform: `translate(${String(x)} ${String(y)})`,
  });
  const left = LABEL_ON_LEFT.has(cell);
  const label = shape("text", { class: left ? "label label-left" : "label" });
  const number = shape("tspan", { class: "number" });
  label.append(`${placeName(name)} `, number);
  group.append(shape("circle", { class: "dot", "data-shape": String(cell) }), label);
  return [group];
}

export interface RegionMap {
  draw: () => void;
  showWorld: () => void;
  showAreaOf: (cell: number) => void;
}

export function setUpMap(svg: SVGSVGElement, dots: SVGElement): RegionMap {
  dots.append(...regionsByArea().flatMap((r) => dot(r.cell, r.name)));
  let box = WORLD;
  let zoom = 0;

  // Dots and labels keep their size on screen at every zoom, so the style sheet needs to know how
  // much of the map one pixel covers.
  const draw = () => {
    const { width, height } = svg.getBoundingClientRect();
    if (width === 0) return;
    svg.setAttribute("viewBox", box.join(" "));
    svg.style.setProperty("--px", String(Math.max(box[2] / width, box[3] / height)));
  };
  new ResizeObserver(draw).observe(svg);

  const zoomTo = (target: Box) => {
    cancelAnimationFrame(zoom);
    const from = box;
    const start = performance.now();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const step = (now: number) => {
      const t = still ? 1 : Math.min(1, Math.max(0, now - start) / ZOOM_MS);
      const eased = 1 - (1 - t) ** 3;
      const between = (i: 0 | 1 | 2 | 3) => from[i] + (target[i] - from[i]) * eased;
      box = [between(0), between(1), between(2), between(3)];
      draw();
      if (t < 1) zoom = requestAnimationFrame(step);
    };
    zoom = requestAnimationFrame(step);
  };

  const label = (cells: readonly number[]) => {
    for (const node of dots.querySelectorAll<SVGElement>("[data-cell]")) {
      node.classList.toggle("labelled", cells.includes(Number(node.dataset.cell)));
    }
  };

  return {
    draw,
    showWorld() {
      label([]);
      zoomTo(WORLD);
    },
    showAreaOf(cell) {
      const area = AREAS.find((a) => a.cells.includes(cell));
      label(area?.cells ?? []);
      zoomTo((area && AREA_BOXES[area.name]) ?? WORLD);
    },
  };
}
