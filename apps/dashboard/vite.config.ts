import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { build as viteBuild, defineConfig } from "vite";
import type { Connect, Plugin } from "vite";

import { iconAlias } from "./icon-alias.ts";
import { rewriteInlineScripts } from "./inline-scripts.ts";

const DEV_API_URL = "http://localhost:3000";

const PUBLIC_PAGES_STYLESHEET = "public-pages.css";
const PUBLIC_PAGES_STYLESHEET_RE = /^\/public-pages(?:\.[a-f0-9]{12})?\.css$/u;

const PUBLIC_PAGES_SOURCE =
  "../../packages/api/src/public-pages/public-pages.css";

const PRECOMPRESS_MIN_BYTES = 1024;

const PRECOMPRESS_EXTENSIONS = new Set([".js", ".css", ".svg", ".json"]);

const BROTLI_BUILD_QUALITY = 9;

const GZIP_BUILD_LEVEL = 9;

const precompressDirectory = async (dir: string) => {
  let entries: readonly Dirent[];

  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  const tasks: Promise<void>[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      tasks.push(precompressDirectory(fullPath));
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const ext = path.extname(entry.name).toLowerCase();

    if (!PRECOMPRESS_EXTENSIONS.has(ext)) {
      continue;
    }

    tasks.push(
      (async () => {
        const raw = await readFile(fullPath);

        if (raw.byteLength < PRECOMPRESS_MIN_BYTES) {
          return;
        }

        const br = brotliCompressSync(raw, {
          params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_BUILD_QUALITY },
        });

        const gz = gzipSync(raw, { level: GZIP_BUILD_LEVEL });
        const writes: Promise<void>[] = [];

        if (br.byteLength < raw.byteLength) {
          writes.push(writeFile(`${fullPath}.br`, br));
        }

        if (gz.byteLength < raw.byteLength) {
          writes.push(writeFile(`${fullPath}.gz`, gz));
        }

        if (writes.length > 0) {
          await Promise.all(writes);
        }
      })()
    );
  }

  await Promise.all(tasks);
};

const precompressAssets = () =>
  ({
    buildApp: {
      handler: async (builder) => {
        const clientEnv = builder.environments.client;

        if (!clientEnv) {
          throw new Error(
            "mailquilt-precompress-assets: missing Vite client environment"
          );
        }

        const clientDir = path.resolve(
          builder.config.root,
          clientEnv.config.build.outDir
        );

        await precompressDirectory(path.join(clientDir, "assets"));
      },
      order: "post",
    },
    enforce: "post",
    name: "mailquilt-precompress-assets",
  }) satisfies Plugin;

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

// WARNING: pages the server renders, such as unsubscribe, link this minimal stylesheet under this fixed name (packages/api/src/public-pages/shell.ts); rename both together.
const publicPagesStylesheet = () =>
  ({
    buildApp: {
      handler: async (builder) => {
        const clientEnv = builder.environments.client;

        if (!clientEnv) {
          throw new Error(
            "mailquilt-public-pages-stylesheet: missing Vite client environment"
          );
        }

        const rootDir = builder.config.root;
        const clientDir = path.resolve(rootDir, clientEnv.config.build.outDir);

        const result = await viteBuild({
          build: {
            cssMinify: true,
            emptyOutDir: false,
            rollupOptions: {
              input: path.resolve(rootDir, PUBLIC_PAGES_SOURCE),
            },
            write: false,
          },
          configFile: false,
          logLevel: "silent",
          plugins: [tailwindcss()],
          root: rootDir,
        });

        const outputs = Array.isArray(result) ? result : [result];
        let cssSource: string | Uint8Array | undefined;

        for (const output of outputs) {
          if (!("output" in output)) {
            continue;
          }

          for (const chunk of output.output) {
            if (chunk.type === "asset" && chunk.fileName.endsWith(".css")) {
              cssSource = chunk.source;
              break;
            }
          }

          if (cssSource !== undefined) {
            break;
          }
        }

        if (cssSource === undefined) {
          throw new Error(
            `mailquilt-public-pages-stylesheet: failed to compile ${PUBLIC_PAGES_SOURCE}`
          );
        }

        await writeFile(
          path.join(clientDir, PUBLIC_PAGES_STYLESHEET),
          cssSource
        );
      },
      order: "post",
    },
    configureServer: (server) => {
      const servePublicStylesheet = async (
        response: Parameters<Connect.NextHandleFunction>[1],
        next: Connect.NextFunction
      ) => {
        try {
          const sourcePath = path.resolve(
            server.config.root,
            PUBLIC_PAGES_SOURCE
          );

          const result = await server.transformRequest(
            `/@fs/${sourcePath.replace(/^\/+/u, "")}?direct`
          );

          response.setHeader("Content-Type", "text/css");
          response.end(result?.code ?? "");
        } catch (error) {
          return next(error);
        }
      };

      server.middlewares.use((request, response, next) => {
        const pathname = (request.url ?? "").split("?", 1)[0] ?? "";

        if (!PUBLIC_PAGES_STYLESHEET_RE.test(pathname)) {
          next();

          return;
        }

        void servePublicStylesheet(response, next);
      });
    },
    enforce: "post",
    name: "mailquilt-public-pages-stylesheet",
  }) satisfies Plugin;

const config = defineConfig({
  resolve: { alias: [iconAlias] },
  plugins: [
    devtools(),
    tailwindcss(),
    tanstackStart({
      spa: { enabled: true, prerender: { outputPath: "/index" } },
    }),
    viteReact(),
    publicPagesStylesheet(),
    externalizeRuntimeInlineScripts(),
    precompressAssets(),
  ],
  server: {
    port: 3001,
    proxy: {
      "^/abuse": DEV_API_URL,
      "^/api/": DEV_API_URL,
      "^/archive": DEV_API_URL,
      "^/confirm": DEV_API_URL,
      "^/health$": DEV_API_URL,
      "^/images/": DEV_API_URL,
      "^/legal/": DEV_API_URL,
      "^/mcp": DEV_API_URL,
      "^/onboarding-unsubscribe": DEV_API_URL,
      "^/preferences": DEV_API_URL,
      "^/proof": DEV_API_URL,
      "^/public-signup-altcha\\.": DEV_API_URL,
      "^/public-signup-hcaptcha\\.": DEV_API_URL,
      "^/public-signup-typo\\.": DEV_API_URL,
      "^/reconfirm": DEV_API_URL,
      "^/report": DEV_API_URL,
      "^/subscribe": DEV_API_URL,
      "^/t/": DEV_API_URL,
      "^/unsubscribe": DEV_API_URL,
      "^/\\.well-known/": DEV_API_URL,
    },
    strictPort: true,
  },
});

export default config;
