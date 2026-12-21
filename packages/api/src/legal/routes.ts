import { AbuseContact } from "@repo/core";
import { Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { legalHtmlPage, publicPageFooter } from "../public-pages/responses.ts";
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
  const footer = yield* publicPageFooter;

  return legalHtmlPage(renderAbusePage(Option.getOrNull(email), footer));
});

const handleTermsPage = Effect.gen(function* termsPage() {
  return legalHtmlPage(renderTermsPage(yield* publicPageFooter));
});

const handlePrivacyPage = Effect.gen(function* privacyPage() {
  const footer = yield* publicPageFooter;

  return legalHtmlPage(renderPrivacyPage({ footer, hosted: footer.hosted }));
});

const handleAcceptableUsePage = Effect.gen(function* acceptableUsePage() {
  return legalHtmlPage(renderAcceptableUsePage(yield* publicPageFooter));
});

const handleDpaPage = Effect.gen(function* dpaPage() {
  return legalHtmlPage(renderDpaPage(yield* publicPageFooter));
});

const handleSubprocessorsPage = Effect.gen(function* subprocessorsPage() {
  return legalHtmlPage(renderSubprocessorsPage(yield* publicPageFooter));
});

/**
 * Cookieless public abuse-reporting and legal pages:
 * `/abuse`, `/legal/terms`, `/legal/privacy`, `/legal/acceptable-use`,
 * `/legal/dpa`, and `/legal/subprocessors`.
 */
export const LegalRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/abuse", handleAbusePage),
  HttpRouter.add("GET", "/legal/terms", handleTermsPage),
  HttpRouter.add("GET", "/legal/privacy", handlePrivacyPage),
  HttpRouter.add("GET", "/legal/acceptable-use", handleAcceptableUsePage),
  HttpRouter.add("GET", "/legal/dpa", handleDpaPage),
  HttpRouter.add("GET", "/legal/subprocessors", handleSubprocessorsPage)
);
