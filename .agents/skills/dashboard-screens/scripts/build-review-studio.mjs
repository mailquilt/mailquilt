import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

const escapeHtmlTitle = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const resolveBundledFont = (assetDir, localName, pkgPath) => {
  const localPath = assetDir ? path.join(assetDir, "fonts", localName) : "";

  if (localPath && fs.existsSync(localPath)) {
    return `data:font/woff2;base64,${fs.readFileSync(localPath).toString("base64")}`;
  }

  const candidatePaths = [
    path.join(REPO_ROOT, "apps/dashboard/node_modules", pkgPath),
    path.join(REPO_ROOT, "node_modules", pkgPath),
  ];

  try {
    candidatePaths.unshift(require.resolve(pkgPath, { paths: [path.join(REPO_ROOT, "apps/dashboard"), REPO_ROOT] }));
  } catch {
    // Fallback to direct paths below.
  }

  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      return `data:font/woff2;base64,${fs.readFileSync(candidate).toString("base64")}`;
    }
  }

  return "";
};

const parseImageFilename = (filename) => {
  const base = path.basename(filename, path.extname(filename));

  if (base.includes("__")) {
    const [screen, state = "default", viewport = "1440", theme = "light"] = base.split("__");

    return { screen, state, theme, viewport };
  }

  const match = base.match(/^(?<screen>.+)-(?<viewport>\d+(?:x\d+)?)-(?<theme>light|dark)$/iu);

  if (match?.groups) {
    return {
      screen: match.groups.screen,
      state: "default",
      theme: match.groups.theme.toLowerCase(),
      viewport: match.groups.viewport,
    };
  }

  return { screen: base, state: "default", theme: "light", viewport: "1440" };
};

const humanizeLabel = (value) =>
  value
    .replaceAll(/[-_]+/gu, " ")
    .replace(/^\w/u, (ch) => ch.toUpperCase());

const listPngOrWebpFiles = (dir) => {
  if (!fs.existsSync(dir)) {
    return [];
  }

  return fs
    .readdirSync(dir)
    .filter(
      (f) =>
        (f.endsWith(".png") || f.endsWith(".webp")) &&
        !f.endsWith("-matrix.png") &&
        !f.endsWith("-filmstrip.png") &&
        !/-\d{3}-\d+ms\.png$/u.test(f)
    )
    .sort();
};

const buildManifestFromShotsDir = (shotsDir) => {
  const screensById = new Map();

  for (const file of listPngOrWebpFiles(shotsDir)) {
    const parsed = parseImageFilename(file);

    if (!screensById.has(parsed.screen)) {
      screensById.set(parsed.screen, {
        captures: [],
        group: "Screens",
        id: parsed.screen,
        route: `/${parsed.screen}`,
        title: humanizeLabel(parsed.screen),
      });
    }

    screensById.get(parsed.screen).captures.push({
      audit: null,
      engine: "chromium",
      file,
      state: parsed.state,
      stateLabel: humanizeLabel(parsed.state),
      theme: parsed.theme,
      viewport: parsed.viewport,
      viewportLabel: parsed.viewport.includes("x") ? parsed.viewport.replace("x", "×") : `${parsed.viewport}px`,
    });
  }

  return {
    baseUrl: "",
    clsResults: [],
    focusResults: [],
    generatedAt: new Date().toISOString(),
    screens: [...screensById.values()],
    webkitResults: [],
    zoom200Results: [],
  };
};

const buildManifestFromCompareDirs = (beforeDir, afterDir) => {
  const screensById = new Map();

  const addDir = (dir, variant, variantLabel) => {
    for (const file of listPngOrWebpFiles(dir)) {
      const parsed = parseImageFilename(file);
      const absKey = path.resolve(dir, file);

      if (!screensById.has(parsed.screen)) {
        screensById.set(parsed.screen, {
          captures: [],
          group: "Before vs After",
          id: parsed.screen,
          route: `/${parsed.screen}`,
          title: humanizeLabel(parsed.screen),
        });
      }

      screensById.get(parsed.screen).captures.push({
        audit: null,
        engine: "chromium",
        file: absKey,
        state: parsed.state,
        stateLabel: humanizeLabel(parsed.state),
        theme: parsed.theme,
        variant,
        variantLabel,
        viewport: parsed.viewport,
        viewportLabel: parsed.viewport.includes("x") ? parsed.viewport.replace("x", "×") : `${parsed.viewport}px`,
      });
    }
  };

  addDir(beforeDir, "before", "Before");
  addDir(afterDir, "after", "After");

  return {
    baseUrl: "",
    clsResults: [],
    focusResults: [],
    generatedAt: new Date().toISOString(),
    screens: [...screensById.values()],
    webkitResults: [],
    zoom200Results: [],
  };
};

export const buildReviewStudio = ({
  manifest,
  assetDir = "",
  outFile,
  title = "Mailquilt UI Design Review Studio",
}) => {
  const normalizedManifest = {
    baseUrl: manifest.baseUrl ?? "",
    clsResults: manifest.clsResults ?? [],
    focusResults: manifest.focusResults ?? [],
    generatedAt: manifest.generatedAt ?? new Date().toISOString(),
    screens: manifest.screens ?? [],
    webkitResults: manifest.webkitResults ?? [],
    zoom200Results: manifest.zoom200Results ?? [],
  };

  const safeJson = JSON.stringify(normalizedManifest).replace(/<\/script>/giu, "<\\/script>");

  const spaceGroteskUri = resolveBundledFont(
    assetDir,
    "space-grotesk.woff2",
    "@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2"
  );
  const instrumentSansUri = resolveBundledFont(
    assetDir,
    "instrument-sans.woff2",
    "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2"
  );

  const imagesMap = {};

  for (const sc of normalizedManifest.screens) {
    for (const cap of sc.captures) {
      if (imagesMap[cap.file]) {
        continue;
      }

      const ext = path.extname(cap.file).toLowerCase();
      const base = path.basename(cap.file, ext);
      const webpPath = assetDir ? path.join(assetDir, "screenshots-webp", `${base}.webp`) : "";
      const directPath = path.isAbsolute(cap.file) ? cap.file : path.join(assetDir, cap.file);

      if (webpPath && fs.existsSync(webpPath)) {
        imagesMap[cap.file] = `data:image/webp;base64,${fs.readFileSync(webpPath).toString("base64")}`;
      } else if (fs.existsSync(directPath)) {
        const mime = ext === ".webp" ? "image/webp" : "image/png";
        imagesMap[cap.file] = `data:${mime};base64,${fs.readFileSync(directPath).toString("base64")}`;
      }
    }
  }

  const safeImagesJson = JSON.stringify(imagesMap).replace(/<\/script>/giu, "<\\/script>");
  const storageSlug = String(title)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "") || "default";

