import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  API_CSP,
  API_ROUTER_CONFIG,
  SecurityHeadersMiddleware,
} from "@repo/api";
import {
  makeTrackingDomainCache,
  Organizations,
  PublicPagesUrl,
  PublicUrl,
  TrackingDomainCache,
} from "@repo/core";
import type { PublicPagesDomainHostLookup } from "@repo/core";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";

import {
  makeDashboardLive,
  resolvePublicPagesStylesheetPath,
} from "./server.ts";

const makeOrganizationsStub = (
  lookupPublicPagesDomainHost: NonNullable<
    (typeof Organizations.Service)["lookupPublicPagesDomainHost"]
  >
) =>
  // SAFETY: `OriginIsolationMiddleware` and `AppOriginIsolationMiddleware` in `makeDashboardLive` only invoke `lookupPublicPagesDomainHost`.
  ({ lookupPublicPagesDomainHost }) as typeof Organizations.Service;

const makeActiveLookup = () =>
  ({
    kind: "active",
    // SAFETY: test-only synthetic OrganizationId; this unit test never persists to the database.
    organizationId: "org_01h455vb4pex5vsknk084sn02q" as never,
  }) satisfies PublicPagesDomainHostLookup;

describe("makeDashboardLive custom public_pages_domain isolation", () => {
  it("serves shared public static assets on an active custom public_pages_domain while blocking dashboard SPA and inactive custom domains even in single-domain mode", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-custom-pages-"));

    writeFileSync(path.join(dir, "index.html"), "<html>dashboard</html>");
    writeFileSync(path.join(dir, "public-pages.css"), "body{}");
    writeFileSync(path.join(dir, "favicon.svg"), "<svg/>");
    writeFileSync(path.join(dir, "robots.txt"), "User-agent: *\nDisallow: /\n");
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(
      path.join(dir, "assets", "app.js"),
      "console.log('dashboard');"
    );

    const activeLookup = makeActiveLookup();

    const fakeOrganizations = makeOrganizationsStub((host) => {
      if (host === "pages.acme.example") {
        return Effect.succeed(activeLookup);
      }

      if (host === "paused.acme.example") {
        return Effect.succeed({
          kind: "inactive",
        } satisfies PublicPagesDomainHostLookup);
      }

      return Effect.succeed({
        kind: "none",
      } satisfies PublicPagesDomainHostLookup);
    });

    const deps = Layer.mergeAll(
      Layer.succeed(PublicUrl, { origin: "https://mail.selfhost.test" }),
      Layer.succeed(PublicPagesUrl, {
        origin: "https://mail.selfhost.test",
        separateDomain: false,
      }),
      Layer.succeed(Organizations, fakeOrganizations),
      Layer.sync(TrackingDomainCache, () => makeTrackingDomainCache())
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        makeDashboardLive(dir).pipe(Layer.provide(deps)),
        SecurityHeadersMiddleware
      ).pipe(
        Layer.provide(Layer.mergeAll(BunHttpPlatform.layer, BunServices.layer))
      ),
      { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
    );

    try {
      const hashedCssPath = resolvePublicPagesStylesheetPath(dir);

      const [cssRes, faviconRes, robotsRes] = await Promise.all([
        app.handler(new Request(`https://pages.acme.example${hashedCssPath}`)),
        app.handler(new Request("https://pages.acme.example/favicon.svg")),
        app.handler(new Request("https://pages.acme.example/robots.txt")),
      ]);

      assert.strictEqual(cssRes.status, 200);
      assert.strictEqual(await cssRes.text(), "body{}");
      assert.strictEqual(faviconRes.status, 200);
      assert.strictEqual(robotsRes.status, 200);

      const blockedPaths = ["/", "/sign-in", "/assets/app.js"];

      const blockedResponses = await Promise.all(
        blockedPaths.map(async (blockedPath) => ({
          blockedPath,
          res: await app.handler(
            new Request(`https://pages.acme.example${blockedPath}`, {
              headers: { accept: "text/html" },
            })
          ),
        }))
      );

      for (const { blockedPath, res } of blockedResponses) {
        assert.strictEqual(
          res.status,
          404,
          `expected 404 on active custom public_pages_domain for ${blockedPath}`
        );
        assert.strictEqual(res.headers.get("set-cookie"), null);
        assert.strictEqual(res.headers.get("cache-control"), "no-store");
        assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer");
        assert.strictEqual(res.headers.get("content-security-policy"), API_CSP);
      }

      const inactivePaths = [hashedCssPath, "/favicon.svg", "/"];

      const inactiveResponses = await Promise.all(
        inactivePaths.map(async (inactivePath) => ({
          inactivePath,
          res: await app.handler(
            new Request(`https://paused.acme.example${inactivePath}`, {
              headers: { accept: "text/html" },
            })
          ),
        }))
      );

      for (const { inactivePath, res } of inactiveResponses) {
        assert.strictEqual(
          res.status,
          404,
          `expected 404 on inactive custom public_pages_domain for ${inactivePath}`
        );
        assert.strictEqual(res.headers.get("set-cookie"), null);
        assert.strictEqual(res.headers.get("cache-control"), "no-store");
        assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer");
      }

      const appRes = await app.handler(
        new Request("https://mail.selfhost.test/", {
          headers: { accept: "text/html" },
        })
      );

      assert.strictEqual(appRes.status, 200);
      assert.strictEqual(await appRes.text(), "<html>dashboard</html>");
    } finally {
      await app.dispose();
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
