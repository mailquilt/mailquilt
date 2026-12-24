import { AbuseContact } from "@repo/core";
import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";

import { makePrecompressedHtmlCache } from "../public-pages/precompressed.ts";
import {
  precompressedLegalHtmlPage,
  publicFooterCacheKey,
  publicPageFooter,
} from "../public-pages/responses.ts";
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

const memoizedLegalPages = makePrecompressedHtmlCache(MAX_MEMOIZED_LEGAL_PAGES);

const legalCacheKey = (
  pageName: string,
  footer: PublicPageFooter,
  abuseEmail?: string | null
) => `${pageName}|${publicFooterCacheKey(footer)}|${abuseEmail ?? ""}`;

const serveCachedLegalPage = (
  pageName: string,
  render: (footer: PublicPageFooter, abuseEmail: string | null) => string,
  includeAbuseEmail = false
) =>
  Effect.gen(function* renderLegalPage() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const footer = yield* publicPageFooter;

    const abuseEmail = includeAbuseEmail
      ? Option.getOrNull((yield* AbuseContact).email)
      : null;

    const asset = memoizedLegalPages.getOrRender(
      legalCacheKey(pageName, footer, abuseEmail),
      () => render(footer, abuseEmail)
    );

    return precompressedLegalHtmlPage(request, asset);
  });

const handleAbusePage = serveCachedLegalPage(
  "abuse",
  (footer, abuseEmail) => renderAbusePage(abuseEmail, footer),
  true
);

const handleTermsPage = serveCachedLegalPage("terms", (footer) =>
  renderTermsPage(footer)
);

const handlePrivacyPage = serveCachedLegalPage("privacy", (footer) =>
  renderPrivacyPage({ footer, hosted: footer.hosted })
);

const handleAcceptableUsePage = serveCachedLegalPage(
  "acceptable-use",
  (footer) => renderAcceptableUsePage(footer)
);

const handleDpaPage = serveCachedLegalPage("dpa", (footer) =>
  renderDpaPage(footer)
);

const handleSubprocessorsPage = serveCachedLegalPage(
  "subprocessors",
  (footer) => renderSubprocessorsPage(footer)
);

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
