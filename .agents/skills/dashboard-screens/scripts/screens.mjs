// oxlint-disable no-await-in-loop -- steps on a page run in order, and each worker takes one screenshot at a time.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { AUDIT_DOM_EXPRESSION } from "./audit-dom.mjs";
import { buildReviewStudio } from "./build-review-studio.mjs";
import {
  BASE_URL,
  clickTarget,
  navigate,
  openPage,
  pressKey,
  readArgs,
  renderSheet,
  sleep,
  typeText,
} from "./chrome.mjs";

const USAGE =
  "Usage: node screens.mjs --out <dir> [--path /] [--name screen] [--widths 320,390,768,1024,1280x720,1440,1920,2560] [--themes light,dark] [--step click=<selector or text=Label> | type=<text> | press=<Enter|Escape|Tab>]... [--block <url pattern>]... [--wait <ms>] [--parallel 4] [--audit true] [--studio true]";

const args = readArgs(process.argv.slice(2));

if (!args.out) {
  console.error(USAGE);
  process.exit(1);
}

const out = path.resolve(args.out);
const name = args.name ?? "screen";
const routePath = args.path ?? "/";
const runAudit = args.audit === "true" || args.audit === "1";
const buildStudio = args.studio === "true" || args.studio === "1";

const parseViewport = (spec) => {
  const [wRaw, hRaw] = String(spec).toLowerCase().split("x");
  const width = Number(wRaw);
  const height = hRaw ? Number(hRaw) : undefined;

  return {
    height,
    key: height ? `${width}x${height}` : String(width),
    label: height ? `${width}×${height}` : `${width}px`,
    width,
  };
};

const viewports = (args.widths ?? "320,390,768,1024,1280x720,1440,1920,2560")
  .split(",")
  .map(parseViewport);

const themes = (args.themes ?? "light,dark").split(",");
const steps = [args.step ?? []].flat();
const blocked = [args.block ?? []].flat();

const wait = args.wait === undefined ? undefined : Number(args.wait);
const parallel = Number(args.parallel ?? 4);
const SHEET_ROW_HEIGHT = 420;
const shots = [];

mkdirSync(out, { recursive: true });

const formatAuditSummary = (audit) => {
  const parts = [];

  if (audit.overflowPx > 0) {
    parts.push(`overflow=${audit.overflowPx}px`);
  }

  if (audit.contrastIssues.length > 0) {
    parts.push(`contrast=${audit.contrastIssues.length}`);
  }

  if (audit.smallInputs.length > 0) {
    parts.push(`inputs<16px=${audit.smallInputs.length}`);
  }

  if (audit.heightMismatches.length > 0) {
    parts.push(`height-mismatch=${audit.heightMismatches.length}`);
  }

  if ((audit.iconRowMisalignments?.length ?? 0) > 0) {
    parts.push(`icon-row=${audit.iconRowMisalignments.length}`);
  }

  if ((audit.overlayOverflows?.length ?? 0) > 0) {
    parts.push(`overlay-overflow=${audit.overlayOverflows.length}`);
  }

  if (audit.dualBorders.length > 0) {
    parts.push(`dual-border=${audit.dualBorders.length}`);
  }

  if (audit.pillBadges.length > 0) {
    parts.push(`pills=${audit.pillBadges.length}`);
  }

  if (audit.slopSignals.length > 0) {
    parts.push(`slop=${audit.slopSignals.length}`);
  }

  return parts.length === 0 ? "audit: CLEAN" : `audit: ${parts.join(", ")}`;
};

