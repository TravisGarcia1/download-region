import { describe, expect, it } from "vitest";
import { pageHeaders } from "../headers";

describe("pageHeaders", () => {
  it("reads only the page-wide rule, skipping comments and blank lines", () => {
    const text = [
      "# security headers",
      "/*",
      "  # policy first",
      "  Content-Security-Policy: default-src 'self'",
      "",
      "  X-Content-Type-Options: nosniff",
      "/assets/*",
      "  Cache-Control: immutable",
    ].join("\n");
    expect(pageHeaders(text)).toEqual({
      "Content-Security-Policy": "default-src 'self'",
      "X-Content-Type-Options": "nosniff",
    });
  });

  it("joins a repeated header the way Netlify does", () => {
    expect(pageHeaders("/*\n  Cache-Control: no-cache\n  Cache-Control: no-store\n")).toEqual({
      "Cache-Control": "no-cache, no-store",
    });
  });

  it("refuses a line it cannot read instead of dropping a header", () => {
    expect(() => pageHeaders("/*\n  Content-Security-Policy default-src 'self'\n")).toThrow(
      /Unreadable/,
    );
  });

  it("finds the site's policy in the real file", () => {
    expect(pageHeaders()["Content-Security-Policy"]).toContain("trusted-types 'none'");
  });
});
