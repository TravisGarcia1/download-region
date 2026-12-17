// A classic script in <head>, so a saved theme is on the page before the first paint.
try {
  const saved = localStorage.getItem("theme");
  if (saved === "light" || saved === "dark") document.documentElement.dataset.theme = saved;
} catch {
  // Storage can be blocked. The page then follows the system theme.
}
