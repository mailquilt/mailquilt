import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { auditDomInPage } from "./audit-dom.mjs";
import { buildReviewStudio } from "./build-review-studio.mjs";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");
const DIST_CLIENT_DIR = path.join(REPO_ROOT, "apps/dashboard/dist/client");

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const DEFAULT_ORG = {
  id: "org_01h455vb4pex5vsknk084sn02q",
  name: "Fernhill Coffee",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: "412 Cedar Lane, Portland, OR 97205",
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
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

const parseViewport = (spec) => {
  const [wRaw, hRaw] = String(spec).toLowerCase().split("x");
  const width = Number(wRaw);
  const height = hRaw ? Number(hRaw) : width < 700 ? 844 : 900;

  return {
    height,
    key: hRaw ? `${width}x${height}` : String(width),
    label: hRaw ? `${width}×${height}` : `${width}px`,
    width,
  };
};

const routeToId = (routePath) => {
  const cleaned = routePath
    .replaceAll(/[^a-zA-Z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "")
    .toLowerCase();

  return cleaned || "home";
};

const startStaticServer = (distDir) =>
  new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      let decoded = urlPath;

      try {
        decoded = decodeURIComponent(urlPath);
      } catch {
        res.writeHead(400);
        res.end("Bad request");

        return;
      }
      const safeRel = path
        .normalize(decoded)
        .replace(/^(\.\.(\/|\\|$))+/u, "");
      let filePath = path.join(distDir, safeRel === "/" ? "index.html" : safeRel);

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        if (path.extname(decoded)) {
          res.writeHead(404);
          res.end("Not found");

          return;
        }

        filePath = path.join(distDir, "index.html");
      }

      const ext = path.extname(filePath).toLowerCase();

      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(res);
    });

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });

const createDefaultApiHandler = ({ hosted, signedOut }) => {
  const nowIso = new Date().toISOString();
  const trialEndsAt = new Date(Date.now() + 14 * 86_400_000).toISOString();

  const json = (route, data, status = 200) =>
    route.fulfill({
      body: JSON.stringify(data),
      contentType: "application/json",
      status,
    });

  return async (route, url) => {
    const p = url.pathname;

    if (p === "/health") {
      return json(route, { database: "connected" });
    }

    if (p === "/api/instance") {
      return json(route, {
        hosted,
        imageUploadsEnabled: false,
        magicLinkEnabled: hosted,
        publicPagesOrigin: hosted ? "https://mail.mailquilt.app" : null,
        setUp: true,
        signUp: hosted ? "open" : "invite-only",
        socialProviders: { github: hosted, google: hosted },
        telemetryEnvDisabled: false,
        trackingCnameTarget: hosted ? "track.mailquilt.app" : null,
        turnstileSiteKey: null,
      });
    }

    if (p === "/api/instance/update") {
      return json(route, {
        currentVersion: "0.7.0",
        latestVersion: null,
        releaseUrl: null,
        updateAvailable: false,
      });
    }

    if (p === "/api/auth/get-session") {
      if (signedOut) {
        return json(route, null);
      }

      return json(route, {
        session: {
          createdAt: nowIso,
          expiresAt: trialEndsAt,
          id: "ses_01h455vb4pex5vsknk084sn02q",
          token: "tok_preview_session",
          updatedAt: nowIso,
          userId: "usr_01h455vb4pex5vsknk084sn02q",
        },
        user: {
          createdAt: nowIso,
          email: "maya@fernhillcoffee.com",
          emailVerified: true,
          id: "usr_01h455vb4pex5vsknk084sn02q",
          instanceAdmin: !hosted,
          name: "Maya Lin",
          updatedAt: nowIso,
        },
      });
    }

    if (p === "/api/account/step-up") {
      return json(route, { hasPassword: true, socialProviders: [] });
    }

    if (p === "/api/account/onboarding-emails") {
      return json(route, { optedOut: false });
    }

    if (p === "/api/invitations/pending") {
      return json(route, []);
    }

    if (p === "/api/organizations") {
      return json(route, signedOut ? [] : [DEFAULT_ORG]);
    }

    if (p.endsWith("/billing")) {
      return json(route, {
        billingAccount: hosted
          ? {
              betaMonthlyLimit: null,
              billingInterval: "monthly",
              createdAt: nowIso,
              deleteAfter: null,
              extraBurstBlocks: 0,
              extraOrganizations: 0,
              extraVolumeBlocks: 0,
              firstSendAt: null,
              graceEndsAt: null,
              hasProviderCustomer: false,
              hasProviderSubscription: false,
              highVolumeVerificationRequestedAt: null,
              highVolumeVerifiedAt: null,
              id: "bac_01h455vb4pex5vsknk084sn02q",
              isBillingAccountOwner: true,
              monthlySendLimit: 10_000,
              organizationCount: 1,
              organizationLimit: 2,
              organizationReadOnly: false,
              ownerUserId: "usr_01h455vb4pex5vsknk084sn02q",
              perOrganizationMonthlySendLimit: null,
              plan: "pro",
              provider: "creem",
              readOnlySince: null,
              status: "trialing",
              trialEndsAt,
              trialExtendedAt: null,
              updatedAt: nowIso,
            }
          : null,
        billingConfigured: hosted,
        hosted,
        usage: hosted
          ? {
              alert80SentAt: null,
              alert100SentAt: null,
              combinedAllowance: null,
              combinedSentCount: null,
              combinedSoftBufferLimit: null,
              highVolumeVerificationRequestedAt: null,
              monthlyAllowance: 10_000,
              organizationBreakdown: null,
              periodEnd: trialEndsAt,
              periodStart: nowIso,
              sentCount: 0,
              softBufferLimit: 11_000,
            }
          : null,
      });
    }

    if (p.endsWith("/campaigns/overview")) {
      return json(route, {
        delivered: { campaigns: 0, sent: 0, total: 0 },
        drafts: 0,
        hasActiveCampaign: false,
        nextScheduled: null,
        total: 0,
      });
    }

    if (p.endsWith("/contacts")) {
      return json(route, { contacts: [], next: null, previous: null, start: 0, total: 0 });
    }

    if (p.endsWith("/suppressions")) {
      return json(route, { next: null, previous: null, start: 0, suppressions: [], total: 0 });
    }

    if (p.endsWith("/campaigns")) {
      return json(route, { campaigns: [], next: null, previous: null, start: 0, total: 0 });
    }

    if (p.endsWith("/templates")) {
      return json(route, { next: null, previous: null, start: 0, templates: [], total: 0 });
    }

    if (p.endsWith("/transactional")) {
      return json(route, { messages: [], next: null, previous: null, start: 0, total: 0 });
    }

    if (p.endsWith("/contact-imports")) {
      return json(route, { imports: [], next: null, previous: null, start: 0, total: 0 });
    }

    if (p.endsWith("/security-events")) {
      return json(route, { events: [], next: null, previous: null, start: 0, total: 0 });
    }

    if (
      p.endsWith("/lists") ||
      p.endsWith("/tags") ||
      p.endsWith("/segments") ||
      p.endsWith("/contact-fields") ||
      p.endsWith("/automations") ||
      p.endsWith("/provider-connections") ||
      p.endsWith("/sending-domains") ||
      p.endsWith("/members") ||
      p.endsWith("/invitations") ||
      p.endsWith("/api-keys") ||
      p.endsWith("/incoming-webhooks") ||
      p.endsWith("/events") ||
      p.endsWith("/images") ||
      p.endsWith("/integrations")
    ) {
      return json(route, []);
    }

    return json(route, {});
  };
};

