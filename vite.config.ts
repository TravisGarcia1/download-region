import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vitest/config";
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

export default defineConfig({
  plugins: [tailwindcss(), reserveListRows()],
  appType: "mpa",
  input: [
    "index.html",
    "privacy/index.html",
    "terms/index.html",
    "slow-steam-downloads/index.html",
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
