import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent } from "@repo/domain";
import { Effect, Layer, Option } from "effect";
import { Dns } from "effect/net";

import { Captcha } from "../account/captcha.ts";
import { Automations } from "../automations/automations-port.ts";
import type { AutomationTriggerSignal } from "../automations/automations-port.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode, PublicPagesUrl } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import {
  SignupForms,
  submitSignupForm,
  updateSignupForm,
} from "./signup-forms.ts";
import type { PublicSignupForm, SavedSignupForm } from "./signup-forms.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const FORM: PublicSignupForm = {
  addressCheckSettings: {
    ...DEFAULT_ADDRESS_CHECK_SETTINGS,
    mx: "off",
  },
  buttonLabel: "Subscribe",
  description: null,
  doubleOptIn: false,
  fields: [
    {
      fieldKey: "company",
      label: "Company",
      required: false,
      type: "text",
    },
  ],
  heading: "Join Newsletter",
  listId: LIST_ID,
  listName: "Newsletter",
  organizationId: ORG_ID,
  organizationName: "Acme",
  slug: "newsletter",
  spamProtection: "none",
  successMessage: "Subscribed",
};

describe("submitSignupForm contact.created and field_changed events (S18-2)", () => {
  it.effect(
    "emits contact.created outbound webhook, field_changed triggers, and list_joined triggers for new signup contacts",
    () =>
      Effect.gen(function* emitsNewSignupEvents() {
        const webhooks: {
          readonly event: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        const triggers: AutomationTriggerSignal[] = [];

        const env = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(BillingAccounts, {}),
          Layer.mock(Captcha, {
            authProvider: "none",
            challenge: { fieldName: "website", kind: "honeypot" },
            siteKeys: { hcaptcha: null, turnstile: null },
            verify: () => Effect.succeed(true),
            verifyProvider: () => Effect.succeed(false),
          }),
          Layer.succeed(
            Dns.Dns,
            Dns.make({
              lookup: () => Effect.succeed([]),
              resolve: () => Effect.succeed([]),
            })
          ),
          Layer.mock(RateLimiter, {
            consume: () =>
              Effect.succeed({
                allowed: true,
                limit: 10,
                remaining: 9,
                resetSeconds: 60,
              }),
          }),
          Layer.mock(SignedTokens, {}),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: (event, payload) =>
              Effect.sync(() => {
                webhooks.push({ event, payload });

                return 1;
              }),
          }),
          Layer.mock(Automations, {
            enrollMatching: (signal) =>
              Effect.sync(() => {
                triggers.push(signal);
              }),
          }),
          Layer.mock(SignupForms, {
            findPublishedBySlug: () => Effect.succeed(Option.some(FORM)),
            subscribe: (
              slug,
              email,
              _flags,
              _onPending,
              _proof,
              _onVerify,
              onSubscribed,
              extras
            ) =>
              Effect.gen(function* mockSubscribe() {
                if (onSubscribed !== undefined) {
                  yield* onSubscribed({
                    contactId: CONTACT_ID,
                    listId: LIST_ID,
                    organizationId: ORG_ID,
                  });
                }

                if (extras?.onContactActivity !== undefined) {
                  yield* extras.onContactActivity({
                    contactId: CONTACT_ID,
                    created: true,
                    email,
                    listIds: [LIST_ID],
                    organizationId: ORG_ID,
                    writtenFields: [
                      {
                        key: "company",
                        value: { type: "text", value: "Acme Co" },
                      },
                    ],
                  });
                }

                return Option.some({
                  doubleOptIn: false,
                  redirectUrl: null,
                  slug,
                });
              }),
          })
        );

        yield* submitSignupForm({
          captchaToken: "",
          customFieldValues: { company: "Acme Co" },
          email: "Ada@Example.com",
          honeypot: "",
          remoteIp: "203.0.113.10",
          slug: "newsletter",
        }).pipe(Effect.provide(env));

        assert.lengthOf(webhooks, 1);
        assert.strictEqual(webhooks[0]?.event, "contact.created");
        assert.deepStrictEqual(webhooks[0]?.payload.data, {
          contactId: CONTACT_ID,
          email: "Ada@Example.com",
          listIds: [LIST_ID],
        });
        assert.deepStrictEqual(triggers, [
          {
            contactId: CONTACT_ID,
            fieldKey: "company",
            kind: "field_changed",
            value: "Acme Co",
          },
          {
            contactId: CONTACT_ID,
            kind: "list_joined",
            listId: LIST_ID,
          },
        ]);
      })
  );

  it.effect(
    "emits field_changed without contact.created when an existing contact populates a new custom field",
    () =>
      Effect.gen(function* emitsFieldChangedForExistingContact() {
        const webhooks: OutboundWebhookEvent[] = [];
        const triggers: AutomationTriggerSignal[] = [];

        const env = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(BillingAccounts, {}),
          Layer.mock(Captcha, {
            authProvider: "none",
            challenge: { fieldName: "website", kind: "honeypot" },
            siteKeys: { hcaptcha: null, turnstile: null },
            verify: () => Effect.succeed(true),
            verifyProvider: () => Effect.succeed(false),
          }),
          Layer.succeed(
            Dns.Dns,
            Dns.make({
              lookup: () => Effect.succeed([]),
              resolve: () => Effect.succeed([]),
            })
          ),
          Layer.mock(RateLimiter, {
            consume: () =>
              Effect.succeed({
                allowed: true,
                limit: 10,
                remaining: 9,
                resetSeconds: 60,
              }),
          }),
          Layer.mock(SignedTokens, {}),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: (event) =>
              Effect.sync(() => {
                webhooks.push(event);

                return 1;
              }),
          }),
          Layer.mock(Automations, {
            enrollMatching: (signal) =>
              Effect.sync(() => {
                triggers.push(signal);
              }),
          }),
          Layer.mock(SignupForms, {
            findPublishedBySlug: () => Effect.succeed(Option.some(FORM)),
            subscribe: (
              slug,
              email,
              _flags,
              _onPending,
              _proof,
              _onVerify,
              _onSubscribed,
              extras
            ) =>
              Effect.gen(function* mockExistingSubscribe() {
                if (extras?.onContactActivity !== undefined) {
                  yield* extras.onContactActivity({
                    contactId: CONTACT_ID,
                    created: false,
                    email,
                    listIds: [LIST_ID],
                    organizationId: ORG_ID,
                    writtenFields: [
                      {
                        key: "company",
                        value: { type: "text", value: "Acme Co" },
                      },
                    ],
                  });
                }

                return Option.some({
                  doubleOptIn: false,
                  redirectUrl: null,
                  slug,
                });
              }),
          })
        );

        yield* submitSignupForm({
          captchaToken: "",
          customFieldValues: { company: "Acme Co" },
          email: "existing@example.com",
          honeypot: "",
          remoteIp: "203.0.113.10",
          slug: "newsletter",
        }).pipe(Effect.provide(env));

        assert.deepStrictEqual(webhooks, []);
        assert.deepStrictEqual(triggers, [
          {
            contactId: CONTACT_ID,
            fieldKey: "company",
            kind: "field_changed",
            value: "Acme Co",
          },
        ]);
      })
  );
});

