import { remember } from "./remember";
import { paintBrowserBar } from "./theme";

const root = document.documentElement;

function setUpSwitch(toggle: HTMLElement, key: "view" | "picture", on: string): void {
  const apply = (chosen: boolean) => {
    if (chosen) root.setAttribute(`data-${key}`, on);
    else root.removeAttribute(`data-${key}`);
    toggle.setAttribute("aria-checked", String(chosen));
    paintBrowserBar();
  };
  apply(root.dataset[key] === on);
  toggle.addEventListener("click", () => {
    const chosen = root.dataset[key] !== on;
    remember(key, chosen ? on : undefined);
    apply(chosen);
  });
}

export function setUpSimpleSwitch(toggle: HTMLElement): void {
  setUpSwitch(toggle, "view", "simple");
}

export function setUpMapSwitch(toggle: HTMLElement): void {
  setUpSwitch(toggle, "picture", "map");
}
