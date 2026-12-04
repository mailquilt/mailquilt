import { AbuseContact } from "@repo/core";
import { Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { legalHtmlPage } from "../public-pages/responses.ts";
import {
  renderAbusePage,
  renderAcceptableUsePage,
  renderPrivacyPage,
  renderTermsPage,
} from "./pages.ts";

const handleAbusePage = Effect.gen(function* abusePage() {
  const { email } = yield* AbuseContact;

  return legalHtmlPage(renderAbusePage(Option.getOrNull(email)));
});

/**
 * Cookieless public abuse-reporting and legal pages:
 * `/abuse`, `/legal/terms`, `/legal/privacy`, and `/legal/acceptable-use`.
 */
export const LegalRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/abuse", handleAbusePage),
  HttpRouter.add("GET", "/legal/terms", () =>
    Effect.succeed(legalHtmlPage(renderTermsPage()))
  ),
  HttpRouter.add("GET", "/legal/privacy", () =>
    Effect.succeed(legalHtmlPage(renderPrivacyPage()))
  ),
  HttpRouter.add("GET", "/legal/acceptable-use", () =>
    Effect.succeed(legalHtmlPage(renderAcceptableUsePage()))
  )
);
