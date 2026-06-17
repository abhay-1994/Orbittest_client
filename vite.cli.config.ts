import { defineConfig } from "vite";

// Bundles the headless CLI (cli/index.ts) into a single Node script at dist-cli/orbittest.cjs.
// Node builtins stay external; our own source (src/lib, electron/lib) is bundled in.
export default defineConfig({
  build: {
    outDir: "dist-cli",
    emptyOutDir: true,
    copyPublicDir: false,
    target: "node20",
    minify: false,
    lib: {
      entry: "cli/index.ts",
      formats: ["cjs"],
      fileName: () => "orbittest.cjs"
    },
    rollupOptions: {
      external: [/^node:/],
      output: { banner: "#!/usr/bin/env node", inlineDynamicImports: true }
    }
  }
});
