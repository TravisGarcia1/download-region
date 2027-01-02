// A classic script in <head>, so saved choices are on the page before the first paint.
try {
  const theme = localStorage.getItem("theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  if (localStorage.getItem("view") === "simple") document.documentElement.dataset.view = "simple";
  if (localStorage.getItem("picture") === "map") document.documentElement.dataset.picture = "map";
} catch {
  // Storage can be blocked. The page then uses its defaults.
}
