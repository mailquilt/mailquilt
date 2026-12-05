import { defineConfig } from "tsdown";

export default defineConfig({
  clean: true,
  deps: {
    alwaysBundle: [/.*/u],
    onlyBundle: false,
  },
  dts: false,
  entry: ["src/main.ts"],
  fixedExtension: true,
  format: "esm",
  inputOptions: {
    onwarn(warning, defaultHandler) {
      if (
        warning.code === "MODULE_LEVEL_DIRECTIVE" &&
        warning.message.includes('"use client"')
      ) {
        return;
      }

      defaultHandler(warning);
    },
  },
  minify: true,
  outDir: "dist",
  platform: "node",
  shims: true,
  sourcemap: true,
  target: "node24",
});
