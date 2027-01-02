import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vitest/config";
import places from "./best-steam-download-region/places.json" with { type: "json" };
import { pageHeaders } from "./headers.ts";
import { pageParts } from "./page-parts.ts";
import { REGIONS } from "./src/regions.ts";

function listPlaces(): Plugin {
  const marker = "<!-- places -->";
  const names = new Set<string>(REGIONS.map((r) => r.name));
  const option = ([place, regions]: [string, string[]]): string => {
    const unknown = regions.find((r) => !names.has(r));
    if (unknown) throw new Error(`places.json sends ${place} to an unknown region, ${unknown}`);
    return `<option value="${regions.join("|")}">${place}</option>`;
  };
  const groups = Object.entries<Record<string, string[]>>(places).map(
    ([label, group]) =>
      `<optgroup label="${label}">${Object.entries(group).map(option).join("")}</optgroup>`,
  );
  return {
    name: "list-places",
    transformIndexHtml(html, { path }) {
      if (path !== "/best-steam-download-region/index.html") return html;
      if (!html.includes(marker)) throw new Error(`the region page no longer has ${marker}`);
      return html.replace(marker, groups.join(""));
    },
  };
}

export default defineConfig({
  plugins: [tailwindcss(), pageParts(), listPlaces()],
  appType: "mpa",
  input: [
    "index.html",
    "404.html",
    "about/index.html",
    "privacy/index.html",
    "terms/index.html",
    "slow-steam-downloads/index.html",
    "best-steam-download-region/index.html",
    "steam-download-stuck/index.html",
    "app/index.html",
  ],
  build: { target: "es2022" },
  // Preview serves the same page-wide headers as Netlify, so the e2e tests run under the real CSP.
  preview: { headers: pageHeaders() },
  test: {
    include: [
      "src/**/*.test.ts",
      "tests/*.test.ts",
      "desktop/app/*.test.ts",
      "desktop/app/ui/*.test.ts",
    ],
  },
});
