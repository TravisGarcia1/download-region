import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import { pageHeaders } from "./headers";

export default defineConfig({
  plugins: [tailwindcss()],
  appType: "mpa",
  input: ["index.html", "privacy/index.html", "terms/index.html"],
  build: { target: "es2022" },
  // Preview serves the same page-wide headers as Netlify, so the e2e tests run under the real CSP.
  preview: { headers: pageHeaders() },
  test: { include: ["src/**/*.test.ts", "tests/*.test.ts", "desktop/app/ui/*.test.ts"] },
});
