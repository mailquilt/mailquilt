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

const HAS_SRC_ATTR = /\bsrc\s*=/iu;

const RENDERED_THEME_SCRIPT = `${themeScript};document.currentScript.remove()`;

const rewriteInlineScripts = (
  html: string,
  onInline: (attrs: string, body: string) => string
) => {
  const lower = html.toLowerCase();
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const start = lower.indexOf("<script", cursor);

    if (start === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const openEnd = html.indexOf(">", start);

    if (openEnd === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const closeStart = lower.indexOf("</script", openEnd + 1);
    const closeEnd = closeStart === -1 ? -1 : html.indexOf(">", closeStart);

    if (closeStart === -1 || closeEnd === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    const attrs = html.slice(start + "<script".length, openEnd);
    const body = html.slice(openEnd + 1, closeStart);

    parts.push(html.slice(cursor, start));

    if (HAS_SRC_ATTR.test(attrs) || body === RENDERED_THEME_SCRIPT) {
      parts.push(html.slice(start, closeEnd + 1));
    } else {
      parts.push(onInline(attrs, body));
    }

    cursor = closeEnd + 1;
  }

  return parts.join("");
};

const externalizeRuntimeInlineScripts = () =>
  ({
    buildApp: {
      handler: async (builder) => {
        const clientEnv = builder.environments.client;

        if (!clientEnv) {
          throw new Error(
            "mailquilt-externalize-runtime-inline-scripts: missing Vite client environment"
          );
        }

        const clientDir = path.resolve(
          builder.config.root,
          clientEnv.config.build.outDir
        );

        const indexPath = path.join(clientDir, "index.html");
        const html = await readFile(indexPath, "utf-8");

        const assetsDir = path.join(clientDir, "assets");

        const extracted: { readonly file: string; readonly body: string }[] =
          [];

        const rewritten = rewriteInlineScripts(html, (attrs, body) => {
          const hash = createHash("sha256")
            .update(body)
            .digest("hex")
            .slice(0, 12);

          const file = `tsr-inline-${hash}.js`;
          extracted.push({ body, file });

          return `<script${attrs} src="/assets/${file}"></script>`;
        });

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
      if (this.environment.name !== "client") {
        return;
      }

      const stylesheet = Object.values(bundle).find(
        (output) =>
          output.type === "asset" && APP_STYLESHEET.test(output.fileName)
      );

      if (stylesheet?.type !== "asset") {
        this.error(
          `mailquilt-public-pages-stylesheet: could not find built stylesheet matching ${APP_STYLESHEET.source}`
        );
      }

      this.emitFile({
        fileName: PUBLIC_PAGES_STYLESHEET,
        source: stylesheet.source,
        type: "asset",
      });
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
      "^/abuse": DEV_API_URL,
      "^/api/": DEV_API_URL,
      "^/confirm": DEV_API_URL,
      "^/health$": DEV_API_URL,
      "^/images/": DEV_API_URL,
      "^/legal/": DEV_API_URL,
      "^/preferences": DEV_API_URL,
      "^/subscribe": DEV_API_URL,
      "^/t/": DEV_API_URL,
      "^/unsubscribe": DEV_API_URL,
    },
    strictPort: true,
  },
});

export default config;
