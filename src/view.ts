import { remember } from "./remember";

const root = document.documentElement;

function apply(toggle: HTMLElement, simple: boolean): void {
  if (simple) root.dataset.view = "simple";
  else delete root.dataset.view;
  toggle.setAttribute("aria-checked", String(simple));
}

export function setUpSimpleSwitch(toggle: HTMLElement): void {
  apply(toggle, root.dataset.view === "simple");
  toggle.addEventListener("click", () => {
    const simple = root.dataset.view !== "simple";
    remember("view", simple ? "simple" : undefined);
    apply(toggle, simple);
  });
}
