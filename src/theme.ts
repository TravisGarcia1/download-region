type Theme = "light" | "dark";

const KEY = "theme";
const root = document.documentElement;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const browserBars = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
const systemBarColors = browserBars.map((meta) => meta.content);

function chosen(): Theme | undefined {
  const value = root.dataset.theme;
  return value === "light" || value === "dark" ? value : undefined;
}

function system(): Theme {
  return systemDark.matches ? "dark" : "light";
}

function remember(theme: Theme | undefined): void {
  try {
    if (theme) localStorage.setItem(KEY, theme);
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked. The choice then lasts until the page is closed.
  }
}

function apply(button: HTMLElement, theme: Theme | undefined): void {
  if (theme) root.dataset.theme = theme;
  else delete root.dataset.theme;
  const page = getComputedStyle(document.body).backgroundColor;
  browserBars.forEach((meta, i) => {
    meta.content = theme ? page : (systemBarColors[i] ?? page);
  });
  const dark = (theme ?? system()) === "dark";
  button.setAttribute("aria-pressed", String(dark));
  button.title = dark ? "Switch to light theme" : "Switch to dark theme";
}

export function setUpThemeSwitch(button: HTMLElement): void {
  apply(button, chosen());
  systemDark.addEventListener("change", () => {
    apply(button, chosen());
  });
  button.addEventListener("click", () => {
    const next: Theme = (chosen() ?? system()) === "dark" ? "light" : "dark";
    const choice = next === system() ? undefined : next;
    remember(choice);
    apply(button, choice);
  });
}
