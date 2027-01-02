const FLIGHT_MS = 600;
const FLYER_PX = 100;

function shapesIn(place: Element): Map<string, DOMRect> {
  const edge = place.getBoundingClientRect();
  const shapes = new Map<string, DOMRect>();
  for (const node of place.querySelectorAll<HTMLElement | SVGElement>("[data-shape]")) {
    const box = node.getBoundingClientRect();
    const across = box.right > edge.left && box.left < edge.right;
    const down = box.bottom >= edge.top && box.top < edge.bottom;
    if (across && down) shapes.set(node.dataset.shape ?? "", box);
  }
  return shapes;
}

const place = (box: DOMRect): string =>
  `translate(${String(box.left)}px, ${String(box.top)}px) scale(${String(box.width / FLYER_PX)}, ${String(box.height / FLYER_PX)})`;

// Switching pictures sends each lane's bar to its city on the map, and back.
export function flyBetween(lanes: HTMLElement, sea: HTMLElement, swap: () => void): void {
  lanes.classList.remove("opening", "finish");
  const toMap = lanes.checkVisibility();
  const from = shapesIn(toMap ? lanes : sea);
  swap();
  const target = toMap ? sea : lanes;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  target.animate({ opacity: [0, 0, 1] }, FLIGHT_MS);
  for (const [shape, end] of shapesIn(target)) {
    const start = from.get(shape);
    if (!start) continue;
    const flyer = document.createElement("i");
    flyer.className = "flyer";
    flyer.classList.toggle(
      "pick",
      target.querySelector(`[data-state="pick"] [data-shape="${shape}"]`) !== null,
    );
    target.after(flyer);
    const flight = flyer.animate(
      [
        { transform: place(start), borderRadius: toMap ? "0" : "50%", opacity: 1 },
        { opacity: 1, offset: 0.8 },
        { transform: place(end), borderRadius: toMap ? "50%" : "0", opacity: 0 },
      ],
      { duration: FLIGHT_MS, easing: "cubic-bezier(0.65, 0, 0.35, 1)" },
    );
    flight.onfinish = () => {
      flyer.remove();
    };
  }
}