const savedFormWith = (overrides: Partial<SavedSignupForm>) =>
  ({
    additionalListIds: [],
    buttonLabel: "Subscribe",
    captureUtm: true,
    consentText: null,
    description: null,
    enabled: false,
    fields: [],
    heading: null,
    listId: LIST_ID,
    redirectUrl: null,
    resolvedAdditionalLists: [],
    resolvedFields: [],
    showTrackingOptIn: false,
    slug: "newsletter",
    spamProtection: "hcaptcha",
    successMessage: null,
    ...overrides,
  }) satisfies SavedSignupForm;

describe("updateSignupForm effective spamProtection validation", () => {
  it.effect(
    "rejects enabling a previously disabled hcaptcha List when spamProtection is omitted and siteKeys.hcaptcha is null",
    () =>
      Effect.gen(function* rejectsUnavailableSavedHcaptcha() {
        let updateCalled = false;

        const saved = savedFormWith({
          enabled: false,
          spamProtection: "hcaptcha",
        });

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://pages.example.com",
            separateDomain: false,
          }),
          Layer.mock(Captcha, {
            authProvider: "none",
            challenge: { fieldName: "website", kind: "honeypot" },
            siteKeys: { hcaptcha: null, turnstile: null },
            verify: () => Effect.succeed(true),
            verifyProvider: () => Effect.succeed(false),
          }),
          Layer.mock(SignupForms, {
            get: () => Effect.succeed(saved),
            update: () =>
              Effect.sync(() => {
                updateCalled = true;

                return saved;
              }),
          })
        );

        const failure = yield* updateSignupForm(LIST_ID, {
          enabled: true,
          slug: "newsletter",
        }).pipe(Effect.flip, Effect.provide(env));

        assert.strictEqual(failure._tag, "SignupFormCaptchaUnavailable");

        if (failure._tag === "SignupFormCaptchaUnavailable") {
          assert.strictEqual(failure.provider, "hcaptcha");
        }

        assert.isFalse(updateCalled);
      })
  );

  it.effect(
    "rejects enabling a saved honeypot List in hosted mode when spamProtection is omitted",
    () =>
      Effect.gen(function* rejectsHostedSavedHoneypot() {
        let updateCalled = false;

        const saved = savedFormWith({
          enabled: false,
          spamProtection: "honeypot",
        });

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://pages.example.com",
            separateDomain: true,
          }),
          Layer.mock(Captcha, {
            authProvider: "turnstile",
            challenge: { kind: "turnstile", siteKey: "ts-site-key" },
            siteKeys: { hcaptcha: null, turnstile: "ts-site-key" },
            verify: () => Effect.succeed(true),
            verifyProvider: () => Effect.succeed(true),
          }),
          Layer.mock(SignupForms, {
            get: () => Effect.succeed(saved),
            update: () =>
              Effect.sync(() => {
                updateCalled = true;

                return saved;
              }),
          })
        );

        const failure = yield* updateSignupForm(LIST_ID, {
          enabled: true,
          slug: "newsletter",
        }).pipe(Effect.flip, Effect.provide(env));

        assert.strictEqual(failure._tag, "SignupFormCaptchaRequired");
        assert.isFalse(updateCalled);
      })
  );
});
