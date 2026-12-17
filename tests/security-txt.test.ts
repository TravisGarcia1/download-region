import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const fields = new Map(
  read("public/.well-known/security.txt")
    .split("\n")
    .flatMap((line) => {
      const field = /^([\w-]+): (.+)$/.exec(line);
      return field?.[1] && field[2] ? [[field[1], field[2]] as const] : [];
    }),
);
const DAY_MS = 86_400_000;

describe("security.txt", () => {
  it("names the same contact address as the privacy page", () => {
    const privacy = /href="(mailto:[^"]+)"/.exec(read("privacy/index.html"))?.[1];
    expect(fields.get("Contact")).toBe(privacy);
  });

  // RFC 9116 wants an expiry under a year away. Failing a month early gives time to renew it.
  it("expires between one month and one year from now", () => {
    const left = Date.parse(fields.get("Expires") ?? "") - Date.now();
    expect(left).toBeGreaterThan(30 * DAY_MS);
    expect(left).toBeLessThan(366 * DAY_MS);
  });

  it("lives at its canonical address on the home page's domain", () => {
    const home = /<link rel="canonical" href="([^"]+)"/.exec(read("index.html"))?.[1];
    expect(fields.get("Canonical")).toBe(`${String(home)}.well-known/security.txt`);
  });
});
