import { readdirSync, readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The prompts are read at run time from beside the code that uses them, built or not.
const prompts: Plugin = {
  name: "prompts",
  generateBundle() {
    for (const file of readdirSync("src/tutor").filter((f) => f.endsWith(".md")))
      this.emitFile({ type: "asset", fileName: file, source: readFileSync(`src/tutor/${file}`) });
  },
};

// One package, two builds: the window (vite build) and main (vite build --ssr src/main.ts).
export default defineConfig(({ isSsrBuild }) => ({
  base: "./",
  plugins: [isSsrBuild ? prompts : react()],
  build: isSsrBuild
    ? { outDir: "out", emptyOutDir: false, target: "node24", copyPublicDir: false }
    : { outDir: "out/window", emptyOutDir: true, target: "chrome144", assetsInlineLimit: 0 },
  ssr: { noExternal: true, external: ["electron"] },
}));
