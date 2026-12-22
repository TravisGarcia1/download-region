import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const page = read("index.html");
const home = /<link rel="canonical" href="([^"]+)"/.exec(page)?.[1];

describe("search and agent metadata", () => {
  it("names one canonical home page everywhere", () => {
    expect(home).toBe("https://downloadregion.com/");
    expect(page).toContain(`<meta property="og:url" content="${String(home)}" />`);
    expect(read("public/sitemap.xml")).toContain(`<loc>${String(home)}</loc>`);
    expect(read("public/robots.txt")).toContain(`Sitemap: ${String(home)}sitemap.xml`);
  });

  it("ships structured data that parses and stays on the home page", () => {
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)?.[1];
    const urls = [...(json ?? "").matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
    expect(() => JSON.parse(json ?? "") as unknown).not.toThrow();
    expect(urls.filter((url) => !url?.startsWith(String(home)))).toEqual(["https://schema.org"]);
  });

  it("quotes only page text that exists, so agents can find what llms.txt names", () => {
    const quoted = [...read("public/llms.txt").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(quoted.length).toBeGreaterThan(0);
    for (const text of quoted) expect(page).toContain(text);
  });

  it("lists each page in the sitemap under its own canonical address", () => {
    const listed = [...read("public/sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (m) => m[1],
    );
    const canonical = [
      "index.html",
      "slow-steam-downloads/index.html",
      "best-steam-download-region/index.html",
      "steam-download-stuck/index.html",
      "app/index.html",
      "about/index.html",
      "privacy/index.html",
      "terms/index.html",
    ].map((file) => /<link rel="canonical" href="([^"]+)"/.exec(read(file))?.[1]);
    expect(listed).toEqual(canonical);
  });

  it("gives each guide article data that matches its page, its sitemap date and a home link", () => {
    for (const guide of [
      "slow-steam-downloads",
      "best-steam-download-region",
      "steam-download-stuck",
    ]) {
      const html = read(`${guide}/index.html`);
      const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];
      const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
      const article = JSON.parse(json ?? "") as {
        url?: string;
        headline?: string;
        dateModified?: string;
      };
      expect(article.url).toBe(canonical);
      expect(read("public/sitemap.xml")).toContain(
        `<loc>${String(canonical)}</loc>\n    <lastmod>${String(article.dateModified)}</lastmod>`,
      );
      expect(page).toContain(`<a href="/${guide}/">${String(article.headline)}</a>`);
      expect(html).toContain(`<h1>${String(article.headline)}</h1>`);
    }
  });
});
