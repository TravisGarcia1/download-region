import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

// Netlify serves public/_headers in production. Preview serves the same page-wide headers, so the
// end-to-end tests run under the real Content-Security-Policy.
function pageHeaders(file = "public/_headers"): Record<string, string> {
  const lines = readFileSync(file, "utf8").split("\n");
  const headers: Record<string, string> = {};
  for (const line of lines.slice(lines.indexOf("/*") + 1)) {
    const header = /^\s+([\w-]+):\s*(.+)$/.exec(line);
    if (!header?.[1] || !header[2]) break;
    headers[header[1]] = header[2];
  }
  return headers;
}

export default defineConfig({
  plugins: [tailwindcss()],
  appType: "mpa",
  input: ["index.html", "privacy/index.html", "terms/index.html"],
  build: { target: "es2022" },
  preview: { headers: pageHeaders() },
  test: { include: ["src/**/*.test.ts", "tests/*.test.ts", "desktop/app/ui/*.test.ts"] },
});
