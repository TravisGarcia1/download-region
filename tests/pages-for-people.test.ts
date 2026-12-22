import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import sendToPage, { config } from "../netlify/edge-functions/pages-for-people";

const visit = (path: string): Response =>
  sendToPage(new Request(`https://downloadregion.com${path}`));

const runsFor = (headers: Record<string, string>): boolean =>
  Object.entries(config.header).every(([name, pattern]) =>
    new RegExp(pattern).test(headers[name] ?? ""),
  );

describe("pages for people", () => {
  it("sends a browser visit to a raw file to the home page", () => {
    for (const path of ["/robots.txt", "/sitemap.xml", "/api/servers?x=1", "//evil.example"]) {
      expect(visit(path).status).toBe(302);
      expect(visit(path).headers.get("Location")).toBe("/");
    }
  });

  it("sends a browser visit to security.txt to the page on reporting a problem", () => {
    expect(visit("/.well-known/security.txt").headers.get("Location")).toMatch(
      /\/security\/policy$/,
    );
  });

  it("runs for a browser opening a page and nothing else", () => {
    const browser = { "netlify-agent-category": "browser" };
    expect(runsFor({ ...browser, "sec-fetch-dest": "document" })).toBe(true);
    expect(runsFor({ ...browser, "sec-fetch-dest": "empty" })).toBe(false);
    expect(runsFor(browser)).toBe(false);
    for (const category of ["crawler;ai", "crawler;general", "ai-agent;user", "tooling", "none"]) {
      expect(runsFor({ "netlify-agent-category": category, "sec-fetch-dest": "document" })).toBe(
        false,
      );
    }
  });

  it("keeps the not found page out of search results", () => {
    const page = readFileSync(new URL("../404.html", import.meta.url), "utf8");
    expect(page).toContain('<meta name="robots" content="noindex" />');
    expect(page).not.toContain('rel="canonical"');
  });
});
