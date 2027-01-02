import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vitest/config";
import places from "./best-steam-download-region/places.json" with { type: "json" };
import { pageHeaders } from "./headers.ts";
import { REGIONS, SPEED_REGIONS } from "./src/regions.ts";

// The page ships with empty rows in both lists, so filling them in never moves what's below.
function reserveListRows(): Plugin {
  const rows = (count: number): string => '<li aria-hidden="true"></li>'.repeat(count);
  const lists = {
    '<ol id="list" class="downloaded"></ol>': SPEED_REGIONS,
    '<ol id="rest" class="rest"></ol>': REGIONS.length,
  };
  return {
    name: "reserve-list-rows",
    transformIndexHtml(html, { path }) {
      if (path !== "/index.html") return html;
      return Object.entries(lists).reduce((page, [list, count]) => {
        if (!page.includes(list)) throw new Error(`index.html no longer has ${list}`);
        return page.replace(list, list.replace("></ol>", `>${rows(count)}</ol>`));
      }, html);
    },
  };
}

function listRegions(): Plugin {
  const list = '<ul id="region-list" class="regions"></ul>';
  const items = REGIONS.map((r) => `<li>${r.name}</li>`).join("");
  return {
    name: "list-regions",
    transformIndexHtml(html, { path }) {
      if (path !== "/best-steam-download-region/index.html") return html;
      if (!html.includes(list)) throw new Error(`the region page no longer has ${list}`);
      return html.replace(list, list.replace("></ul>", `>${items}</ul>`));
    },
  };
}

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
  plugins: [tailwindcss(), reserveListRows(), listRegions(), listPlaces()],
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
