import { AbuseContact } from "@repo/core";
import { Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { legalHtmlPage, publicPageFooter } from "../public-pages/responses.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";
import {
  renderAbusePage,
  renderAcceptableUsePage,
  renderDpaPage,
  renderPrivacyPage,
  renderSubprocessorsPage,
  renderTermsPage,
} from "./pages.ts";

const MAX_MEMOIZED_LEGAL_PAGES = 64;

const memoizedLegalHtml = new Map<string, string>();

const legalCacheKey = (
  pageName: string,
  footer: PublicPageFooter,
  abuseEmail?: string | null
) =>
  `${pageName}|${footer.hosted ? "1" : "0"}|${footer.showAbuseLink ? "1" : "0"}|${footer.stylesheet ?? ""}|${abuseEmail ?? ""}`;

const cachedLegalHtml = (
  pageName: string,
  footer: PublicPageFooter,
  render: () => string,
  abuseEmail?: string | null
) => {
  const key = legalCacheKey(pageName, footer, abuseEmail);
  const hit = memoizedLegalHtml.get(key);

  if (hit !== undefined) {
    memoizedLegalHtml.delete(key);
    memoizedLegalHtml.set(key, hit);

    return hit;
  }

  const html = render();

  if (memoizedLegalHtml.size >= MAX_MEMOIZED_LEGAL_PAGES) {
    const oldestKey = memoizedLegalHtml.keys().next().value;

    if (oldestKey !== undefined) {
      memoizedLegalHtml.delete(oldestKey);
    }
  }

  memoizedLegalHtml.set(key, html);

  return html;
};

const handleAbusePage = Effect.gen(function* abusePage() {
  const { email } = yield* AbuseContact;
  const footer = yield* publicPageFooter;
  const abuseEmail = Option.getOrNull(email);

  return legalHtmlPage(
    cachedLegalHtml(
      "abuse",
      footer,
      () => renderAbusePage(abuseEmail, footer),
      abuseEmail
    )
  );
});

const handleTermsPage = Effect.gen(function* termsPage() {
  const footer = yield* publicPageFooter;

  return legalHtmlPage(
    cachedLegalHtml("terms", footer, () => renderTermsPage(footer))
  );
});

const handlePrivacyPage = Effect.gen(function* privacyPage() {
  const footer = yield* publicPageFooter;

  return legalHtmlPage(
    cachedLegalHtml("privacy", footer, () =>
      renderPrivacyPage({ footer, hosted: footer.hosted })
    )
  );
});

const handleAcceptableUsePage = Effect.gen(function* acceptableUsePage() {
  const footer = yield* publicPageFooter;

  return legalHtmlPage(
    cachedLegalHtml("acceptable-use", footer, () =>
      renderAcceptableUsePage(footer)
    )
  );
});

const handleDpaPage = Effect.gen(function* dpaPage() {
  const footer = yield* publicPageFooter;

  return legalHtmlPage(
    cachedLegalHtml("dpa", footer, () => renderDpaPage(footer))
  );
});

const handleSubprocessorsPage = Effect.gen(function* subprocessorsPage() {
  const footer = yield* publicPageFooter;

  return legalHtmlPage(
    cachedLegalHtml("subprocessors", footer, () =>
      renderSubprocessorsPage(footer)
    )
  );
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
