import worldUrl from "../../../public/world.svg";
import { MAP_POINTS } from "../../../src/map";
import { AREAS, placeName, regionsByArea } from "../../../src/regions";
import { ping, speed } from "./format";
import { shares } from "./race";
import type { Row } from "./view";

const SVG_NS = "http://www.w3.org/2000/svg";
const DROP = {
  duration: 600,
  easing: "cubic-bezier(0.19, 1, 0.22, 1)",
  fill: "backwards",
} as const;
const PIN = "M-7 -48h14v19h11l-18 21l-18 -21h11z";
const EDGE_X = 620;
const LABEL_ROOM = { left: 180, right: 800 };

export interface Scene {
  rows: readonly Row[];
  current: number | undefined;
  pick: number | undefined;
  testing: number | undefined;
  finished: boolean;
}

interface Region {
  cell: number;
  name: string;
  lane: HTMLElement;
  number: HTMLElement;
  dot: SVGElement;
}

function html(className: string, text = ""): HTMLElement {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function shape(tag: string, attributes: Record<string, string | number>, text = ""): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
}

function region(cell: number, name: string): Region {
  const [cx, cy] = MAP_POINTS[cell] ?? [0, 0];
  const lane = html("lane");
  const number = html("number");
  lane.dataset.cell = String(cell);
  lane.classList.toggle(
    "area-start",
    AREAS.slice(1).some((area) => area.cells[0] === cell),
  );
  const bar = html("bar");
  bar.dataset.shape = String(cell);
  const place = placeName(name);
  const onBar = html("on-bar");
  onBar.append(html("name", place));
  lane.append(html("light"), bar, html("name", place), onBar, number);
  const dot = shape("circle", { cx, cy, r: 9, "data-cell": cell, "data-shape": cell });
  return { cell, name, lane, number, dot };
}

const stillMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function setUpRace(race: HTMLElement, lanes: HTMLElement, map: HTMLElement) {
  const regions = regionsByArea().map(({ cell, name }) => region(cell, name));
  const labels = map.querySelector("#map-labels");
  const readout = race.querySelector(".readout");
  lanes.append(...regions.map((r) => r.lane));
  map.querySelector("#dots")?.append(...regions.map((r) => r.dot));
  map.querySelector("image")?.setAttribute("href", worldUrl);
  let rows: readonly Row[] = [];
  let labelled = "";

  const rowOf = (cell: number) => rows.find((row) => row.cell === cell && row.mbps !== null);

  const drawLabels = ({ current, pick }: Scene) => {
    const key = `${String(current)} ${String(pick)}`;
    if (key === labelled) return;
    labelled = key;
    labels?.replaceChildren(
      ...regions.flatMap(({ cell, name }) => {
        const [x, y] = MAP_POINTS[cell] ?? [0, 0];
        const text = placeName(name);
        if (cell === pick) {
          const middle = Math.min(LABEL_ROOM.right, Math.max(LABEL_ROOM.left, x));
          return [
            shape("path", {
              class: "pin",
              d: PIN,
              transform: `translate(${String(x)} ${String(y)})`,
            }),
            shape("text", { class: "pick", x: middle, y: y - 58 }, text),
          ];
        }
        if (cell !== current) return [];
        const left = x > EDGE_X;
        return [
          shape("text", { x: x + (left ? -16 : 16), y: y + 30, class: left ? "left" : "" }, text),
        ];
      }),
    );
  };

  race.addEventListener("pointerover", ({ target }) => {
    const cell = target instanceof Element ? target.closest("[data-cell]") : null;
    const row = rowOf(Number(cell?.getAttribute("data-cell") ?? NaN));
    if (readout) readout.textContent = row ? `${row.name}: ${speed(row)}, ${ping(row)}` : "";
  });
  race.addEventListener("pointerleave", () => {
    if (readout) readout.textContent = "";
  });

  return {
    draw(scene: Scene) {
      rows = scene.rows;
      const share = shares(rows, scene.finished);
      for (const { cell, lane, number, dot } of regions) {
        const row = rowOf(cell);
        const reach = share.get(cell) ?? 0;
        lane.style.setProperty("--share", reach.toFixed(4));
        lane.classList.toggle("long", reach > 0.5);
        number.textContent = row ? speed(row).replace(" Mbps", "") : "";
        for (const node of [lane, dot]) {
          node.classList.toggle("read", row !== undefined);
          node.classList.toggle("current", cell === scene.current);
          node.classList.toggle("pick", cell === scene.pick);
          node.classList.toggle("testing", cell === scene.testing);
        }
      }
      drawLabels(scene);
    },

    drop() {
      if (stillMotion()) return;
      regions.forEach(({ lane }, i) => {
        lane.animate([{ clipPath: "inset(0 -2rem 100%)" }, { clipPath: "inset(0 -2rem 0)" }], {
          ...DROP,
          delay: i * 9,
        });
      });
    },
  };
}