const html = `<!doctype html>
<html lang="en" data-studio-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtmlTitle(title)}</title>
  <style>
    @font-face {
      font-family: "Space Grotesk";
      src: url("${spaceGroteskUri}") format("woff2");
      font-weight: 300 700;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: "Instrument Sans";
      src: url("${instrumentSansUri}") format("woff2");
      font-weight: 400 700;
      font-style: normal;
      font-display: swap;
    }

    :root {
      --mq-frame: #111113;
      --mq-frame-elev: #1a1a1f;
      --mq-frame-hover: #222228;
      --mq-frame-line: rgba(255, 255, 255, 0.09);
      --mq-frame-text: #f4f4f5;
      --mq-frame-muted: #a1a1aa;
      --mq-accent: #ea580c;
      --mq-accent-soft: rgba(234, 88, 12, 0.12);
      --mq-ok: #16a34a;
      --mq-warn: #d97706;
      --mq-danger: #dc2626;
      --mq-canvas: #ffffff;
      --mq-surface: #f7f7f8;
      --mq-elevated: #ffffff;
      --mq-line: #e4e4e7;
      --mq-line-strong: #d4d4d8;
      --mq-ink: #111113;
      --mq-body: #3f3f46;
      --mq-subtle: #666670;
      --mq-stage-bg: #f1f1f3;
      --mq-shadow: 0 1px 2px rgba(17, 17, 19, 0.06), 0 8px 24px rgba(17, 17, 19, 0.07);
      --font-display: "Space Grotesk", -apple-system, BlinkMacSystemFont, sans-serif;
      --font-sans: "Instrument Sans", -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    html[data-studio-theme="dark"] {
      --mq-canvas: #18181b;
      --mq-surface: #202024;
      --mq-elevated: #222227;
      --mq-line: rgba(255, 255, 255, 0.1);
      --mq-line-strong: rgba(255, 255, 255, 0.18);
      --mq-ink: #f4f4f5;
      --mq-body: #d4d4d8;
      --mq-subtle: #a1a1aa;
      --mq-stage-bg: #121215;
      --mq-shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 12px 28px rgba(0, 0, 0, 0.45);
    }

    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      background: var(--mq-frame);
      color: var(--mq-ink);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }

    button, input, select, textarea {
      font-family: inherit;
      font-size: inherit;
      color: inherit;
    }

    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
      outline: 2px solid var(--mq-accent);
      outline-offset: 2px;
    }

    /* Shell layout: Ink frame + 8px seam into studio sheet */
    .studio-shell {
      display: grid;
      grid-template-columns: 272px minmax(0, 1fr);
      height: 100vh;
      padding: 8px 8px 8px 0;
      background: var(--mq-frame);
      overflow: hidden;
    }

    /* Sidebar */
    .sidebar {
      display: flex;
      flex-direction: column;
      background: var(--mq-frame);
      color: var(--mq-frame-text);
      height: 100%;
      overflow: hidden;
      padding: 10px 12px 12px;
      gap: 10px;
    }

    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 2px 4px;
      gap: 8px;
    }
    .brand-mark {
      display: flex;
      align-items: center;
      gap: 9px;
      font-family: var(--font-display);
      font-weight: 600;
      font-size: 15px;
      letter-spacing: -0.01em;
    }
    .brand-quilt {
      display: grid;
      grid-template-columns: 8px 8px;
      grid-template-rows: 8px 8px;
      gap: 2px;
    }
    .brand-quilt span {
      display: block;
      width: 8px;
      height: 8px;
      border-radius: 1.5px;
      background: #ffffff;
    }
    .brand-quilt span:nth-child(2) {
      background: var(--mq-accent);
      transform: translate(1.5px, -1.5px);
    }
    .brand-tag {
      font-size: 11px;
      font-weight: 500;
      color: var(--mq-frame-muted);
      background: var(--mq-frame-elev);
      border: 1px solid var(--mq-frame-line);
      border-radius: 4px;
      padding: 2px 6px;
    }

    .progress-box {
      background: var(--mq-frame-elev);
      border: 1px solid var(--mq-frame-line);
      border-radius: 8px;
      padding: 10px 11px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .progress-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      font-size: 12px;
    }
    .progress-count {
      font-family: var(--font-display);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: #ffffff;
    }
    .progress-sub {
      color: var(--mq-frame-muted);
      font-variant-numeric: tabular-nums;
    }
    .progress-bar {
      height: 5px;
      border-radius: 2px;
      background: rgba(255, 255, 255, 0.1);
      overflow: hidden;
      display: flex;
    }
    .progress-seg-ok { background: var(--mq-ok); height: 100%; }
    .progress-seg-fb { background: var(--mq-accent); height: 100%; }

    .search-input {
      width: 100%;
      background: var(--mq-frame-elev);
      border: 1px solid var(--mq-frame-line);
      border-radius: 6px;
      padding: 7px 10px;
      color: #ffffff;
      font-size: 13px;
    }
    .search-input::placeholder { color: #71717a; }

    .filter-row {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .filter-chip {
      border: 1px solid var(--mq-frame-line);
      background: transparent;
      color: var(--mq-frame-muted);
      border-radius: 4px;
      padding: 3px 7px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .filter-chip:hover { color: #ffffff; background: var(--mq-frame-hover); }
    .filter-chip[aria-pressed="true"] {
      background: #ffffff;
      color: #111113;
      border-color: #ffffff;
    }

    .nav-scroll {
      flex: 1;
      overflow-y: auto;
      padding-right: 2px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nav-group-label {
      font-size: 11px;
      font-weight: 500;
      color: #71717a;
      padding: 0 8px 4px;
    }
    .nav-list {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .nav-item {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      text-align: left;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 6px;
      padding: 6px 8px;
      color: #d4d4d8;
      font-size: 13px;
      cursor: pointer;
    }
    .nav-item:hover { background: var(--mq-frame-hover); color: #ffffff; }
    .nav-item[aria-current="page"] {
      background: var(--mq-frame-hover);
      border-color: rgba(255, 255, 255, 0.14);
      color: #ffffff;
      font-weight: 500;
    }
    .nav-title {
      flex: 1;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nav-badges {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .nav-count {
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: #71717a;
    }
    .nav-pin-badge {
      font-size: 11px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      background: var(--mq-accent);
      color: #ffffff;
      border-radius: 3px;
      padding: 0 5px;
      line-height: 17px;
    }
    .nav-warn-dot {
      width: 6px;
      height: 6px;
      border-radius: 1px;
      background: var(--mq-warn);
    }

    /* 12px Quilt status block */
    .qblock {
      display: inline-block;
      width: 11px;
      height: 11px;
      border-radius: 2px;
      flex-shrink: 0;
    }
    .qblock-slot {
      border: 1.5px dashed #52525b;
      background: transparent;
    }
    .qblock-approved { background: var(--mq-ok); }
    .qblock-changes { background: var(--mq-accent); }
    .qblock-warn { background: var(--mq-warn); }
    .qblock-danger { background: var(--mq-danger); }
    .qblock-ink { background: var(--mq-ink); }

    .sidebar-footer {
      border-top: 1px solid var(--mq-frame-line);
      padding-top: 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .btn-export-primary {
      width: 100%;
      background: var(--mq-accent);
      color: #ffffff;
      border: 0;
      border-radius: 6px;
      padding: 8px 10px;
      font-weight: 500;
      font-size: 13px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .btn-export-primary:hover { filter: brightness(1.08); }
    .sidebar-footer-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }
    .btn-frame-ghost {
      background: var(--mq-frame-elev);
      color: #d4d4d8;
      border: 1px solid var(--mq-frame-line);
      border-radius: 6px;
      padding: 6px 8px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .btn-frame-ghost:hover { background: var(--mq-frame-hover); color: #ffffff; }

    /* Main studio sheet */
    .studio-sheet {
      background: var(--mq-canvas);
      border-radius: 14px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      min-width: 0;
    }

    /* Top bar */
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 18px;
      border-bottom: 1px solid var(--mq-line);
      flex-wrap: wrap;
    }
    .topbar-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .mobile-menu-btn {
      display: none;
      border: 1px solid var(--mq-line);
      background: var(--mq-elevated);
      border-radius: 6px;
      padding: 5px 9px;
      font-size: 13px;
      cursor: pointer;
    }
    .screen-heading {
      display: flex;
      align-items: baseline;
      gap: 8px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .screen-title {
      margin: 0;
      font-family: var(--font-display);
      font-size: 18px;
      font-weight: 600;
      color: var(--mq-ink);
      letter-spacing: -0.015em;
    }
    .screen-route {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--mq-subtle);
      background: var(--mq-surface);
      border: 1px solid var(--mq-line);
      border-radius: 4px;
      padding: 1px 6px;
    }
    .topbar-right {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .btn {
      border: 1px solid var(--mq-line-strong);
      background: var(--mq-elevated);
      color: var(--mq-ink);
      border-radius: 6px;
      padding: 5px 10px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 30px;
    }
    .btn:hover { background: var(--mq-surface); }
    .btn-approve[aria-pressed="true"] {
      background: var(--mq-ok);
      border-color: var(--mq-ok);
      color: #ffffff;
    }
    .btn-changes[aria-pressed="true"] {
      background: var(--mq-accent);
      border-color: var(--mq-accent);
      color: #ffffff;
    }
    .btn-ink {
      background: var(--mq-ink);
      border-color: var(--mq-ink);
      color: var(--mq-canvas);
    }
    .btn-ink:hover { opacity: 0.9; background: var(--mq-ink); }

    /* Control strip */
    .control-strip {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 9px 18px;
      border-bottom: 1px solid var(--mq-line);
      background: var(--mq-surface);
      flex-wrap: wrap;
    }
    .ctrl-group {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
    }
    .ctrl-label {
      font-size: 12px;
      color: var(--mq-subtle);
      font-weight: 500;
      margin-right: 2px;
    }
    .ctrl-select {
      border: 1px solid var(--mq-line-strong);
      background: var(--mq-elevated);
      color: var(--mq-ink);
      border-radius: 5px;
      padding: 4px 8px;
      font-size: 13px;
      min-height: 28px;
      max-width: 310px;
    }
    .seg-group {
      display: inline-flex;
      border: 1px solid var(--mq-line-strong);
      border-radius: 5px;
      overflow: hidden;
      background: var(--mq-elevated);
    }
    .seg-btn {
      border: 0;
      border-right: 1px solid var(--mq-line);
      background: transparent;
      color: var(--mq-body);
      padding: 4px 9px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      min-height: 26px;
    }
    .seg-btn:last-child { border-right: 0; }
    .seg-btn:hover { background: var(--mq-surface); color: var(--mq-ink); }
    .seg-btn[aria-pressed="true"] {
      background: var(--mq-ink);
      color: var(--mq-canvas);
    }
    .seg-btn.stress-chip[aria-pressed="false"] {
      color: var(--mq-accent);
    }

    /* Workspace split: Stage + Right Inspector Drawer */
    .workspace {
      flex: 1;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 336px;
      overflow: hidden;
    }

    /* Stage */
    .stage-wrap {
      background: var(--mq-stage-bg);
      overflow: auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      position: relative;
    }
    .stage-hint {
      width: 100%;
      max-width: 1280px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12px;
      color: var(--mq-subtle);
      flex-wrap: wrap;
    }
    .stage-hint-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--mq-elevated);
      border: 1px solid var(--mq-line);
      border-radius: 4px;
      padding: 3px 8px;
      color: var(--mq-body);
    }
    .pin-cursor-dot {
      width: 8px;
      height: 8px;
      border-radius: 2px;
      background: var(--mq-accent);
    }

    .compare-grid {
      width: 100%;
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 20px;
      align-items: start;
      justify-items: center;
    }
    .compare-grid.is-compare {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: start;
    }

    .shot-card {
      background: var(--mq-elevated);
      border: 1px solid var(--mq-line-strong);
      border-radius: 10px;
      box-shadow: var(--mq-shadow);
      overflow: visible;
      max-width: 100%;
    }
    .shot-card-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 11px;
      border-bottom: 1px solid var(--mq-line);
      font-size: 12px;
      color: var(--mq-subtle);
      background: var(--mq-surface);
      border-radius: 10px 10px 0 0;
    }
    .shot-card-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .meta-chip {
      font-family: var(--font-mono);
      font-size: 11px;
      background: var(--mq-elevated);
      border: 1px solid var(--mq-line);
      border-radius: 4px;
      padding: 1px 6px;
      color: var(--mq-body);
    }
    .meta-chip-stress {
      border-color: rgba(234, 88, 12, 0.35);
      color: var(--mq-accent);
      background: var(--mq-accent-soft);
      font-family: var(--font-sans);
      font-weight: 500;
    }
    .meta-chip-webkit {
      border-color: rgba(37, 99, 235, 0.35);
      color: #2563eb;
      font-family: var(--font-sans);
      font-weight: 500;
    }
    html[data-studio-theme="dark"] .meta-chip-webkit { color: #60a5fa; }

    .shot-stage {
      position: relative;
      display: inline-block;
      line-height: 0;
      cursor: crosshair;
      max-width: 100%;
      border-radius: 0 0 10px 10px;
    }
    .shot-stage.zoom-actual {
      max-width: none;
    }
    .shot-stage img {
      display: block;
      max-width: 100%;
      height: auto;
      border-radius: 0 0 10px 10px;
      user-select: none;
      -webkit-user-drag: none;
    }
    .shot-stage.zoom-actual img {
      max-width: none;
    }

    /* Spatial Pin Markers */
    .pin-marker {
      position: absolute;
      transform: translate(-50%, -50%);
      width: 24px;
      height: 24px;
      border-radius: 4px;
      background: var(--mq-accent);
      color: #ffffff;
      border: 2px solid #ffffff;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
      font-family: var(--font-display);
      font-size: 12px;
      font-weight: 700;
      line-height: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      z-index: 10;
      transition: transform 120ms ease;
    }
    .pin-marker:hover, .pin-marker.is-active {
      transform: translate(-50%, -50%) scale(1.18);
      z-index: 20;
      background: #111113;
      border-color: var(--mq-accent);
    }
    .pin-marker.sev-Blocker { background: var(--mq-danger); }
    .pin-marker.sev-Copy { background: #2563eb; }
    .pin-marker.sev-Question { background: #7c3aed; }

    /* Pin composer popover */
    .pin-popover {
      position: fixed;
      z-index: 60;
      width: 312px;
      background: var(--mq-elevated);
      border: 1px solid var(--mq-line-strong);
      border-radius: 10px;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.25);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
      line-height: 1.4;
    }
    .pin-pop-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      font-weight: 600;
      color: var(--mq-ink);
    }
    .pin-pop-coords {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--mq-subtle);
      font-weight: 400;
    }
    .pin-pop-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }
    .pin-pop-field label {
      display: block;
      font-size: 11px;
      color: var(--mq-subtle);
      margin-bottom: 3px;
    }
    .pin-pop-field select, .pin-pop-textarea {
      width: 100%;
      border: 1px solid var(--mq-line-strong);
      background: var(--mq-canvas);
      color: var(--mq-ink);
      border-radius: 5px;
      padding: 5px 7px;
      font-size: 12.5px;
    }
    .pin-pop-textarea {
      min-height: 76px;
      resize: vertical;
      line-height: 1.45;
    }
    .pin-pop-actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }

    /* Right Inspector Drawer */
    .inspector {
      border-left: 1px solid var(--mq-line);
      background: var(--mq-canvas);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .inspector-tabs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      border-bottom: 1px solid var(--mq-line);
      background: var(--mq-surface);
    }
    .inspector-tab {
      border: 0;
      border-bottom: 2px solid transparent;
      background: transparent;
      padding: 10px 12px;
      font-size: 13px;
      font-weight: 500;
      color: var(--mq-subtle);
      cursor: pointer;
    }
    .inspector-tab[aria-selected="true"] {
      color: var(--mq-ink);
      border-bottom-color: var(--mq-ink);
      background: var(--mq-canvas);
    }
    .inspector-body {
      flex: 1;
      overflow-y: auto;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .section-heading {
      font-size: 12px;
      font-weight: 600;
      color: var(--mq-ink);
      margin: 0 0 6px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .feedback-card {
      border: 1px solid var(--mq-line);
      border-radius: 8px;
      padding: 10px;
      background: var(--mq-surface);
      display: flex;
      flex-direction: column;
      gap: 6px;
      cursor: pointer;
    }
    .feedback-card:hover { border-color: var(--mq-line-strong); }
    .feedback-card-top {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      flex-wrap: wrap;
    }
    .pin-num-chip {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 20px;
      border-radius: 4px;
      background: var(--mq-accent);
      color: #ffffff;
      font-family: var(--font-display);
      font-weight: 600;
      font-size: 11px;
      padding: 0 5px;
    }
    .sev-chip {
      font-size: 11px;
      font-weight: 500;
      border-radius: 4px;
      padding: 1px 6px;
      border: 1px solid var(--mq-line-strong);
      background: var(--mq-elevated);
    }
    .sev-chip-Blocker { border-color: rgba(220, 38, 38, 0.4); color: var(--mq-danger); }
    .sev-chip-Polish { border-color: rgba(234, 88, 12, 0.4); color: var(--mq-accent); }
    .feedback-note {
      margin: 0;
      font-size: 13px;
      color: var(--mq-ink);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .feedback-meta {
      font-size: 11px;
      color: var(--mq-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .link-danger {
      border: 0;
      background: transparent;
      color: var(--mq-danger);
      font-size: 11px;
      cursor: pointer;
      padding: 2px 4px;
    }

    .audit-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .audit-metric {
      border: 1px solid var(--mq-line);
      border-radius: 7px;
      padding: 8px 10px;
      background: var(--mq-surface);
    }
    .audit-metric-label {
      font-size: 11px;
      color: var(--mq-subtle);
    }
    .audit-metric-val {
      font-family: var(--font-display);
      font-size: 16px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      margin-top: 2px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .audit-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .audit-list li {
      border: 1px solid var(--mq-line);
      border-radius: 6px;
      padding: 7px 9px;
      font-size: 12px;
      background: var(--mq-surface);
      word-break: break-word;
    }
    .audit-list code {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--mq-subtle);
    }

    .empty-box {
      border: 1px dashed var(--mq-line-strong);
      border-radius: 8px;
      padding: 16px 12px;
      text-align: center;
      color: var(--mq-subtle);
      font-size: 12.5px;
    }

    /* Modal */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(17, 17, 19, 0.65);
      z-index: 80;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .modal-card {
      width: 100%;
      max-width: 780px;
      max-height: 86vh;
      background: var(--mq-canvas);
      border: 1px solid var(--mq-line-strong);
      border-radius: 12px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .modal-head {
      padding: 14px 18px;
      border-bottom: 1px solid var(--mq-line);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .modal-head h2 {
      margin: 0;
      font-family: var(--font-display);
      font-size: 16px;
      font-weight: 600;
    }
    .modal-body {
      padding: 16px 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .export-textarea {
      width: 100%;
      min-height: 320px;
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 1.5;
      background: var(--mq-surface);
      color: var(--mq-ink);
      border: 1px solid var(--mq-line-strong);
      border-radius: 8px;
      padding: 12px;
      resize: vertical;
    }
    .modal-foot {
      padding: 12px 18px;
      border-top: 1px solid var(--mq-line);
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }

    .toast {
      position: fixed;
      bottom: 18px;
      left: 50%;
      transform: translateX(-50%);
      background: #111113;
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 8px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 500;
      z-index: 100;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }

    .hidden { display: none !important; }

    @media (max-width: 1120px) {
      .workspace { grid-template-columns: minmax(0, 1fr); }
      .inspector {
        border-left: 0;
        border-top: 1px solid var(--mq-line);
        max-height: 320px;
      }
      .compare-grid.is-compare { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 820px) {
      .studio-shell {
        grid-template-columns: minmax(0, 1fr);
        padding: 0;
      }
      .studio-sheet { border-radius: 0; }
      .mobile-menu-btn { display: inline-flex; }
      .sidebar {
        position: fixed;
        inset: 0 auto 0 0;
        width: 280px;
        z-index: 70;
        transform: translateX(-100%);
        transition: transform 160ms ease;
        box-shadow: 8px 0 30px rgba(0, 0, 0, 0.45);
      }
      .sidebar.is-open { transform: translateX(0); }
    }
  </style>
</head>
<body>
  <div class="studio-shell">
    <aside class="sidebar" id="sidebar" aria-label="Screen directory">
      <div class="brand-row">
        <div class="brand-mark">
          <span class="brand-quilt" aria-hidden="true"><span></span><span></span><span></span><span></span></span>
          <span>mailquilt</span>
        </div>
        <span class="brand-tag">UI Review</span>
      </div>

      <div class="progress-box">
        <div class="progress-head">
          <span class="progress-count" id="progressText">0 / 0 reviewed</span>
          <span class="progress-sub" id="pinCountText">0 pins</span>
        </div>
        <div class="progress-bar" aria-hidden="true">
          <div class="progress-seg-ok" id="progOk" style="width:0%"></div>
          <div class="progress-seg-fb" id="progFb" style="width:0%"></div>
        </div>
      </div>

      <input class="search-input" id="searchInput" type="search" placeholder="Filter screens, routes, states..." aria-label="Filter screens" />

      <div class="filter-row" role="group" aria-label="Screen filters">
        <button class="filter-chip" data-filter="all" aria-pressed="true">All</button>
        <button class="filter-chip" data-filter="stress" aria-pressed="false">Stress</button>
        <button class="filter-chip" data-filter="findings" aria-pressed="false">Audit flags</button>
        <button class="filter-chip" data-filter="feedback" aria-pressed="false">Feedback</button>
        <button class="filter-chip" data-filter="unreviewed" aria-pressed="false">Unreviewed</button>
      </div>

      <nav class="nav-scroll" id="navList"></nav>

      <div class="sidebar-footer">
        <button class="btn-export-primary" id="btnCopyExport">Copy feedback Markdown</button>
        <div class="sidebar-footer-row">
          <button class="btn-frame-ghost" id="btnGlobalAudit">Global audit</button>
          <button class="btn-frame-ghost" id="btnStudioTheme">Dark studio</button>
        </div>
      </div>
    </aside>

    <main class="studio-sheet">
      <header class="topbar">
        <div class="topbar-left">
          <button class="mobile-menu-btn" id="btnMobileMenu" type="button">Screens</button>
          <div class="screen-heading">
            <h1 class="screen-title" id="screenTitle">Loading...</h1>
            <code class="screen-route" id="screenRoute">/</code>
          </div>
        </div>
        <div class="topbar-right">
          <button class="btn" id="btnPrev" type="button" title="Previous screen (K)">Prev</button>
          <button class="btn" id="btnNext" type="button" title="Next screen (J)">Next</button>
          <button class="btn btn-approve" id="btnApprove" type="button" aria-pressed="false">Approve</button>
          <button class="btn btn-changes" id="btnChanges" type="button" aria-pressed="false">Needs changes</button>
        </div>
      </header>

      <div class="control-strip">
        <div class="ctrl-group">
          <label class="ctrl-label" for="stateSelect">State</label>
          <select class="ctrl-select" id="stateSelect"></select>
        </div>

        <div class="ctrl-group">
          <span class="ctrl-label">Viewport</span>
          <div class="seg-group" id="viewportGroup" role="group" aria-label="Viewport"></div>
        </div>

        <div class="ctrl-group">
          <span class="ctrl-label">Theme</span>
          <div class="seg-group" id="themeGroup" role="group" aria-label="Captured theme"></div>
        </div>

        <div class="ctrl-group">
          <span class="ctrl-label">View</span>
          <div class="seg-group" role="group" aria-label="Compare mode">
            <button class="seg-btn" id="btnModeBeforeAfter" aria-pressed="false" type="button" style="display:none;">Before / After</button>
            <button class="seg-btn" id="btnModeSingle" aria-pressed="true" type="button">Single</button>
            <button class="seg-btn" id="btnModeLightDark" aria-pressed="false" type="button">Light / Dark</button>
            <button class="seg-btn" id="btnModeDeskPhone" aria-pressed="false" type="button">Desktop / Phone</button>
          </div>
        </div>

        <div class="ctrl-group">
          <div class="seg-group" role="group" aria-label="Zoom">
            <button class="seg-btn" id="btnZoomFit" aria-pressed="true" type="button">Fit</button>
            <button class="seg-btn" id="btnZoomActual" aria-pressed="false" type="button">100%</button>
          </div>
        </div>
      </div>

      <div class="workspace">
        <section class="stage-wrap" id="stageWrap" aria-label="Screenshot stage">
          <div class="stage-hint">
            <span class="stage-hint-pill"><span class="pin-cursor-dot"></span>Click anywhere on a screenshot to pin feedback at that exact spot</span>
            <span id="captureSummaryText"></span>
          </div>
          <div class="compare-grid" id="compareGrid"></div>
        </section>

        <aside class="inspector" aria-label="Feedback and automated audit">
          <div class="inspector-tabs" role="tablist">
            <button class="inspector-tab" id="tabFeedback" role="tab" aria-selected="true" type="button">Feedback</button>
            <button class="inspector-tab" id="tabAudit" role="tab" aria-selected="false" type="button">Automated audit</button>
          </div>
          <div class="inspector-body" id="inspectorBody"></div>
        </aside>
      </div>
    </main>
  </div>

  <!-- Pin Composer Popover -->
  <div class="pin-popover hidden" id="pinPopover" role="dialog" aria-label="Pin feedback">
    <div class="pin-pop-head">
      <span id="pinPopTitle">New pin</span>
      <span class="pin-pop-coords" id="pinPopCoords">0%, 0%</span>
    </div>
    <div class="pin-pop-grid">
      <div class="pin-pop-field">
        <label for="pinSeverity">Severity</label>
        <select id="pinSeverity">
          <option value="Blocker">Blocker</option>
          <option value="Polish" selected>Polish</option>
          <option value="Copy">Copy</option>
          <option value="Question">Question</option>
        </select>
      </div>
      <div class="pin-pop-field">
        <label for="pinCategory">Area</label>
        <select id="pinCategory">
          <option value="Hierarchy">Hierarchy</option>
          <option value="Typography">Typography</option>
          <option value="Spacing" selected>Spacing</option>
          <option value="Contrast">Contrast</option>
          <option value="Responsive">Responsive</option>
          <option value="AI-slop">AI-slop</option>
          <option value="Copy">Copy</option>
          <option value="State">State</option>
        </select>
      </div>
    </div>
    <textarea class="pin-pop-textarea" id="pinNote" placeholder="Describe what looks off or what should change here..."></textarea>
    <div class="pin-pop-actions">
      <button class="link-danger hidden" id="btnPinDelete" type="button">Delete pin</button>
      <div style="display:flex;gap:6px;margin-left:auto;">
        <button class="btn" id="btnPinCancel" type="button">Cancel</button>
        <button class="btn btn-ink" id="btnPinSave" type="button">Save pin</button>
      </div>
    </div>
  </div>

  <!-- Export / Global Audit Modal -->
  <div class="modal-backdrop hidden" id="modalBackdrop" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div class="modal-head">
        <h2 id="modalTitle">Export feedback</h2>
        <button class="btn" id="btnModalClose" type="button">Close</button>
      </div>
      <div class="modal-body" id="modalBody"></div>
      <div class="modal-foot" id="modalFoot"></div>
    </div>
  </div>

  <div class="toast hidden" id="toast" role="status" aria-live="polite"></div>

  <script id="mq-manifest" type="application/json">${safeJson}</script>
  <script id="mq-images" type="application/json">${safeImagesJson}</script>
  <script>
    (() => {
      const STORAGE_KEY = "mailquilt-ui-review-studio-v1:${storageSlug}";
      const MANIFEST = JSON.parse(document.getElementById("mq-manifest").textContent);
      const IMAGES = JSON.parse(document.getElementById("mq-images").textContent);

      const hasBeforeAfterVariants = MANIFEST.screens.some(
        (sc) => sc.captures.some((c) => c.variant === "before") && sc.captures.some((c) => c.variant === "after")
      );

      const loadStore = () => {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) return JSON.parse(raw);
        } catch {}
        return { verdicts: {}, pins: [], notes: {}, studioTheme: "light" };
      };
      const store = loadStore();
      const saveStore = () => {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch {}
      };

      const state = {
        screenId: MANIFEST.screens[0]?.id || "",
        stateId: "",
        viewport: "",
        theme: "light",
        compareMode: hasBeforeAfterVariants ? "before-after" : "single", // before-after | single | light-dark | desk-phone
        zoom: "fit", // fit | actual
        filter: "all",
        query: "",
        inspectorTab: "feedback", // feedback | audit
        activePinId: null,
        draftPin: null,
      };

      const el = (id) => document.getElementById(id);
      const esc = (s) => String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

      let toastTimer = null;
      const showToast = (msg) => {
        const t = el("toast");
        t.textContent = msg;
        t.classList.remove("hidden");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.add("hidden"), 2400);
      };

      const screenHasAuditFlag = (sc) =>
        sc.captures.some((c) => {
          if (c.verifiedInFrame === false) return true;
          if ((c.interactionIssues?.length ?? 0) > 0) return true;
          if (!c.audit) return false;
          return (
            (c.audit.overflowPx ?? 0) > 0 ||
            (c.audit.overlayOverflows?.length ?? 0) > 0 ||
            (c.audit.contrastIssues?.length ?? 0) > 0 ||
            (c.audit.smallInputs?.length ?? 0) > 0 ||
            (c.audit.heightMismatches?.length ?? 0) > 0 ||
            (c.audit.iconRowMisalignments?.length ?? 0) > 0 ||
            (c.audit.dualBorders?.length ?? 0) > 0 ||
            (c.audit.pillBadges?.length ?? 0) > 0 ||
            (c.audit.slopSignals?.length ?? 0) > 0
          );
        });

      const screenHasStress = (sc) =>
        Boolean(sc.isStress) || sc.captures.some((c) => c.isStress);

      const pinsForScreen = (screenId) =>
        store.pins.filter((p) => p.screenId === screenId);

      const getScreen = (id = state.screenId) =>
        MANIFEST.screens.find((s) => s.id === id) || MANIFEST.screens[0];

      const getFilteredScreens = () => {
        const q = state.query.trim().toLowerCase();
        return MANIFEST.screens.filter((sc) => {
          if (state.filter === "stress" && !screenHasStress(sc)) return false;
          if (state.filter === "findings" && !screenHasAuditFlag(sc)) return false;
          if (state.filter === "feedback" && pinsForScreen(sc.id).length === 0 && !(store.notes[sc.id] || "").trim()) return false;
          if (state.filter === "unreviewed" && store.verdicts[sc.id]) return false;
          if (q) {
            const hay = (
              sc.title + " " + sc.route + " " + sc.group + " " +
              sc.captures.map((c) => c.stateLabel + " " + c.viewportLabel).join(" ")
            ).toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
      };

      const resolveCapture = (sc, desiredState, desiredVp, desiredTheme) => {
        const states = [...new Set(sc.captures.map((c) => c.state))];
        const st = states.includes(desiredState) ? desiredState : states[0];
        const byState = sc.captures.filter((c) => c.state === st);
        const vps = [...new Set(byState.map((c) => c.viewport))];
        const vp = vps.includes(desiredVp) ? desiredVp : (vps.includes("1440") ? "1440" : vps[0]);
        const byVp = byState.filter((c) => c.viewport === vp);
        const themes = [...new Set(byVp.map((c) => c.theme))];
        const th = themes.includes(desiredTheme) ? desiredTheme : themes[0];
        const cap = byVp.find((c) => c.theme === th) || byState[0];
        return { st, vp, th, cap, states, byState, vps, themes };
      };

      const applyStudioTheme = () => {
        const t = store.studioTheme === "dark" ? "dark" : "light";
        document.documentElement.setAttribute("data-studio-theme", t);
        el("btnStudioTheme").textContent = t === "dark" ? "Light studio" : "Dark studio";
      };

      const renderProgress = () => {
        const total = MANIFEST.screens.length;
        const approved = MANIFEST.screens.filter((s) => store.verdicts[s.id] === "approved").length;
        const changes = MANIFEST.screens.filter((s) => store.verdicts[s.id] === "changes").length;
        el("progressText").textContent = (approved + changes) + " / " + total + " reviewed";
        el("pinCountText").textContent = store.pins.length + (store.pins.length === 1 ? " pin" : " pins");
        el("progOk").style.width = total ? ((approved / total) * 100) + "%" : "0%";
        el("progFb").style.width = total ? ((changes / total) * 100) + "%" : "0%";
      };

      const renderSidebar = () => {
        const screens = getFilteredScreens();
        const groups = new Map();
        for (const sc of screens) {
          if (!groups.has(sc.group)) groups.set(sc.group, []);
          groups.get(sc.group).push(sc);
        }
        const nav = el("navList");
        if (screens.length === 0) {
          nav.innerHTML = '<div style="padding:14px 8px;color:#71717a;font-size:12.5px;">No screens match this filter.</div>';
          return;
        }
        let html = "";
        for (const [group, items] of groups.entries()) {
          html += '<div><div class="nav-group-label">' + esc(group) + '</div><div class="nav-list">';
          for (const sc of items) {
            const v = store.verdicts[sc.id];
            const pins = pinsForScreen(sc.id).length;
            const flag = screenHasAuditFlag(sc);
            let qcls = "qblock-slot";
            if (v === "approved") qcls = "qblock-approved";
            else if (v === "changes" || pins > 0) qcls = "qblock-changes";
            html +=
              '<button class="nav-item" type="button" data-screen="' + esc(sc.id) + '"' +
              (sc.id === state.screenId ? ' aria-current="page"' : '') + '>' +
              '<span class="qblock ' + qcls + '" aria-hidden="true"></span>' +
              '<span class="nav-title">' + esc(sc.title) + '</span>' +
              '<span class="nav-badges">' +
              (flag ? '<span class="nav-warn-dot" title="Automated audit flag"></span>' : '') +
              (pins > 0 ? '<span class="nav-pin-badge">' + pins + '</span>' : '<span class="nav-count">' + sc.captures.length + '</span>') +
              '</span></button>';
          }
          html += '</div></div>';
        }
        nav.innerHTML = html;
        nav.querySelectorAll(".nav-item").forEach((btn) => {
          btn.addEventListener("click", () => {
            selectScreen(btn.dataset.screen);
            el("sidebar").classList.remove("is-open");
          });
        });
      };

      const selectScreen = (id, opts = {}) => {
        state.screenId = id;
        const sc = getScreen(id);
        const r = resolveCapture(sc, opts.stateId || state.stateId, opts.viewport || state.viewport, opts.theme || state.theme);
        state.stateId = r.st;
        state.viewport = r.vp;
        state.theme = r.th;
        closePinPopover();
        renderAll();
      };

      const buildShotCard = (sc, cap, labelSuffix = "") => {
        const pins = store.pins.filter(
          (p) => p.screenId === sc.id && p.file === cap.file
        );
        const card = document.createElement("div");
        card.className = "shot-card";

        const bar = document.createElement("div");
        bar.className = "shot-card-bar";
        const variantPrefix = cap.variantLabel ? '<span class="meta-chip">' + esc(cap.variantLabel) + '</span>' : '';
        const overflowBadge = cap.audit
          ? (cap.audit.overflowPx > 0 ? ('Overflow +' + cap.audit.overflowPx + 'px') : '0px overflow')
          : 'No audit';
        const verifiedBadge =
          cap.verifiedInFrame === true
            ? '<span class="meta-chip">✓ Verified in frame</span>'
            : cap.verifiedInFrame === false
              ? '<span class="meta-chip meta-chip-stress">✗ Target not in frame</span>'
              : '';
        bar.innerHTML =
          '<div class="shot-card-meta">' +
          variantPrefix +
          '<strong>' + esc(cap.stateLabel) + (labelSuffix ? ' ' + esc(labelSuffix) : '') + '</strong>' +
          '<span class="meta-chip">' + esc(cap.viewportLabel) + '</span>' +
          '<span class="meta-chip">' + esc(cap.theme) + '</span>' +
          (cap.engine === "webkit" ? '<span class="meta-chip meta-chip-webkit">WebKit</span>' : '') +
          (cap.isStress ? '<span class="meta-chip meta-chip-stress">Stress test</span>' : '') +
          verifiedBadge +
          '</div>' +
          '<span class="meta-chip">' + overflowBadge + '</span>';
        card.appendChild(bar);

        const stage = document.createElement("div");
        stage.className = "shot-stage" + (state.zoom === "actual" ? " zoom-actual" : "");

        const img = document.createElement("img");
        img.src = IMAGES[cap.file] || cap.file;
        img.alt = sc.title + " " + (cap.variantLabel ? cap.variantLabel + " " : "") + cap.stateLabel + " " + cap.viewportLabel + " " + cap.theme;
        img.loading = "eager";
        stage.appendChild(img);

        // Render existing pins for this exact capture using screen-wide 1-based pin numbers
        const allScreenPins = pinsForScreen(sc.id);
        pins.forEach((pin) => {
          const pinNum = allScreenPins.findIndex((p) => p.id === pin.id) + 1;
          const m = document.createElement("button");
          m.type = "button";
          m.className = "pin-marker sev-" + pin.severity + (state.activePinId === pin.id ? " is-active" : "");
          m.style.left = pin.x + "%";
          m.style.top = pin.y + "%";
          m.textContent = String(pinNum > 0 ? pinNum : 1);
          m.title = "[" + pin.severity + " / " + pin.category + "] " + pin.note;
          m.addEventListener("click", (ev) => {
            ev.stopPropagation();
            openPinPopover(ev.clientX, ev.clientY, sc, cap, pin);
          });
          stage.appendChild(m);
        });

        stage.addEventListener("click", (ev) => {
          const rect = img.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return;
          const x = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
          const y = Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100));
          openPinPopover(ev.clientX, ev.clientY, sc, cap, {
            id: null,
            screenId: sc.id,
            screenTitle: sc.title,
            route: sc.route,
            state: cap.state,
            stateLabel: cap.stateLabel,
            viewport: cap.viewport,
            viewportLabel: cap.viewportLabel,
            theme: cap.theme,
            engine: cap.engine,
            file: cap.file,
            x: Number(x.toFixed(1)),
            y: Number(y.toFixed(1)),
            severity: "Polish",
            category: "Spacing",
            note: "",
          });
        });

        card.appendChild(stage);
        return card;
      };

      const renderStage = (sc, r) => {
        el("screenTitle").textContent = sc.title;
        el("screenRoute").textContent = sc.route;

        const v = store.verdicts[sc.id];
        el("btnApprove").setAttribute("aria-pressed", v === "approved" ? "true" : "false");
        el("btnChanges").setAttribute("aria-pressed", v === "changes" ? "true" : "false");

        // State select
        const stateSel = el("stateSelect");
        const uniqueStates = [];
        for (const c of sc.captures) {
          if (!uniqueStates.some((u) => u.id === c.state)) {
            uniqueStates.push({ id: c.state, label: c.stateLabel, isStress: c.isStress });
          }
        }
        stateSel.innerHTML = uniqueStates
          .map((u) => '<option value="' + esc(u.id) + '"' + (u.id === r.st ? " selected" : "") + '>' + esc(u.label) + (u.isStress ? " [Stress]" : "") + '</option>')
          .join("");

        // Viewport buttons
        const vpGroup = el("viewportGroup");
        vpGroup.innerHTML = r.vps
          .map((vp) => {
            const sample = r.byState.find((c) => c.viewport === vp);
            const shortLabel = vp === "1280x720" ? "1280×720" : vp === "844x390" ? "844×390" : (sample?.engine === "webkit" ? "WebKit " + vp : vp + "px");
            return '<button class="seg-btn" type="button" data-vp="' + esc(vp) + '" aria-pressed="' + (vp === r.vp ? "true" : "false") + '">' + esc(shortLabel) + '</button>';
          })
          .join("");
        vpGroup.querySelectorAll("button").forEach((b) => {
          b.addEventListener("click", () => {
            state.viewport = b.dataset.vp;
            closePinPopover();
            renderAll();
          });
        });

        // Theme buttons
        const thGroup = el("themeGroup");
        thGroup.innerHTML = r.themes
          .map((th) => '<button class="seg-btn" type="button" data-th="' + esc(th) + '" aria-pressed="' + (th === r.th ? "true" : "false") + '">' + (th === "dark" ? "Dark" : "Light") + '</button>')
          .join("");
        thGroup.querySelectorAll("button").forEach((b) => {
          b.addEventListener("click", () => {
            state.theme = b.dataset.th;
            closePinPopover();
            renderAll();
          });
        });

        const screenHasBA =
          r.byState.some((c) => c.variant === "before") &&
          r.byState.some((c) => c.variant === "after");
        el("btnModeBeforeAfter").style.display = hasBeforeAfterVariants ? "" : "none";
        el("btnModeBeforeAfter").setAttribute("aria-pressed", state.compareMode === "before-after" ? "true" : "false");
        el("btnModeSingle").setAttribute("aria-pressed", state.compareMode === "single" ? "true" : "false");
        el("btnModeLightDark").setAttribute("aria-pressed", state.compareMode === "light-dark" ? "true" : "false");
        el("btnModeDeskPhone").setAttribute("aria-pressed", state.compareMode === "desk-phone" ? "true" : "false");
        el("btnZoomFit").setAttribute("aria-pressed", state.zoom === "fit" ? "true" : "false");
        el("btnZoomActual").setAttribute("aria-pressed", state.zoom === "actual" ? "true" : "false");

        // Build cards based on compare mode
        const grid = el("compareGrid");
        grid.innerHTML = "";
        const shots = [];
        if (state.compareMode === "before-after" && screenHasBA) {
          const before = r.byState.find((c) => c.variant === "before" && c.viewport === r.vp && c.theme === r.th);
          const after = r.byState.find((c) => c.variant === "after" && c.viewport === r.vp && c.theme === r.th);
          if (before) shots.push(before);
          if (after && after !== before) shots.push(after);
          if (shots.length === 0) shots.push(r.cap);
        } else if (state.compareMode === "light-dark") {
          const light = r.byState.find((c) => c.viewport === r.vp && c.theme === "light");
          const dark = r.byState.find((c) => c.viewport === r.vp && c.theme === "dark");
          if (light) shots.push(light);
          if (dark && dark !== light) shots.push(dark);
          if (shots.length === 0) shots.push(r.cap);
        } else if (state.compareMode === "desk-phone") {
          const desk = r.byState.find((c) => (c.viewport === "1440" || c.viewport === "1280x720") && c.theme === r.th) || r.byState[0];
          const phone = r.byState.find((c) => (c.viewport === "390" || c.viewport === "320") && c.theme === r.th);
          if (desk) shots.push(desk);
          if (phone && phone !== desk) shots.push(phone);
        } else {
          shots.push(r.cap);
        }

        grid.classList.toggle("is-compare", shots.length > 1);
        for (const cap of shots) {
          grid.appendChild(buildShotCard(sc, cap));
        }

        el("captureSummaryText").textContent =
          sc.captures.length + " captures on this screen (" + r.cap.file.replace("screenshots/", "") + ")";
      };

      const renderInspector = (sc, r) => {
        el("tabFeedback").setAttribute("aria-selected", state.inspectorTab === "feedback" ? "true" : "false");
        el("tabAudit").setAttribute("aria-selected", state.inspectorTab === "audit" ? "true" : "false");
        const body = el("inspectorBody");

        if (state.inspectorTab === "feedback") {
          const scPins = pinsForScreen(sc.id);
          const noteVal = store.notes[sc.id] || "";
          let html =
            '<div>' +
            '<div class="section-heading"><span>General note for ' + esc(sc.title) + '</span></div>' +
            '<textarea id="screenNoteArea" class="pin-pop-textarea" style="min-height:66px;" placeholder="Optional overall feedback for this screen...">' + esc(noteVal) + '</textarea>' +
            '</div>';

          html += '<div><div class="section-heading"><span>Pinned feedback (' + scPins.length + ')</span></div>';
          if (scPins.length === 0) {
            html += '<div class="empty-box">No pins on this screen yet. Click any area of the screenshot to place a numbered pin.</div>';
          } else {
            html += '<div style="display:flex;flex-direction:column;gap:8px;">';
            scPins.forEach((pin, idx) => {
              html +=
                '<div class="feedback-card" data-jump-pin="' + esc(pin.id) + '">' +
                '<div class="feedback-card-top">' +
                '<span class="pin-num-chip">' + (idx + 1) + '</span>' +
                '<span class="sev-chip sev-chip-' + esc(pin.severity) + '">' + esc(pin.severity) + '</span>' +
                '<span class="sev-chip">' + esc(pin.category) + '</span>' +
                '</div>' +
                '<p class="feedback-note">' + esc(pin.note) + '</p>' +
                '<div class="feedback-meta">' +
                '<span>' + esc(pin.stateLabel) + ', ' + esc(pin.viewportLabel || (pin.viewport + "px")) + ' ' + esc(pin.theme) + ' (' + pin.x + '%, ' + pin.y + '%)</span>' +
                '<button class="link-danger" type="button" data-del-pin="' + esc(pin.id) + '">Remove</button>' +
                '</div></div>';
            });
            html += '</div>';
          }
          html += '</div>';
          body.innerHTML = html;

          el("screenNoteArea").addEventListener("input", (e) => {
            store.notes[sc.id] = e.target.value;
            saveStore();
            renderSidebar();
          });
          body.querySelectorAll("[data-jump-pin]").forEach((card) => {
            card.addEventListener("click", () => {
              const p = store.pins.find((x) => x.id === card.dataset.jumpPin);
              if (!p) return;
              state.activePinId = p.id;
              state.stateId = p.state;
              state.viewport = p.viewport;
              state.theme = p.theme;
              renderAll();
            });
          });
          body.querySelectorAll("[data-del-pin]").forEach((btn) => {
            btn.addEventListener("click", (ev) => {
              ev.stopPropagation();
              store.pins = store.pins.filter((x) => x.id !== btn.dataset.delPin);
              saveStore();
              renderAll();
            });
          });
        } else {
          const a = r.cap?.audit;
          if (!a) {
            body.innerHTML = '<div class="empty-box">No automated DOM audit telemetry was captured for this screenshot (static PNG / mockup mode). Run <code>screens.mjs --audit true --studio true</code> or pass a Playwright audit manifest to include contrast, overflow, height-parity, and dual-hairline telemetry.</div>';
            return;
          }
          const okBlk = '<span class="qblock qblock-approved"></span>';
          const warnBlk = '<span class="qblock qblock-warn"></span>';
          const errBlk = '<span class="qblock qblock-danger"></span>';

          const ciList = a.contrastIssues || [];
          const siList = a.smallInputs || [];
          const pbList = a.pillBadges || [];
          const stList = a.smallTargets || [];
          const hm = a.heightMismatches || [];
          const oo = a.overlayOverflows || [];
          const irm = a.iconRowMisalignments || [];
          const ii = cap.interactionIssues || [];
          const db = a.dualBorders || [];
          const sl = a.slopSignals || [];
          let html =
            '<div class="audit-grid">' +
            '<div class="audit-metric"><div class="audit-metric-label">Horizontal overflow</div><div class="audit-metric-val">' + ((a.overflowPx ?? 0) > 0 ? errBlk : okBlk) + (a.overflowPx ?? 0) + 'px</div></div>' +
            '<div class="audit-metric"><div class="audit-metric-label">Overlay overflow</div><div class="audit-metric-val">' + (oo.length > 0 ? errBlk : okBlk) + oo.length + '</div></div>' +
            '<div class="audit-metric"><div class="audit-metric-label">Contrast &lt; AA</div><div class="audit-metric-val">' + (ciList.length > 0 ? errBlk : okBlk) + ciList.length + '</div></div>' +
            '<div class="audit-metric"><div class="audit-metric-label">Phone inputs &lt; 16px</div><div class="audit-metric-val">' + (siList.length > 0 ? errBlk : okBlk) + siList.length + '</div></div>' +
            '<div class="audit-metric"><div class="audit-metric-label">Height / icon parity</div><div class="audit-metric-val">' + (hm.length + irm.length > 0 ? warnBlk : okBlk) + (hm.length + irm.length) + '</div></div>' +
            '<div class="audit-metric"><div class="audit-metric-label">Dual hairlines</div><div class="audit-metric-val">' + (db.length > 0 ? warnBlk : okBlk) + db.length + '</div></div>' +
            '<div class="audit-metric"><div class="audit-metric-label">Pills / AI-slop tells</div><div class="audit-metric-val">' + (pbList.length + sl.length > 0 ? warnBlk : okBlk) + (pbList.length + sl.length) + '</div></div>' +
            '</div>';

          if (oo.length > 0) {
            html += '<div><div class="section-heading"><span>Overlay / dialog overflow</span></div><ul class="audit-list">';
            for (const item of oo) {
              html += '<li><strong>+' + item.overflowPx + 'px</strong> in ' + esc(item.container) + ': <code>' + esc(item.target) + '</code></li>';
            }
            html += '</ul></div>';
          }
          if (irm.length > 0) {
            html += '<div><div class="section-heading"><span>Icon button row misalignment</span></div><ul class="audit-list">';
            for (const item of irm) {
              html += '<li>' + esc(item.button) + ' beside ' + esc(item.field) + ' (Δh=' + item.heightDeltaPx + 'px, Δy=' + item.centerDeltaPx + 'px)</li>';
            }
            html += '</ul></div>';
          }
          if (ii.length > 0) {
            html += '<div><div class="section-heading"><span>Interactive probe issues</span></div><ul class="audit-list">';
            for (const item of ii) {
              html += '<li><strong>' + esc(item.kind) + '</strong>: ' + esc(item.detail) + '</li>';
            }
            html += '</ul></div>';
          }

          if (ciList.length > 0) {
            html += '<div><div class="section-heading"><span>Contrast below WCAG AA</span></div><ul class="audit-list">';
            for (const ci of ciList) {
              html += '<li><strong>' + ci.ratio + ':1</strong> (needs ' + ci.threshold + ':1)<br/>"' + esc(ci.text) + '"<br/><code>' + esc(ci.fg) + ' on ' + esc(ci.bg) + '</code></li>';
            }
            html += '</ul></div>';
          }
          if (siList.length > 0) {
            html += '<div><div class="section-heading"><span>Phone inputs below 16px (iOS zoom)</span></div><ul class="audit-list">';
            for (const si of siList) {
              html += '<li><code>' + esc(si.tag) + '[' + esc(si.name) + ']</code>: <strong>' + si.fontSize + 'px</strong></li>';
            }
            html += '</ul></div>';
          }
          if (pbList.length > 0) {
            html += '<div><div class="section-heading"><span>Remaining rounded-full pill badges</span></div><ul class="audit-list">';
            for (const pb of pbList) {
              html += '<li>"' + esc(pb.text) + '"</li>';
            }
            html += '</ul></div>';
          }
          if (sl.length > 0) {
            html += '<div><div class="section-heading"><span>AI-slop DOM signals</span></div><ul class="audit-list">';
            for (const item of sl) {
              html += '<li><strong>' + esc(item.kind) + '</strong> <code>&lt;' + esc(item.tag) + '&gt;</code> "' + esc(item.text) + '"</li>';
            }
            html += '</ul></div>';
          }
          if (stList.length > 0) {
            html += '<div><div class="section-heading"><span>Controls &lt; 24px (info / links)</span></div><ul class="audit-list">';
            for (const st of stList.slice(0, 8)) {
              html += '<li><code>&lt;' + esc(st.tag) + '&gt;</code> "' + esc(st.text) + '" (' + st.w + '×' + st.h + 'px)</li>';
            }
            html += '</ul></div>';
          }
          if (hm.length > 0) {
            html += '<div><div class="section-heading"><span>Adjacent control height mismatches</span></div><ul class="audit-list">';
            for (const item of hm) {
              html += '<li><strong>Δ' + item.diffPx + 'px</strong>: ' + esc(item.a) + ' vs ' + esc(item.b) + '</li>';
            }
            html += '</ul></div>';
          }
          if (db.length > 0) {
            html += '<div><div class="section-heading"><span>Stacked dual hairlines</span></div><ul class="audit-list">';
            for (const item of db) {
              html += '<li>y=' + item.y + 'px (gap ' + item.gapPx + 'px across ' + item.overlapPx + 'px)</li>';
            }
            html += '</ul></div>';
          }
          if (
            (a.overflowPx ?? 0) === 0 &&
            oo.length === 0 &&
            ciList.length === 0 &&
            siList.length === 0 &&
            hm.length === 0 &&
            irm.length === 0 &&
            ii.length === 0 &&
            db.length === 0 &&
            pbList.length === 0 &&
            sl.length === 0 &&
            cap.verifiedInFrame !== false
          ) {
            html += '<div class="empty-box">Clean automated pass on this capture: 0px overflow, AA contrast clear, 0 AI-slop DOM tells.</div>';
          }
          body.innerHTML = html;
        }
      };

      const openPinPopover = (clientX, clientY, sc, cap, pinObj) => {
        state.draftPin = { ...pinObj };
        const pop = el("pinPopover");
        el("pinPopTitle").textContent = pinObj.id ? "Edit pin" : "Pin feedback on " + sc.title;
        el("pinPopCoords").textContent = pinObj.x + "%, " + pinObj.y + "%";
        el("pinSeverity").value = pinObj.severity || "Polish";
        el("pinCategory").value = pinObj.category || "Spacing";
        el("pinNote").value = pinObj.note || "";
        el("btnPinDelete").classList.toggle("hidden", !pinObj.id);

        pop.classList.remove("hidden");
        const w = 312, h = 260;
        const left = Math.min(window.innerWidth - w - 14, Math.max(14, clientX + 14));
        const top = Math.min(window.innerHeight - h - 14, Math.max(14, clientY - 24));
        pop.style.left = left + "px";
        pop.style.top = top + "px";
        el("pinNote").focus();
      };

      const closePinPopover = () => {
        state.draftPin = null;
        el("pinPopover").classList.add("hidden");
      };

      const saveDraftPin = () => {
        if (!state.draftPin) return;
        const note = el("pinNote").value.trim();
        if (!note) {
          el("pinNote").focus();
          return;
        }
        const payload = {
          ...state.draftPin,
          severity: el("pinSeverity").value,
          category: el("pinCategory").value,
          note,
        };
        if (payload.id) {
          const i = store.pins.findIndex((p) => p.id === payload.id);
          if (i >= 0) store.pins[i] = payload;
        } else {
          payload.id = "pin_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
          store.pins.push(payload);
          if (!store.verdicts[payload.screenId]) {
            store.verdicts[payload.screenId] = "changes";
          }
        }
        state.activePinId = payload.id;
        saveStore();
        closePinPopover();
        renderAll();
        showToast("Feedback pin saved");
      };

      const buildMarkdownReport = () => {
        const lines = [];
        lines.push("# Mailquilt Dashboard UI Feedback");
        lines.push("");
        const approved = MANIFEST.screens.filter((s) => store.verdicts[s.id] === "approved");
        const changes = MANIFEST.screens.filter((s) => store.verdicts[s.id] === "changes");
        lines.push(
          "Reviewed: " + (approved.length + changes.length) + " / " + MANIFEST.screens.length +
          " screens (" + approved.length + " approved, " + changes.length + " needs changes, " + store.pins.length + " pinned notes)"
        );
        lines.push("");

        let anyFeedback = false;
        for (const sc of MANIFEST.screens) {
          const scPins = pinsForScreen(sc.id);
          const scNote = (store.notes[sc.id] || "").trim();
          const verdict = store.verdicts[sc.id];
          if (scPins.length === 0 && !scNote && verdict !== "changes") continue;
          anyFeedback = true;
          lines.push("## " + sc.title + " (\`" + sc.route + "\`)");
          if (verdict) lines.push("Status: " + (verdict === "approved" ? "Approved" : "Needs changes"));
          if (scNote) {
            lines.push("");
            lines.push("General note: " + scNote);
          }
          if (scPins.length > 0) {
            lines.push("");
            scPins.forEach((p, idx) => {
              lines.push(
                (idx + 1) + ". **[" + p.severity + " / " + p.category + "]** " +
                p.stateLabel + " (" + (p.viewportLabel || (p.viewport + "px")) + ", " + p.theme + (p.engine === "webkit" ? ", WebKit" : "") + ") " +
                "at (" + p.x + "%, " + p.y + "%)"
              );
              lines.push("   - " + p.note.replace(/\\n/g, "\\n   - "));
              lines.push("   - Screenshot: \`" + p.file + "\`");
            });
          }
          lines.push("");
        }

        if (!anyFeedback) {
          lines.push("No issues or pins recorded yet.");
          lines.push("");
        }
        if (approved.length > 0) {
          lines.push("## Approved screens");
          lines.push(approved.map((s) => "- " + s.title + " (\`" + s.route + "\`)").join("\\n"));
          lines.push("");
        }
        return lines.join("\\n");
      };

      const openExportModal = () => {
        const md = buildMarkdownReport();
        el("modalTitle").textContent = "Copy & share UI feedback";
        el("modalBody").innerHTML =
          '<p style="margin:0;color:var(--mq-subtle);font-size:13px;">Paste this Markdown directly into chat to review or fix each pinned item.</p>' +
          '<textarea class="export-textarea" id="exportArea" readonly></textarea>';
        el("exportArea").value = md;
        el("modalFoot").innerHTML =
          '<button class="btn" id="btnDownloadMd" type="button">Download .md</button>' +
          '<button class="btn btn-ink" id="btnCopyMdNow" type="button">Copy Markdown</button>';
        el("modalBackdrop").classList.remove("hidden");

        el("btnCopyMdNow").addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(md);
            showToast("Copied Markdown feedback to clipboard");
          } catch {
            el("exportArea").select();
            document.execCommand("copy");
            showToast("Copied Markdown feedback");
          }
        });
        el("btnDownloadMd").addEventListener("click", () => {
          const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "mailquilt-ui-feedback.md";
          a.click();
          URL.revokeObjectURL(url);
        });
      };

      const openGlobalAuditModal = () => {
        const totalShots = MANIFEST.screens.reduce((s, sc) => s + sc.captures.length, 0);
        const auditedShots = MANIFEST.screens.reduce(
          (s, sc) => s + sc.captures.filter((c) => Boolean(c.audit)).length,
          0
        );
        const overflows = MANIFEST.screens.flatMap((sc) =>
          sc.captures
            .filter((c) => (c.audit?.overflowPx ?? 0) > 0)
            .map((c) => sc.title + " / " + c.stateLabel + " (" + (c.viewportLabel || (c.viewport + "px")) + "): +" + c.audit.overflowPx + "px")
        );
        const clsList = MANIFEST.clsResults || [];
        const maxClsText =
          clsList.length > 0
            ? Math.max(...clsList.map((r) => Number(r.cls) || 0)).toFixed(4)
            : "Not run";
        const clsRows = clsList.length > 0
          ? clsList.map((r) => "<li><code>" + esc(r.route) + "</code>: CLS <strong>" + r.cls + "</strong> (" + r.shifts.length + " shifts)</li>").join("")
          : "<li>Not run in this capture set.</li>";
        const focusList = MANIFEST.focusResults || [];
        const focusRows = focusList.length > 0
          ? focusList.map((r) => "<li><code>" + esc(r.route) + "</code>: " + r.tested + " controls tested, <strong>" + r.missingCount + " missing</strong></li>").join("")
          : "<li>Not run in this capture set.</li>";
        const zoomList = MANIFEST.zoom200Results || [];
        const zoomRows = zoomList.length > 0
          ? zoomList.map((r) => "<li>" + esc(r.title) + " (<code>" + esc(r.route) + "</code>): document overflow <strong>" + r.overflowPx + "px</strong></li>").join("")
          : "<li>Not run in this capture set.</li>";
        const wkList = MANIFEST.webkitResults || [];
        const wkRows = wkList.length > 0
          ? wkList.map((r) => "<li><code>" + esc(r.route) + "</code> (WebKit 390px): overflow <strong>" + r.overflowPx + "px</strong>, &lt;16px inputs: <strong>" + r.smallInputs.length + "</strong></li>").join("")
          : "<li>Not run in this capture set.</li>";

        el("modalTitle").textContent = "Global automated audit summary (" + MANIFEST.screens.length + " screens, " + totalShots + " captures)";
        el("modalBody").innerHTML =
          '<div class="audit-grid">' +
          '<div class="audit-metric"><div class="audit-metric-label">Horizontal overflows (' + auditedShots + ' audited of ' + totalShots + ')</div><div class="audit-metric-val">' + (auditedShots > 0 ? overflows.length : "Not run") + '</div></div>' +
          '<div class="audit-metric"><div class="audit-metric-label">120ms-throttled max CLS</div><div class="audit-metric-val">' + maxClsText + '</div></div>' +
          '</div>' +
          '<div><div class="section-heading"><span>120ms-throttled load CLS</span></div><ul class="audit-list">' + clsRows + '</ul></div>' +
          '<div><div class="section-heading"><span>Real Playwright WebKit (Safari 390px)</span></div><ul class="audit-list">' + wkRows + '</ul></div>' +
          '<div><div class="section-heading"><span>Keyboard Tab focus-visible</span></div><ul class="audit-list">' + focusRows + '</ul></div>' +
          '<div><div class="section-heading"><span>200% text-scale resize (WCAG 1.4.4)</span></div><ul class="audit-list">' + zoomRows + '</ul></div>';
        el("modalFoot").innerHTML = '<button class="btn btn-ink" id="btnCloseGlobal" type="button">Done</button>';
        el("modalBackdrop").classList.remove("hidden");
        el("btnCloseGlobal").addEventListener("click", () => el("modalBackdrop").classList.add("hidden"));
      };

      const renderAll = () => {
        const sc = getScreen();
        renderProgress();
        renderSidebar();
        if (!sc || !sc.captures || sc.captures.length === 0) {
          el("screenTitle").textContent = "No captures found";
          el("screenRoute").textContent = "";
          el("compareGrid").innerHTML = '<div class="empty-box">No PNG or WebP captures were embedded in this Review Studio.</div>';
          el("inspectorBody").innerHTML = '<div class="empty-box">Add screenshots and rebuild the Review Studio to inspect them.</div>';
          return;
        }
        const r = resolveCapture(sc, state.stateId, state.viewport, state.theme);
        state.stateId = r.st;
        state.viewport = r.vp;
        state.theme = r.th;
        renderStage(sc, r);
        renderInspector(sc, r);
      };

      // Wire events
      el("searchInput").addEventListener("input", (e) => {
        state.query = e.target.value;
        renderSidebar();
      });
      document.querySelectorAll(".filter-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.filter = btn.dataset.filter;
          document.querySelectorAll(".filter-chip").forEach((b) =>
            b.setAttribute("aria-pressed", b === btn ? "true" : "false")
          );
          renderSidebar();
        });
      });
      el("stateSelect").addEventListener("change", (e) => {
        state.stateId = e.target.value;
        closePinPopover();
        renderAll();
      });
      el("btnModeBeforeAfter").addEventListener("click", () => { state.compareMode = "before-after"; renderAll(); });
      el("btnModeSingle").addEventListener("click", () => { state.compareMode = "single"; renderAll(); });
      el("btnModeLightDark").addEventListener("click", () => { state.compareMode = "light-dark"; renderAll(); });
      el("btnModeDeskPhone").addEventListener("click", () => { state.compareMode = "desk-phone"; renderAll(); });
      el("btnZoomFit").addEventListener("click", () => { state.zoom = "fit"; renderAll(); });
      el("btnZoomActual").addEventListener("click", () => { state.zoom = "actual"; renderAll(); });

      el("btnApprove").addEventListener("click", () => {
        store.verdicts[state.screenId] = store.verdicts[state.screenId] === "approved" ? undefined : "approved";
        saveStore();
        renderAll();
      });
      el("btnChanges").addEventListener("click", () => {
        store.verdicts[state.screenId] = store.verdicts[state.screenId] === "changes" ? undefined : "changes";
        saveStore();
        renderAll();
      });

      const stepScreen = (delta) => {
        const list = getFilteredScreens();
        if (list.length === 0) return;
        const idx = list.findIndex((s) => s.id === state.screenId);
        const next = list[(idx + delta + list.length) % list.length];
        selectScreen(next.id);
      };
      el("btnPrev").addEventListener("click", () => stepScreen(-1));
      el("btnNext").addEventListener("click", () => stepScreen(1));

      el("tabFeedback").addEventListener("click", () => { state.inspectorTab = "feedback"; renderAll(); });
      el("tabAudit").addEventListener("click", () => { state.inspectorTab = "audit"; renderAll(); });

      el("btnPinSave").addEventListener("click", saveDraftPin);
      el("btnPinCancel").addEventListener("click", closePinPopover);
      el("btnPinDelete").addEventListener("click", () => {
        if (!state.draftPin?.id) return;
        store.pins = store.pins.filter((p) => p.id !== state.draftPin.id);
        saveStore();
        closePinPopover();
        renderAll();
        showToast("Pin removed");
      });
      el("pinNote").addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          saveDraftPin();
        }
      });

      el("btnCopyExport").addEventListener("click", openExportModal);
      el("btnGlobalAudit").addEventListener("click", openGlobalAuditModal);
      el("btnModalClose").addEventListener("click", () => el("modalBackdrop").classList.add("hidden"));
      el("modalBackdrop").addEventListener("click", (e) => {
        if (e.target === el("modalBackdrop")) el("modalBackdrop").classList.add("hidden");
      });
      el("btnStudioTheme").addEventListener("click", () => {
        store.studioTheme = store.studioTheme === "dark" ? "light" : "dark";
        saveStore();
        applyStudioTheme();
      });
      el("btnMobileMenu").addEventListener("click", () => {
        el("sidebar").classList.toggle("is-open");
      });

      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          closePinPopover();
          el("modalBackdrop").classList.add("hidden");
          return;
        }
        if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
        if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); stepScreen(1); }
        if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); stepScreen(-1); }
        if (e.key === "l") { state.theme = "light"; renderAll(); }
        if (e.key === "d") { state.theme = "dark"; renderAll(); }
        if (e.key === "c") {
          state.compareMode = state.compareMode === "single" ? "light-dark" : "single";
          renderAll();
        }
      });

      applyStudioTheme();
      renderAll();
    })();
  </script>
</body>
</html>`;


  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, html, "utf8");
  console.log(
    `Wrote ${outFile} (${Math.round(html.length / 1024)} KB, ${Object.keys(imagesMap).length} embedded images)`
  );

  return outFile;
};

