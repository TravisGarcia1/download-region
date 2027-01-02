import { remember } from "./remember";

type Theme = "light" | "dark";

const root = document.documentElement;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const buttons = document.querySelectorAll<HTMLElement>(".theme");

function chosen(): Theme | undefined {
  const value = root.dataset.theme;
  return value === "light" || value === "dark" ? value : undefined;
}

function system(): Theme {
  return systemDark.matches ? "dark" : "light";
}

export function paintBrowserBar(): void {
  const header = document.querySelector(".site-head");
  if (!header) return;
  const color = getComputedStyle(header).backgroundColor;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = color;
  }
}

function apply(theme: Theme | undefined): void {
  if (theme) root.dataset.theme = theme;
  else delete root.dataset.theme;
  paintBrowserBar();
  const dark = (theme ?? system()) === "dark";
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(dark));
    button.title = dark ? "Switch to light theme" : "Switch to dark theme";
  }
}

export function setUpThemeSwitch(): void {
  apply(chosen());
  systemDark.addEventListener("change", () => {
    apply(chosen());
  });
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const next: Theme = (chosen() ?? system()) === "dark" ? "light" : "dark";
      const choice = next === system() ? undefined : next;
      remember("theme", choice);
      apply(choice);
    });
  }
}
