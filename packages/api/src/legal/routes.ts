import { AbuseContact, DeploymentMode } from "@repo/core";
import { Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { legalHtmlPage } from "../public-pages/responses.ts";
import {
  renderAbusePage,
  renderAcceptableUsePage,
  renderDpaPage,
  renderPrivacyPage,
  renderSubprocessorsPage,
  renderTermsPage,
} from "./pages.ts";

const handleAbusePage = Effect.gen(function* abusePage() {
  const { email } = yield* AbuseContact;

  return legalHtmlPage(renderAbusePage(Option.getOrNull(email)));
});

const handlePrivacyPage = Effect.gen(function* privacyPage() {
  const { hosted } = yield* DeploymentMode;

  return legalHtmlPage(renderPrivacyPage({ hosted }));
});

/**
 * Cookieless public abuse-reporting and legal pages:
 * `/abuse`, `/legal/terms`, `/legal/privacy`, `/legal/acceptable-use`,
 * `/legal/dpa`, and `/legal/subprocessors`.
 */
export const LegalRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/abuse", handleAbusePage),
  HttpRouter.add("GET", "/legal/terms", () =>
    Effect.succeed(legalHtmlPage(renderTermsPage()))
  ),
  HttpRouter.add("GET", "/legal/privacy", handlePrivacyPage),
  HttpRouter.add("GET", "/legal/acceptable-use", () =>
    Effect.succeed(legalHtmlPage(renderAcceptableUsePage()))
  ),
  HttpRouter.add("GET", "/legal/dpa", () =>
    Effect.succeed(legalHtmlPage(renderDpaPage()))
  ),
  HttpRouter.add("GET", "/legal/subprocessors", () =>
    Effect.succeed(legalHtmlPage(renderSubprocessorsPage()))
  )
);
