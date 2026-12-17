import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here("./ui"),
  plugins: [tailwindcss()],
  build: { outDir: here("./dist"), emptyOutDir: true, target: "es2022" },
});
