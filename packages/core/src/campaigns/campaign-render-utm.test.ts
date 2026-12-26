import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  normalizeUtmConfig,
  OrganizationIdSchema,
} from "@repo/domain";
import { Effect, Layer } from "effect";

import { verifyClickToken } from "../delivery/tracking.ts";
import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import {
  compileCampaignTemplate,
  renderCompiledCampaignEmail,
} from "./campaign-render.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const TEST_LAYER = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.mailquilt.example",
    separateDomain: true,
  }),
  Layer.mock(SignedTokens, {
    sign: (purpose, payload) =>
      Effect.succeed(
        `${purpose}:${Buffer.from(payload, "utf-8").toString("base64url")}`
      ),
    verify: (purpose, token) => {
      const encoded = token.slice(purpose.length + 1);

      return Effect.succeed(
        Buffer.from(encoded, "base64url").toString("utf-8")
      );
    },
  })
);

const extractTrackedToken = (html: string) => {
  const match =
    /href="https:\/\/pages\.mailquilt\.example\/t\/c\?token=(?<token>[^"&]+)"/u.exec(
      html
    );

  return match?.groups?.["token"] ?? null;
};

describe("campaign rendering with UTM + click tracking", () => {
  it.effect(
    "injects UTM query params BEFORE click-tracking wraps static links (single-pass path)",
    () =>
      Effect.gen(function* testStaticUtmBeforeTracking() {
        const utmConfig = normalizeUtmConfig({
          campaign: "launch_q4",
          content: "cta_top",
          enabled: true,
          medium: "email",
          source: "mailquilt",
        });

        const compiled = yield* compileCampaignTemplate({
          canTrack: true,
          html: '<p>Hi {{ first_name }}! <a href="https://example.com/blog?ref=1#intro">Read more</a></p>',
          subject: "Launch",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: false,
          utmConfig,
        });

        const rendered = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          email: "ada@example.com",
          fields: { first_name: "Ada" },
          organizationId: ORG_ID,
          preferencesUrl: "https://pages.mailquilt.example/preferences?token=p",
          unsubscribeUrl: "https://pages.mailquilt.example/unsubscribe?token=u",
        });

        const token = extractTrackedToken(rendered.html);
        assert.isNotNull(token);

        if (token !== null) {
          const verified = yield* verifyClickToken(token);
          assert.strictEqual(
            verified.url,
            "https://example.com/blog?ref=1&utm_source=mailquilt&utm_medium=email&utm_campaign=launch_q4&utm_content=cta_top#intro"
          );
        }

        assert.include(rendered.text, "utm_campaign=launch_q4");
        assert.notInclude(rendered.html, "unsubscribe?token=u&amp;utm_source");
      }).pipe(Effect.provide(TEST_LAYER))
  );

  it.effect(
    "injects UTM query params BEFORE click-tracking when merge tags appear inside href",
    () =>
      Effect.gen(function* testDynamicHrefUtmBeforeTracking() {
        const utmConfig = normalizeUtmConfig({
          campaign: "personalized",
          enabled: true,
          medium: "email",
          source: "newsletter",
        });

        const compiled = yield* compileCampaignTemplate({
          canTrack: true,
          html: '<p><a href="https://example.com/u/{{ slug }}?utm_source=custom">Profile</a></p>',
          subject: "Hello",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: false,
          utmConfig,
        });

        const rendered = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_ID,
          email: "ada@example.com",
          fields: { slug: "ada" },
          organizationId: ORG_ID,
          preferencesUrl: "https://pages.mailquilt.example/preferences?token=p",
          unsubscribeUrl: "https://pages.mailquilt.example/unsubscribe?token=u",
        });

        const token = extractTrackedToken(rendered.html);
        assert.isNotNull(token);

        if (token !== null) {
          const verified = yield* verifyClickToken(token);
          assert.strictEqual(
            verified.url,
            "https://example.com/u/ada?utm_source=custom&utm_medium=email&utm_campaign=personalized"
          );
        }
      }).pipe(Effect.provide(TEST_LAYER))
  );
});