const parseCliArgs = (argv) => {
  const args = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (!token.startsWith("--")) {
      continue;
    }

    const eqIndex = token.indexOf("=");

    if (eqIndex !== -1) {
      args[token.slice(2, eqIndex)] = token.slice(eqIndex + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];

      if (next === undefined || next.startsWith("--")) {
        args[key] = "true";
      } else {
        args[key] = next;
        i += 1;
      }
    }
  }

  return args;
};

const runCli = () => {
  const args = parseCliArgs(process.argv.slice(2));
  const title = args.title ?? "Mailquilt UI Design Review Studio";

  if (args.compare) {
    const parts = String(args.compare)
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    if (parts.length !== 2) {
      console.error("Error: --compare requires two comma-separated directories: --compare <beforeDir>,<afterDir>");
      process.exit(1);
    }

    const [beforeDir, afterDir] = parts.map((p) => path.resolve(p));
    const manifest = buildManifestFromCompareDirs(beforeDir, afterDir);
    const outFile = path.resolve(args.out ?? path.join(afterDir, "compare-studio.html"));

    buildReviewStudio({ assetDir: "", manifest, outFile, title });

    return;
  }

  if (args.shots) {
    const shotsDir = path.resolve(args.shots);
    const manifest = buildManifestFromShotsDir(shotsDir);
    const outFile = path.resolve(args.out ?? path.join(shotsDir, "review-studio.html"));

    buildReviewStudio({ assetDir: shotsDir, manifest, outFile, title });

    return;
  }

  const manifestPath = args.manifest
    ? path.resolve(args.manifest)
    : args.dir
      ? path.resolve(args.dir, "manifest.json")
      : "";

  if (!manifestPath || !fs.existsSync(manifestPath)) {
    console.error(
      "Usage: node build-review-studio.mjs --dir <manifestDir> [--out <index.html>] [--title <title>]\n" +
        "   or: node build-review-studio.mjs --manifest <manifest.json> [--out <index.html>]\n" +
        "   or: node build-review-studio.mjs --shots <pngDir> [--out <studio.html>]\n" +
        "   or: node build-review-studio.mjs --compare <beforeDir,afterDir> [--out <compare.html>]"
    );
    process.exit(1);
  }

  const assetDir = path.dirname(manifestPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const outFile = path.resolve(args.out ?? path.join(assetDir, "index.html"));

  buildReviewStudio({ assetDir, manifest, outFile, title });
};

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
) {
  runCli();
}