const shoot = async (theme, viewport) => {
  const page = await openPage({
    height: viewport.height,
    theme,
    width: viewport.width,
  });

  try {
    if (blocked.length > 0) {
      await page.send("Network.setBlockedURLs", { urls: blocked });
    }

    await navigate(page, `${BASE_URL}${routePath}`);
    await (wait === undefined ? page.settle() : sleep(wait));

    for (const step of steps) {
      const [kind, ...rest] = step.split("=");
      const value = rest.join("=");

      if (kind === "click") {
        const result = await clickTarget(page, value);

        if (result !== "clicked") {
          throw new Error(
            `${viewport.key} ${theme}: ${result} ${value}; no screenshot taken`
          );
        }
      } else if (kind === "type") {
        await typeText(page, value);
      } else {
        await pressKey(page, value);
      }

      await page.settle({ quiet: 300 });
    }

    const focus = await page.evaluate(
      `(() => { const element = document.activeElement; return element.tagName.toLowerCase() + " " + JSON.stringify(element.getAttribute("aria-label") ?? element.textContent.trim().slice(0, 60)); })()`
    );

    const audit =
      runAudit || buildStudio
        ? await page.evaluate(AUDIT_DOM_EXPRESSION)
        : undefined;

    const shot = await page.send("Page.captureScreenshot", { format: "png" });
    const file = `${name}-${viewport.key}-${theme}.png`;

    writeFileSync(path.join(out, file), Buffer.from(shot.result.data, "base64"));
    shots.push({ audit, file, theme, viewport });

    const auditSuffix = audit ? `  ${formatAuditSummary(audit)}` : "";

    console.log(`${file}  focus: ${focus}${auditSuffix}`);
  } finally {
    await page.close();
  }
};

const queue = themes.flatMap((theme) =>
  viewports.map((viewport) => ({ theme, viewport }))
);

// WARNING: on a failure, let the other workers finish their shot so every Chrome is closed.
let failure;

const worker = async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    try {
      await shoot(next.theme, next.viewport);
    } catch (error) {
      failure ??= error;
      queue.length = 0;
    }
  }
};

await Promise.all(Array.from({ length: parallel }, worker));

if (failure) {
  console.error(failure.message);
  process.exit(1);
}

shots.sort(
  (a, b) =>
    themes.indexOf(a.theme) - themes.indexOf(b.theme) ||
    viewports.findIndex((v) => v.key === a.viewport.key) -
      viewports.findIndex((v) => v.key === b.viewport.key)
);

const cells = shots
  .map(
    ({ file, theme, viewport }) =>
      `<figure style="margin:0"><img src="${file}" style="height:${SHEET_ROW_HEIGHT}px"><figcaption>${viewport.label}, ${theme}</figcaption></figure>`
  )
  .join("");

const sheetWidth = Math.min(
  2400,
  shots.reduce(
    (total, { viewport }) =>
      total +
      (viewport.width * SHEET_ROW_HEIGHT) /
        (viewport.height ?? (viewport.width < 700 ? 844 : 900)) +
      16,
    32
  )
);

const sheet = path.join(out, `${name}-matrix.html`);

writeFileSync(
  sheet,
  `<body style="margin:16px;font:13px sans-serif;display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start">${cells}</body>`
);

writeFileSync(
  path.join(out, `${name}-matrix.png`),
  await renderSheet(sheet, Math.ceil(sheetWidth))
);

console.log(`${name}-matrix.png`);

if (runAudit || buildStudio) {
  const manifest = {
    baseUrl: BASE_URL,
    clsResults: [],
    focusResults: [],
    generatedAt: new Date().toISOString(),
    screens: [
      {
        captures: shots.map(({ audit, file, theme, viewport }) => ({
          audit,
          engine: "chromium",
          file,
          state: "default",
          stateLabel: "Default",
          theme,
          viewport: viewport.key,
          viewportLabel: viewport.label,
        })),
        group: "Captured",
        id: name,
        route: routePath,
        title: name,
      },
    ],
    webkitResults: [],
    zoom200Results: [],
  };

  const manifestFile = path.join(out, `${name}-manifest.json`);

  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  console.log(`${name}-manifest.json`);

  if (buildStudio) {
    const studioFile = path.join(out, `${name}-studio.html`);

    buildReviewStudio({
      assetDir: out,
      manifest,
      outFile: studioFile,
      title: `Mailquilt Review Studio — ${name}`,
    });
  }
}
