import type { Plugin } from "vite";
import { AREAS, REGIONS, placeName, regionsByArea, type Region } from "./src/regions.ts";

const MENU = [
  ["/", "Speed test"],
  ["/best-steam-download-region/", "Regions"],
  ["/slow-steam-downloads/", "Fix slow downloads"],
  ["/app/", "Windows app"],
  ["/about/", "About"],
] as const;

const FOOTER = [
  [
    "Guides",
    [
      ["/best-steam-download-region/", "Best region"],
      ["/slow-steam-downloads/", "Slow downloads"],
      ["/steam-download-stuck/", "Stuck downloads"],
    ],
  ],
  [
    "Windows app",
    [
      ["/app/", "Windows app"],
      ["https://github.com/TravisGarcia1/download-region", "Source code"],
    ],
  ],
  [
    "This site",
    [
      ["/about/", "About"],
      ["/privacy/", "Privacy"],
      ["/terms/", "Terms"],
      ["mailto:contact@downloadregion.com", "Contact"],
      ["https://ko-fi.com/downloadregion", "Leave a tip"],
    ],
  ],
] as const;

const icon = (className: string, shapes: string): string =>
  `<svg class="icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes}</svg>`;

const THEME_ICONS =
  icon(
    "sun",
    '<circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2m-7.07-17.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />',
  ) + icon("moon", '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />');

const MARK =
  '<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><path class="mark-bars" d="M2 2h5v10H2zM17 2h5v6h-5z" /><path class="mark-arrow" d="M9 2h6v12h4l-7 8-7-8h4z" /></svg>';

const link = (page: string, [href, text]: readonly [string, string], className: string): string =>
  `<a href="${href}" class="${className}"${href === page ? ' aria-current="page"' : ""}>${text}</a>`;

export function siteHeader(page: string): string {
  const links = MENU.map((entry) => link(page, entry, "nav-link")).join("");
  return `<header class="site-head band">
      <div class="wrap head-row">
        <a href="/" class="brand" translate="no">${MARK}Download Region</a>
        <nav aria-label="Main" class="nav">${links}</nav>
        <div class="tools">
          <button id="simple" type="button" role="switch" aria-checked="false" class="switch"><span>Simple<span class="max-sm:hidden"> view</span></span><span class="switch-track" aria-hidden="true"></span></button>
          <button type="button" class="theme" aria-label="Dark theme" aria-pressed="false">${THEME_ICONS}</button>
          <details class="menu">
            <summary>Menu</summary>
            <nav aria-label="Menu" class="menu-list">${links}<button type="button" class="theme nav-link" aria-pressed="false">${THEME_ICONS}Dark theme</button></nav>
          </details>
        </div>
      </div>
    </header>`;
}

export function siteFooter(page: string): string {
  const groups = FOOTER.map(
    ([title, entries]) =>
      `<div class="foot-group"><h2>${title}</h2>${entries.map((entry) => link(page, entry, "foot-link")).join("")}</div>`,
  ).join("");
  return `<footer class="site-foot">
      <div class="wrap foot-row">
        <p><span translate="no">Download Region</span><span>Not affiliated with Valve or Steam.</span></p>
        <nav aria-label="More pages">${groups}</nav>
      </div>
    </footer>`;
}

function regionRow({ cell, name }: Region): string {
  return `<li data-cell="${String(cell)}"><span class="name">${name}</span><span class="speed"></span><span class="ms"></span></li>`;
}

function lanes(): string {
  const areas = AREAS.map(
    ({ name, cells }) => `<span data-count="${String(cells.length)}">${name}</span>`,
  ).join("");
  const names = regionsByArea()
    .map((r) => `<span data-cell="${String(r.cell)}">${placeName(r.name)}</span>`)
    .join("");
  const tracks = regionsByArea()
    .map(
      (r) =>
        `<div data-cell="${String(r.cell)}"><i data-shape="${String(r.cell)}"></i><b class="number"></b></div>`,
    )
    .join("");
  return `<div class="lane-areas">${areas}</div><div class="lane-names">${names}</div><div class="lane-tracks">${tracks}</div>`;
}

const fill = (html: string, slot: string, content: string): string => {
  if (!html.includes(slot)) throw new Error(`The page no longer has ${slot}`);
  return html.replace(slot, () => content);
};

// Everything here is in the served HTML, so pages read the same without JavaScript and filling in
// results never moves what's below.
export function pageParts(): Plugin {
  return {
    name: "page-parts",
    transformIndexHtml(html, { path }) {
      const page = path.replace(/index\.html$/, "");
      let out = fill(html, "<!-- site header -->", siteHeader(page));
      out = fill(out, "<!-- site footer -->", siteFooter(page));
      if (page === "/") {
        out = fill(out, "<!-- lanes -->", lanes());
        out = fill(out, "<!-- regions -->", regionsByArea().map(regionRow).join(""));
      }
      if (page === "/best-steam-download-region/") {
        const list = '<ul id="region-list" class="regions"></ul>';
        const names = REGIONS.map((r) => `<li>${r.name}</li>`).join("");
        out = fill(out, list, list.replace("></ul>", `>${names}</ul>`));
      }
      return out;
    },
  };
}
