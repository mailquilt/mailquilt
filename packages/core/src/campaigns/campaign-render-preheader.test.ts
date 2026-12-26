import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  estimateDeliveredEmailSize,
  OrganizationIdSchema,
  utf8ByteLength,
} from "@repo/domain";
import { Effect, Layer, Redacted } from "effect";

import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { signedTokensLayer } from "../security/signed-tokens.ts";
import {
  compileCampaignTemplate,
  renderCompiledCampaignEmail,
} from "./campaign-render.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const TEST_KEYS = Redacted.make(
  "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
);

const renderLayers = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: true,
  }),
  signedTokensLayer(TEST_KEYS)
);

describe("campaign preheader rendering and clip-meter parity", () => {
  it.effect(
    "renders merge tags in preheader safely in HTML, excludes preheader from plain text, and invalidates template cache when preheader changes",
    () =>
      Effect.gen(function* verifyPreheaderRender() {
        const html =
          '<!doctype html><html><body><h1>Spring Roast</h1><p>Visit <a href="https://example.com/shop">Shop</a>.</p></body></html>';

        const compiledA = yield* compileCampaignTemplate({
          cacheKey: `preheader-test:${ORG_ID}:${CAMPAIGN_ID}`,
          canTrack: true,
          html,
          preheader:
            'Fresh bags for {{ first_name | default: "friend" }} <VIP>',
          subject: "Spring roast is live",
          trackClicks: true,
          trackingDomain: "track.acme.example",
          trackOpens: true,
        });

        const compiledB = yield* compileCampaignTemplate({
          cacheKey: `preheader-test:${ORG_ID}:${CAMPAIGN_ID}`,
          canTrack: true,
          html,
          preheader: "Different preview text",
          subject: "Spring roast is live",
          trackClicks: true,
          trackingDomain: "track.acme.example",
          trackOpens: true,
        });

        assert.notStrictEqual(compiledA, compiledB);

        const rendered = yield* renderCompiledCampaignEmail(compiledA, {
          addressLine: "Acme Coffee, 123 Main St, Portland, OR",
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          email: "ada@example.com",
          fields: { first_name: "Ada & <b>Co</b>" },
          organizationId: ORG_ID,
          preferencesUrl: "https://pages.acme.example/preferences?token=p1",
          unsubscribeUrl: "https://pages.acme.example/unsubscribe?token=u1",
        });

        assert.include(rendered.html, 'data-mailquilt-preheader="true"');
        assert.include(
          rendered.html,
          "Fresh bags for Ada &amp; &lt;b&gt;Co&lt;/b&gt; &lt;VIP&gt;"
        );
        assert.notInclude(rendered.html, "Ada & <b>Co</b>");
        assert.notInclude(rendered.text, "Fresh bags");
        assert.notInclude(rendered.text, "VIP");
        assert.include(rendered.text, "SPRING ROAST");
      }).pipe(Effect.provide(renderLayers))
  );

  it.effect(
    "estimates post-tracking delivered HTML size within 1% of the real rendered Campaign HTML",
    () =>
      Effect.gen(function* verifyClipMeterParity() {
        const links = Array.from(
          { length: 25 },
          (_, index) =>
            `<p><a href="https://example.com/stories/issue-${index}?utm_source=newsletter">Read story ${index}</a></p>`
        ).join("");

        const html = `<!doctype html><html><body><h1>Weekly Digest</h1>${links}</body></html>`;
        const preheader = "Twenty-five stories from the roastery this week";
        const addressLine = "Acme Coffee, 123 Main St, Portland, OR 97205";

        const compiled = yield* compileCampaignTemplate({
          canTrack: true,
          html,
          preheader,
          subject: "Weekly Digest",
          trackClicks: true,
          trackingDomain: "track.acme.example",
          trackOpens: true,
        });

        const rendered = yield* renderCompiledCampaignEmail(compiled, {
          addressLine,
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          email: "ada@example.com",
          fields: {},
          organizationId: ORG_ID,
          preferencesUrl: `https://pages.acme.example/preferences?token=${"p".repeat(128)}`,
          unsubscribeUrl: `https://pages.acme.example/unsubscribe?token=${"u".repeat(169)}`,
        });

        const actualBytes = utf8ByteLength(rendered.html);

        const estimated = estimateDeliveredEmailSize({
          addressLine,
          html,
          preheader,
          publicPagesOrigin: "https://pages.acme.example",
          trackClicks: true,
          trackingDomain: "track.acme.example",
          trackOpens: true,
        });

        assert.strictEqual(estimated.trackedLinkCount, 25);
        assert.isAtMost(
          Math.abs(estimated.totalBytes - actualBytes),
          Math.ceil(actualBytes * 0.01)
        );
      }).pipe(Effect.provide(renderLayers))
  );

  it.effect(
    "combines RTL locale, legal footer, and preheader cleanly and keeps clip-meter parity within 1%",
    () =>
      Effect.gen(function* verifyCombinedRtlPreheaderAndLegalFooter() {
        const html =
          '<!doctype html><html><body><h1>مرحبا بكم</h1><p><a href="https://example.com/shop">تسوق الآن</a></p></body></html>';

        const preheader = "أحدث المحاصيل المحمصة هذا الأسبوع";
        const addressLine = "Acme Coffee, 123 Main St, Portland, OR 97205";

        const legalFooter =
          "Acme Coffee GmbH · HRB 123456\nUSt-IdNr.: DE123456789";

        const compiled = yield* compileCampaignTemplate({
          canTrack: true,
          html,
          preheader,
          subject: "محصول جديد",
          trackClicks: true,
          trackingDomain: "track.acme.example",
          trackOpens: true,
        });

        const rendered = yield* renderCompiledCampaignEmail(compiled, {
          addressLine,
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          email: "ada@example.com",
          fields: {},
          legalFooter,
          locale: "ar",
          organizationId: ORG_ID,
          preferencesUrl: `https://pages.acme.example/preferences?token=${"p".repeat(128)}`,
          unsubscribeUrl: `https://pages.acme.example/unsubscribe?token=${"u".repeat(169)}`,
        });

        assert.include(rendered.html, '<html lang="ar" dir="rtl">');
        assert.include(rendered.html, 'data-mailquilt-preheader="true"');
        assert.include(rendered.html, preheader);
        assert.include(rendered.html, "Acme Coffee GmbH");
        assert.include(rendered.html, 'dir="rtl"');
        assert.include(rendered.text, "Acme Coffee GmbH");
        assert.notInclude(rendered.text, preheader);

        const actualBytes = utf8ByteLength(rendered.html);

        const estimated = estimateDeliveredEmailSize({
          addressLine,
          html,
          legalFooter,
          locale: "ar",
          preheader,
          publicPagesOrigin: "https://pages.acme.example",
          trackClicks: true,
          trackingDomain: "track.acme.example",
          trackOpens: true,
        });

        assert.isAtMost(
          Math.abs(estimated.totalBytes - actualBytes),
          Math.ceil(actualBytes * 0.01)
        );
      }).pipe(Effect.provide(renderLayers))
  );
});
