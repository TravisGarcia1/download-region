import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [tailwindcss()],
  build: { target: "es2022" },
  test: { include: ["src/**/*.test.ts", "tests/*.test.ts", "desktop/app/ui/*.test.ts"] },
});