const formatAuditLine = (audit) => {
  const parts = [];

  if (audit.overflowPx > 0) parts.push(`overflow=${audit.overflowPx}px`);
  if (audit.contrastIssues.length > 0) parts.push(`contrast=${audit.contrastIssues.length}`);
  if (audit.smallInputs.length > 0) parts.push(`inputs<16px=${audit.smallInputs.length}`);
  if (audit.heightMismatches.length > 0) parts.push(`height=${audit.heightMismatches.length}`);
  if (audit.dualBorders.length > 0) parts.push(`dual-border=${audit.dualBorders.length}`);
  if (audit.pillBadges.length > 0) parts.push(`pills=${audit.pillBadges.length}`);
  if (audit.slopSignals.length > 0) parts.push(`slop=${audit.slopSignals.length}`);

  return parts.length === 0 ? "CLEAN" : parts.join(", ");
};

export const captureBuiltDashboard = async ({
  outDir,
  routes,
  viewports,
  themes,
  hosted = true,
  signedOut = false,
  fixturesPath,
  buildStudio = false,
  title = "Mailquilt Built Dashboard Review Studio",
  distDir = DIST_CLIENT_DIR,
}) => {
  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    throw new Error(
      `Built dashboard not found at ${distDir}. Run \`bun --filter dashboard build\` first.`
    );
  }

  let playwright;

  try {
    playwright = require(path.join(REPO_ROOT, "e2e/node_modules/@playwright/test"));
  } catch {
    playwright = require("@playwright/test");
  }

  let customHandler = null;

  if (fixturesPath) {
    const mod = await import(pathToFileURL(path.resolve(fixturesPath)).href);
    customHandler = mod.handleRoute ?? mod.default ?? null;
  }

  const resolvedOut = path.resolve(outDir);
  const shotDir = path.join(resolvedOut, "screenshots");

  fs.mkdirSync(shotDir, { recursive: true });

  const staticServer = await startStaticServer(distDir);
  const browser = await playwright.chromium.launch();
  const defaultHandler = createDefaultApiHandler({ hosted, signedOut });
  const screens = [];
  let totalIssues = 0;

  try {
    for (const routePath of routes) {
      const screenId = routeToId(routePath);
      const captures = [];

      for (const theme of themes) {
        for (const vp of viewports) {
          const isMobile = Math.min(vp.width, vp.height) < 700;
          const context = await browser.newContext({
            colorScheme: theme,
            hasTouch: isMobile,
            isMobile,
            viewport: { height: vp.height, width: vp.width },
          });
          const page = await context.newPage();
          const pageErrors = [];

          page.on("pageerror", (err) => pageErrors.push(err.message));

          await page.route("**/*", async (route) => {
            const reqUrl = new URL(route.request().url());

            if (reqUrl.pathname === "/health" || reqUrl.pathname.startsWith("/api/")) {
              if (customHandler) {
                const handled = await customHandler(route, reqUrl, defaultHandler);

                if (handled !== false) {
                  return;
                }
              }

              await defaultHandler(route, reqUrl);

              return;
            }

            await route.continue();
          });

          await page.addInitScript((selectedTheme) => {
            try {
              localStorage.setItem("mailquilt-theme", selectedTheme);
            } catch {
              // ignore storage errors
            }
          }, theme);

          await page.goto(`${staticServer.baseUrl}${routePath}`, {
            waitUntil: "networkidle",
          });
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            );
          });
          await page.waitForTimeout(250);

          const audit = await page.evaluate(auditDomInPage);
          const relFile = `screenshots/${screenId}__default__${vp.key}__${theme}.png`;

          await page.screenshot({
            fullPage: false,
            path: path.join(resolvedOut, relFile),
          });

          const issueCount =
            (audit.overflowPx > 0 ? 1 : 0) +
            audit.contrastIssues.length +
            audit.smallInputs.length +
            audit.heightMismatches.length +
            audit.dualBorders.length +
            audit.pillBadges.length +
            audit.slopSignals.length +
            pageErrors.length;

          totalIssues += issueCount;

          captures.push({
            audit,
            engine: "chromium",
            file: relFile,
            pageErrors,
            state: "default",
            stateLabel: "Default",
            theme,
            viewport: vp.key,
            viewportLabel: vp.label,
          });

          const errSuffix =
            pageErrors.length > 0 ? `  pageErrors=${pageErrors.length}` : "";

          console.log(
            `${relFile}  ${formatAuditLine(audit)}${errSuffix}`
          );

          await context.close();
        }
      }

      screens.push({
        captures,
        group: signedOut ? "Signed-out" : "Built Dashboard",
        id: screenId,
        route: routePath,
        title: screenId.replaceAll("-", " ").replace(/^\w/u, (c) => c.toUpperCase()),
      });
    }
  } finally {
    await browser.close();
    await staticServer.close();
  }

  const manifest = {
    baseUrl: staticServer.baseUrl,
    clsResults: [],
    focusResults: [],
    generatedAt: new Date().toISOString(),
    screens,
    webkitResults: [],
    zoom200Results: [],
  };

  const manifestFile = path.join(resolvedOut, "manifest.json");

  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  console.log(`Wrote ${manifestFile}`);

  if (buildStudio) {
    buildReviewStudio({
      assetDir: resolvedOut,
      manifest,
      outFile: path.join(resolvedOut, "index.html"),
      title,
    });
  }

  return { manifest, manifestFile, totalIssues };
};

