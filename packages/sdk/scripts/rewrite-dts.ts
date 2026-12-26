import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const RELATIVE_TS_SPECIFIER =
  /(?<prefix>(?:from|import)\s*["'])(?<spec>\.\.?\/[^"']+?)\.ts(?<suffix>["'])/gu;

const DYNAMIC_TS_IMPORT =
  /(?<prefix>import\(\s*["'])(?<spec>\.\.?\/[^"']+?)\.ts(?<suffix>["']\s*\))/gu;

const REMAINING_RELATIVE_TS_SPECIFIER = /["']\.\.?\/[^"']+?\.ts["']/u;

/**
 * Rewrites relative `.ts` module specifiers in emitted `.d.ts` files to `.js`
 * so external npm TypeScript consumers without `allowImportingTsExtensions`
 * resolve declarations cleanly under `NodeNext` and `Bundler` resolution.
 * @public
 */
export const rewriteDtsSpecifiers = (content: string) =>
  content
    .replaceAll(RELATIVE_TS_SPECIFIER, "$<prefix>$<spec>.js$<suffix>")
    .replaceAll(DYNAMIC_TS_IMPORT, "$<prefix>$<spec>.js$<suffix>");

const collectDtsFiles = (dir: string) => {
  const files: string[] = [];

  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);

      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".d.ts")) {
        files.push(fullPath);
      }
    }
  };

  walk(dir);

  return files.toSorted();
};

/**
 * Rewrites every `.d.ts` file under `distDir` in place and verifies that zero
 * relative `.ts` import/export specifiers remain.
 * @public
 */
export const rewriteDtsDirectory = (distDir: string) => {
  const dtsFiles = collectDtsFiles(distDir);

  if (dtsFiles.length === 0) {
    throw new Error(`No .d.ts files found under ${distDir}.`);
  }

  for (const filePath of dtsFiles) {
    const original = readFileSync(filePath, "utf-8");
    const rewritten = rewriteDtsSpecifiers(original);

    if (REMAINING_RELATIVE_TS_SPECIFIER.test(rewritten)) {
      throw new Error(
        `Relative .ts specifier remained in declaration file: ${filePath}`
      );
    }

    if (rewritten !== original) {
      writeFileSync(filePath, rewritten, "utf-8");
    }
  }

  return dtsFiles.length;
};

if (import.meta.main) {
  const distDir = path.resolve(import.meta.dirname, "..", "dist");
  const count = rewriteDtsDirectory(distDir);

  process.stdout.write(
    `Rewrote relative .ts specifiers across ${String(count)} declaration files in ${distDir}.\n`
  );
}
