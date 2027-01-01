import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
} from "@repo/domain";
import { Effect, Layer } from "effect";

import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import {
  compileAutomationStepTemplate,
  compileCampaignTemplate,
  renderCompiledAutomationEmail,
  renderCompiledCampaignEmail,
} from "./campaign-render.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const STEP_ID = StepIdSchema.make("step_welcome");

const UNSUB_URL = "https://pages.mailquilt.example/unsubscribe?token=u1";
const PREFS_URL = "https://pages.mailquilt.example/preferences?token=p1";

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

describe("per-recipient tracking privacy rendering", () => {
  it.effect(
    "omits open pixel and click redirects on single-pass path when denied while keeping unsubscribe and preference links, without poisoning cached template",
    () =>
      Effect.gen(function* testSinglePass() {
        const compiled = yield* compileCampaignTemplate({
          cacheKey: "privacy-single-pass-test",
          canTrack: true,
          html: '<html><body><p>Hello {{ first_name }}, <a href="https://example.com/offer">read more</a>.</p></body></html>',
          subject: "Newsletter",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        const privateRender = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          clickAllowed: false,
          contactId: CONTACT_ID,
          email: "private@example.com",
          fields: { first_name: "Camille" },
          openAllowed: false,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isFalse(privateRender.html.includes("/t/o?token="));
        assert.isFalse(privateRender.html.includes("/t/c?token="));
        assert.isTrue(
          privateRender.html.includes('href="https://example.com/offer"')
        );
        assert.isTrue(privateRender.html.includes(UNSUB_URL));
        assert.isTrue(privateRender.html.includes(PREFS_URL));

        const optedInRender = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          clickAllowed: true,
          contactId: CONTACT_ID,
          email: "optedin@example.com",
          fields: { first_name: "Marc" },
          openAllowed: true,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isTrue(optedInRender.html.includes("/t/o?token="));
        assert.isTrue(optedInRender.html.includes("/t/c?token="));
        assert.isTrue(optedInRender.html.includes(UNSUB_URL));
        assert.isTrue(optedInRender.html.includes(PREFS_URL));
      }).pipe(Effect.provide(TEST_LAYER))
  );

  it.effect(
    "omits open pixel and click redirects on fallback rewriteLinksForTracking path when denied",
    () =>
      Effect.gen(function* testFallbackPath() {
        const compiled = yield* compileCampaignTemplate({
          cacheKey: "privacy-fallback-test",
          canTrack: true,
          html: '<html><body><a href="https://example.com/{{ path }}">click</a></body></html>',
          subject: "Dynamic Link",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        const privateRender = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          clickAllowed: false,
          contactId: CONTACT_ID,
          email: "private@example.com",
          fields: { path: "guide" },
          openAllowed: false,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isFalse(privateRender.html.includes("/t/o?token="));
        assert.isFalse(privateRender.html.includes("/t/c?token="));
        assert.isTrue(
          privateRender.html.includes('href="https://example.com/guide"')
        );
        assert.isTrue(privateRender.html.includes(UNSUB_URL));
        assert.isTrue(privateRender.html.includes(PREFS_URL));
      }).pipe(Effect.provide(TEST_LAYER))
  );

  it.effect(
    "omits open pixel and click redirects for Automation send steps when denied",
    () =>
      Effect.gen(function* testAutomation() {
        const compiled = yield* compileAutomationStepTemplate({
          cacheKey: "privacy-automation-test",
          canTrack: true,
          html: '<html><body><p>Welcome! <a href="https://example.com/docs">Docs</a></p></body></html>',
          subject: "Welcome",
          text: "Welcome! Docs: https://example.com/docs",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        const privateRender = yield* renderCompiledAutomationEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          automationRunId: RUN_ID,
          automationStepId: STEP_ID,
          clickAllowed: false,
          contactId: CONTACT_ID,
          email: "private@example.com",
          fields: {},
          openAllowed: false,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isFalse(privateRender.html.includes("/t/o?token="));
        assert.isFalse(privateRender.html.includes("/t/c?token="));
        assert.isTrue(
          privateRender.html.includes('href="https://example.com/docs"')
        );
        assert.isTrue(privateRender.html.includes(UNSUB_URL));
        assert.isTrue(privateRender.html.includes(PREFS_URL));
      }).pipe(Effect.provide(TEST_LAYER))
  );
});