const runCli = async () => {
  const args = parseCliArgs(process.argv.slice(2));

  if (!args.out) {
    console.error(
      "Usage: node capture-built.mjs --out <dir> [--routes /,/providers/new,/templates] [--widths 390,1440] [--themes light,dark] [--mode hosted|selfhosted] [--signed-out] [--fixtures <routes.mjs>] [--studio] [--title <title>] [--fail-on-issues]"
    );
    process.exit(1);
  }

  const routes = (args.routes ?? "/")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
  const viewports = (args.widths ?? "390,1440")
    .split(",")
    .map((v) => parseViewport(v.trim()));
  const themes = (args.themes ?? "light,dark")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const { totalIssues } = await captureBuiltDashboard({
    buildStudio: args.studio === "true" || args.studio === "1",
    fixturesPath: args.fixtures,
    hosted: (args.mode ?? "hosted") !== "selfhosted",
    outDir: args.out,
    routes,
    signedOut: args["signed-out"] === "true" || args["signed-out"] === "1",
    themes,
    title: args.title ?? "Mailquilt Built Dashboard Review Studio",
    viewports,
  });

  if ((args["fail-on-issues"] === "true" || args["fail-on-issues"] === "1") && totalIssues > 0) {
    console.error(`Audit found ${totalIssues} issue(s).`);
    process.exit(1);
  }
};

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
) {
  await runCli();
}
