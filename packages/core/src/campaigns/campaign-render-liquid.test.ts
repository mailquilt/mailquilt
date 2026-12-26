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
const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");
const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const STEP_ID = StepIdSchema.make("step_send_1");

const JS_SCHEME = `${"java"}script:`;
const JS_XSS_URL = `${JS_SCHEME}alert(1)`;

const renderLayers = Layer.mergeAll(
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: false,
  }),
  Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
  Layer.mock(SignedTokens, {
    sign: () => Effect.succeed("signed-token"),
    signCompact: () => Effect.succeed("1-compact-tag"),
  })
);

describe("compiled Liquid campaign & automation rendering", () => {
  it.effect(
    "evaluates Liquid conditionals per recipient in subject, preheader, and HTML without statically caching dynamic subjects",
    () =>
      Effect.gen(function* rendersLiquidPerRecipient() {
        const compiled = yield* compileCampaignTemplate({
          canTrack: true,
          html: "<html><body>{% if plan == 'pro' %}<p>Welcome Pro {{ first_name | upcase }}! <a href=\"https://example.com/pro\">Portal</a></p>{% else %}<p>Hello {{ first_name | default: 'friend' }}</p>{% endif %}</body></html>",
          preheader:
            "{% if plan == 'pro' %}Pro perks inside{% else %}Check out our update{% endif %}",
          subject:
            "{% if plan == 'pro' %}Pro Update{% else %}Monthly Update{% endif %}",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: false,
        });

        assert.isNull(compiled.sharedSubject);
        assert.isNull(compiled.sharedPreheader);
        assert.isTrue(compiled.htmlHasMergeTags);

        const pro = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 123 Main St",
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_1,
          email: "ada@example.com",
          fields: { first_name: "Ada", plan: "pro" },
          organizationId: ORG_ID,
          preferencesUrl: "https://pages.acme.example/preferences?token=p1",
          unsubscribeUrl: "https://pages.acme.example/unsubscribe?token=u1",
        });

        assert.strictEqual(pro.subject, "Pro Update");
        assert.include(pro.html, "Welcome Pro ADA!");
        assert.include(pro.html, "Pro perks inside");
        assert.include(pro.html, "/t/c?token=signed-token");
        assert.include(pro.text, "Welcome Pro ADA!");

        const free = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 123 Main St",
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_2,
          email: "bob@example.com",
          fields: { plan: "free" },
          organizationId: ORG_ID,
          preferencesUrl: "https://pages.acme.example/preferences?token=p2",
          unsubscribeUrl: "https://pages.acme.example/unsubscribe?token=u2",
        });

        assert.strictEqual(free.subject, "Monthly Update");
        assert.include(free.html, "Hello friend");
        assert.include(free.html, "Check out our update");
        assert.notInclude(free.html, "Welcome Pro");
      }).pipe(Effect.provide(renderLayers))
  );

  it.effect(
    "evaluates Liquid loops over event arrays in Automation Send Steps across HTML and explicit plain text",
    () =>
      Effect.gen(function* rendersAutomationEventLoop() {
        const compiled = yield* compileAutomationStepTemplate({
          cacheKey: `${ORG_ID}:ver_1:${STEP_ID}`,
          canTrack: true,
          html: '<html><body><ul>{% for item in event.items %}<li><a href="{{ item.url }}">{{ item.name }}</a>: {{ item.price | currency: "USD" }}</li>{% endfor %}</ul></body></html>',
          subject:
            "Order {{ event.order_id }} ({{ event.items | size }} items)",
          text: "{% for item in event.items %}{{ forloop.index }}. {{ item.name }} ({{ item.price | currency: 'USD' }})\n{% endfor %}",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: false,
        });

        assert.isNull(compiled.sharedText);

        const rendered = yield* renderCompiledAutomationEmail(compiled, {
          addressLine: "Acme, 123 Main St",
          automationRunId: RUN_ID,
          automationStepId: STEP_ID,
          contactId: CONTACT_1,
          email: "ada@example.com",
          event: {
            items: [
              {
                name: "Pro Plan",
                price: 49.5,
                url: "https://example.com/pro",
              },
              {
                name: "Bad Link",
                price: 10,
                url: JS_XSS_URL,
              },
            ],
            order_id: "ORD-77",
          },
          fields: { first_name: "Ada" },
          organizationId: ORG_ID,
          preferencesUrl: "https://pages.acme.example/preferences?token=p1",
          unsubscribeUrl: "https://pages.acme.example/unsubscribe?token=u1",
        });

        assert.strictEqual(rendered.subject, "Order ORD-77 (2 items)");
        assert.include(rendered.html, "$49.50");
        assert.include(rendered.html, "/t/c?token=signed-token");
        assert.isFalse(rendered.html.toLowerCase().includes(JS_SCHEME));
        assert.include(rendered.text, "1. Pro Plan ($49.50)");
        assert.include(rendered.text, "2. Bad Link ($10.00)");
      }).pipe(Effect.provide(renderLayers))
  );
});
