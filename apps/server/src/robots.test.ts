import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { API_ROUTER_CONFIG, SecurityHeadersMiddleware } from "@repo/api";
import { PublicPagesUrl, PublicUrl } from "@repo/core";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";

import { makeDashboardLive } from "./server.ts";

const DASHBOARD_ROBOTS_PATH = path.resolve(
  import.meta.dirname,
  "../../dashboard/public/robots.txt"
);

describe("shared robots.txt and dashboard noindex headers", () => {
  it("serves dashboard robots.txt on APP_URL and PUBLIC_PAGES_URL, isolates foreign/malformed requests, and marks auth SPA routes noindex", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-robots-"));
    const robotsBody = readFileSync(DASHBOARD_ROBOTS_PATH, "utf-8");

    assert.include(robotsBody, "Allow: /archive/");
    assert.include(robotsBody, "Allow: /public-pages");
    assert.include(robotsBody, "Allow: /favicon.svg");
    assert.include(robotsBody, "Allow: /images/");
    assert.include(robotsBody, "Allow: /sign-in");
    assert.include(robotsBody, "Allow: /sign-up");
    assert.include(robotsBody, "Disallow: /");

    writeFileSync(path.join(dir, "index.html"), "<html>dashboard</html>");
    writeFileSync(path.join(dir, "robots.txt"), robotsBody);

    const origins = Layer.mergeAll(
      Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.test" }),
      Layer.succeed(PublicPagesUrl, {
        origin: "https://pages.mailquilt.test",
        separateDomain: true,
      })
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        makeDashboardLive(dir).pipe(Layer.provide(origins)),
        SecurityHeadersMiddleware
      ).pipe(
        Layer.provide(Layer.mergeAll(BunHttpPlatform.layer, BunServices.layer))
      ),
      { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
    );

    try {
      const appRobots = await app.handler(
        new Request("https://app.mailquilt.test/robots.txt")
      );

      assert.strictEqual(appRobots.status, 200);
      assert.include(appRobots.headers.get("content-type") ?? "", "text/plain");
      assert.isNull(appRobots.headers.get("x-robots-tag"));
      assert.strictEqual(await appRobots.text(), robotsBody);

      const pagesRobots = await app.handler(
        new Request("https://pages.mailquilt.test/robots.txt")
      );

      assert.strictEqual(pagesRobots.status, 200);
      assert.include(
        pagesRobots.headers.get("content-type") ?? "",
        "text/plain"
      );
      assert.isNull(pagesRobots.headers.get("x-robots-tag"));
      assert.strictEqual(await pagesRobots.text(), robotsBody);

      const foreignRobots = await app.handler(
        new Request("https://evil.example/robots.txt")
      );

      assert.strictEqual(foreignRobots.status, 404);

      const desyncRobots = await app.handler(
        new Request("https://app.mailquilt.test/robots.txt;x%2f..%2findex.html")
      );

      assert.strictEqual(desyncRobots.status, 404);

      const extraRobots = await app.handler(
        new Request("https://app.mailquilt.test/robots.txt/extra")
      );

      assert.strictEqual(extraRobots.status, 404);

      const signIn = await app.handler(
        new Request("https://app.mailquilt.test/sign-in", {
          headers: { accept: "text/html" },
        })
      );

      assert.strictEqual(signIn.status, 200);
      assert.strictEqual(signIn.headers.get("x-robots-tag"), "noindex");

      const signUp = await app.handler(
        new Request("https://app.mailquilt.test/sign-up", {
          headers: { accept: "text/html" },
        })
      );

      assert.strictEqual(signUp.status, 200);
      assert.strictEqual(signUp.headers.get("x-robots-tag"), "noindex");
    } finally {
      await app.dispose();
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
