import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

import { iconAlias } from "./icon-alias.ts";
import { themeScript } from "./src/theme/theme.ts";

const DEV_API_URL = "http://localhost:3000";

const PUBLIC_PAGES_STYLESHEET = "public-pages.css";

const APP_STYLESHEET = /^assets\/styles-[\w-]+\.css$/u;

const SCRIPT_TAG = /<script(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/script>/gu;
const HAS_SRC_ATTR = /\bsrc\s*=/iu;

const RENDERED_THEME_SCRIPT = `${themeScript};document.currentScript.remove()`;

const externalizeRuntimeInlineScripts = () =>
  ({
    buildApp: {
      handler: async () => {
        const clientDir = path.resolve(import.meta.dirname, "dist/client");
        const indexPath = path.join(clientDir, "index.html");
        let html: string;

        try {
          html = await readFile(indexPath, "utf-8");
        } catch {
          return;
        }

        const assetsDir = path.join(clientDir, "assets");

        const extracted: { readonly file: string; readonly body: string }[] =
          [];

        const rewritten = html.replaceAll(
          SCRIPT_TAG,
          (match, attrs: string, body: string) => {
            if (HAS_SRC_ATTR.test(attrs) || body === RENDERED_THEME_SCRIPT) {
              return match;
            }

            const hash = createHash("sha256")
              .update(body)
              .digest("hex")
              .slice(0, 12);

            const file = `tsr-inline-${hash}.js`;
            extracted.push({ body, file });

            return `<script${attrs} src="/assets/${file}"></script>`;
          }
        );

        if (extracted.length === 0) {
          return;
        }

        await mkdir(assetsDir, { recursive: true });
        await Promise.all(
          extracted.map(({ body, file }) =>
            writeFile(path.join(assetsDir, file), body, "utf-8")
          )
        );
        await writeFile(indexPath, rewritten, "utf-8");
      },
      order: "post",
    },
    enforce: "post",
    name: "mailquilt-externalize-runtime-inline-scripts",
  }) satisfies Plugin;

// WARNING: pages the server renders, such as unsubscribe, link the dashboard's stylesheet under this fixed name (packages/api/src/public-pages/shell.ts); rename both together.
const publicPagesStylesheet = () =>
  ({
    configureServer: (server) => {
      server.middlewares.use(
        `/${PUBLIC_PAGES_STYLESHEET}`,
        async (_, response, next) => {
          try {
            const result = await server.transformRequest(
              "/src/styles.css?direct"
            );

            response.setHeader("Content-Type", "text/css");
            response.end(result?.code ?? "");
          } catch (error) {
            return next(error);
          }
        }
      );
    },
    generateBundle(_, bundle) {
      const stylesheet = Object.values(bundle).find(
        (output) =>
          output.type === "asset" && APP_STYLESHEET.test(output.fileName)
      );

      if (stylesheet?.type === "asset") {
        this.emitFile({
          fileName: PUBLIC_PAGES_STYLESHEET,
          source: stylesheet.source,
          type: "asset",
        });
      }
    },
    name: "mailquilt-public-pages-stylesheet",
  }) satisfies Plugin;

const config = defineConfig({
  resolve: { alias: [iconAlias], tsconfigPaths: true },
  plugins: [
    devtools(),
    tailwindcss(),
    tanstackStart({
      spa: { enabled: true, prerender: { outputPath: "/index" } },
    }),
    viteReact(),
    publicPagesStylesheet(),
    externalizeRuntimeInlineScripts(),
  ],
  server: {
    port: 3001,
    proxy: {
      "^/api/": DEV_API_URL,
      "^/health$": DEV_API_URL,
      "^/preferences": DEV_API_URL,
      "^/unsubscribe": DEV_API_URL,
    },
    strictPort: true,
  },
});

export default config;
