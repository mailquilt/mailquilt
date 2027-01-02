import { assert, describe, it } from "@effect/vitest";
import {
  AddressCheckSettingsSchema,
  AddressVerificationSettingsSchema,
  BrandKitSchema,
  CampaignAbHoldoutReport,
  CampaignAbTestSummary,
  CampaignAbVariantContent,
  CampaignAbVariantReport,
  CampaignAbVariantSummary,
  CampaignLocaleVariantContent,
  CampaignLocaleVariantSummary,
  CampaignWarmupRamp,
  ClickBotReasonSchema,
  ConsentArtifactPayloadSchema,
  ConsentEventMetadataSchema,
  ConsentUtmSchema,
  ContactFieldKey,
  ContactImport,
  ContactImportMappingSchema,
  ContentBlockRow,
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  DEFAULT_ADDRESS_VERIFICATION_SETTINGS,
  DEFAULT_BRAND_KIT,
  DomainName,
  EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  EventProperties,
  IncomingWebhookMappingSchema,
  LettermintTarget,
  ListIdSchema,
  MailgunTarget,
  McpApprovalPayloadSchema,
  PostmarkTarget,
  ProofingBlockAnchor,
  ProofingBlockAnchorsSchema,
  SegmentDefinitionSchema,
  SignupFormAdditionalListIdsSchema,
  SignupFormFieldsSchema,
  SmtpServer,
  StepIdSchema,
  StoredAbSummary,
  StoredTransactionalAttachment,
  SystemMailerSesAccount,
  TagIdSchema,
  TemplateDocument,
  TemplateLocaleVariant,
  TemplateVariables,
  TransactionalAttachmentMetadata,
  TransactionalCustomHeaders,
  UtmConfigSchema,
} from "@repo/domain";
import { getTableConfig } from "drizzle-orm/pg-core";
import { DateTime, Effect, Schema } from "effect";

import { makeJsonbCodec } from "../src/helpers/jsonb-codec.ts";
import { PendingSignupStateSchema } from "../src/helpers/pending-signup-state.ts";
import {
  decodeAutomationDefinition,
  decodeAutomationGoal,
  decodeAutomationSteps,
  decodeAutomationTrigger,
  decodeAutomationTriggerContext,
  decodeEventPropertyFilter,
  encodeAutomationDefinitionJson,
  encodeAutomationGoalJson,
  encodeAutomationStepsJson,
  encodeAutomationTriggerContextJson,
  encodeAutomationTriggerJson,
  encodeEventPropertyFilterJson,
} from "../src/repositories/automations/shared.ts";
import { decodeStoredIncomingWebhookMapping } from "../src/repositories/incoming-webhooks.ts";
import {
  decodeTrackingDomainCheck,
  encodeTrackingDomainCheck,
} from "../src/repositories/organizations.ts";
import {
  decodeStoredLettermintAccountJson,
  decodeStoredMailgunAccountJson,
  decodeStoredPostmarkAccountJson,
  decodeStoredSendGridAccountJson,
  decodeStoredSesAccountJson,
  encodeAccount,
  encodeLettermintAccount,
  encodeMailgunAccount,
  encodePostmarkAccount,
  encodeSendGridAccount,
} from "../src/repositories/provider-connections.ts";
import {
  decodeSendingDomainCheckJson,
  encodeSendingDomainCheckJson,
} from "../src/repositories/sending-domains.ts";
import * as schema from "../src/schema.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");
const TIMESTAMP = DateTime.makeUnsafe("2026-12-30T12:00:00.000Z");
const TIMESTAMP_ISO = "2026-12-30T12:00:00.000Z";

const parseJson = (serialized: string) =>
  Schema.decodeUnknownSync(Schema.Json)(JSON.parse(serialized));

const roundTripViaJson = <A>(
  encode: (value: A) => Effect.Effect<Schema.Json, unknown>,
  decode: (wire: Schema.Json) => Effect.Effect<A, unknown>,
  sample: A
) =>
  Effect.gen(function* runRoundTrip() {
    const encoded = yield* encode(sample);
    const wire = parseJson(JSON.stringify(encoded));
    const decoded = yield* decode(wire);

    assert.deepStrictEqual(decoded, sample);

    return encoded;
  });

const roundTripSchema = <A, E>(
  targetSchema: Schema.Codec<A, E, never, never>,
  sample: A
) => {
  const codec = makeJsonbCodec(targetSchema);

  return roundTripViaJson(codec.encode, codec.decode, sample);
};

interface JsonbColumnEntry {
  readonly roundTrip: Effect.Effect<void, unknown>;
}

const sampleTrackingDomainCheck = {
  checkedAt: TIMESTAMP,
  cnameTarget: "track.mailquilt.example",
  dnsHost: "cloudflare" as const,
  dnsZoneApex: DomainName.make("acme.example"),
  foundTargets: ["track.mailquilt.example"],
  problem: null,
  status: "verified" as const,
};

const sampleSendingDomainCheck = {
  checkedAt: TIMESTAMP,
  dkim: [
    {
      name: "s1._domainkey.acme.example",
      problem: null,
      selector: "s1",
      status: "pass" as const,
    },
  ] as const,
  dmarc: {
    name: "_dmarc.acme.example",
    policy: "reject" as const,
    problem: null,
    record: "v=DMARC1; p=reject",
    status: "pass" as const,
  },
  dnsHost: "route53" as const,
  dnsZoneApex: DomainName.make("acme.example"),
  returnPath: {
    aligned: true,
    hasMx: true,
    name: "mail.acme.example",
    status: "pass" as const,
  },
  spf: {
    name: "acme.example",
    problem: null,
    record: "v=spf1 include:amazonses.com ~all",
    status: "pass" as const,
  },
  status: "ready" as const,
};

const sampleAutomationDefinition = {
  entryStepId: StepIdSchema.make("wait_until_1"),
  steps: [
    {
      id: StepIdSchema.make("wait_until_1"),
      kind: "wait" as const,
      nextStepId: StepIdSchema.make("send_1"),
      schedule: {
        kind: "until" as const,
        until: TIMESTAMP,
      },
    },
    {
      document: null,
      fromEmail: "news@example.com",
      fromName: "Acme",
      html: "<p>Hello</p>",
      id: StepIdSchema.make("send_1"),
      kind: "send" as const,
      nextStepId: null,
      providerConnectionId: null,
      replyTo: null,
      subject: "Welcome",
      text: null,
      trackClicks: false,
      trackOpens: false,
    },
  ],
  trigger: {
    kind: "list_joined" as const,
    listId: LIST_ID,
    reEntry: "once" as const,
  },
};

const JSONB_COLUMN_REGISTRY = {
  "automation_run_waits.property_filter": {
    roundTrip: Effect.asVoid(
      roundTripViaJson(
        encodeEventPropertyFilterJson,
        decodeEventPropertyFilter,
        {
          operator: "eq",
          propertyKey: "plan",
          value: "pro",
        }
      )
    ),
  },
  "automation_runs.trigger_context": {
    roundTrip: Effect.asVoid(
      roundTripViaJson(
        encodeAutomationTriggerContextJson,
        decodeAutomationTriggerContext,
        {
          eventName: "signed_up",
          eventProperties: { plan: "pro", seats: 3 },
          kind: "event_recorded",
        }
      )
    ),
  },
  "automation_versions.goal": {
    roundTrip: Effect.asVoid(
      roundTripViaJson(encodeAutomationGoalJson, decodeAutomationGoal, {
        conditions: [
          {
            eventName: "order_placed",
            kind: "event_recorded",
            propertyFilter: {
              operator: "gte",
              propertyKey: "total",
              value: 100,
            },
          },
        ],
      })
    ),
  },
  "automation_versions.steps": {
    roundTrip: Effect.gen(function* checkAutomationSteps() {
      const encoded = yield* roundTripViaJson(
        encodeAutomationStepsJson,
        decodeAutomationSteps,
        sampleAutomationDefinition.steps
      );

      assert.isTrue(JSON.stringify(encoded).includes(TIMESTAMP_ISO));
    }),
  },
  "automation_versions.trigger": {
    roundTrip: Effect.asVoid(
      roundTripViaJson(encodeAutomationTriggerJson, decodeAutomationTrigger, {
        kind: "tag_added",
        reEntry: "when_not_active",
        tagId: TAG_ID,
      })
    ),
  },
  "automations.draft_definition": {
    roundTrip: Effect.gen(function* checkAutomationDefinition() {
      const encoded = yield* roundTripViaJson(
        encodeAutomationDefinitionJson,
        decodeAutomationDefinition,
        sampleAutomationDefinition
      );

      assert.isTrue(JSON.stringify(encoded).includes(TIMESTAMP_ISO));
    }),
  },
  "campaigns.ab_summary_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        Schema.NullOr(StoredAbSummary),
        new StoredAbSummary({
          holdout: new CampaignAbHoldoutReport({
            bounced: 0,
            complained: 0,
            delivered: 80,
            failed: 0,
            hardBounced: 0,
            humanClicked: 12,
            rawClicked: 15,
            sent: 80,
            softBounced: 0,
            total: 80,
            unsubscribed: 1,
            verifiedHumanCtr: 0.15,
          }),
          variants: [
            new CampaignAbVariantReport({
              bounced: 0,
              complained: 0,
              delivered: 10,
              failed: 0,
              hardBounced: 0,
              humanClicked: 1,
              rawClicked: 2,
              sent: 10,
              softBounced: 0,
              subject: "Subject A",
              unsubscribed: 0,
              variantId: "A",
              verifiedHumanCtr: 0.1,
            }),
            new CampaignAbVariantReport({
              bounced: 0,
              complained: 0,
              delivered: 10,
              failed: 0,
              hardBounced: 0,
              humanClicked: 2,
              rawClicked: 3,
              sent: 10,
              softBounced: 0,
              subject: "Subject B",
              unsubscribed: 0,
              variantId: "B",
              verifiedHumanCtr: 0.2,
            }),
          ],
        })
      )
    ),
  },
  "campaigns.ab_test_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        Schema.NullOr(CampaignAbTestSummary),
        new CampaignAbTestSummary({
          axis: "subject_preheader",
          evaluationWindowHours: 4,
          samplePercent: 20,
          variants: [
            new CampaignAbVariantSummary({
              id: "A",
              preheader: "Preview A",
              subject: "Subject A",
            }),
            new CampaignAbVariantSummary({
              id: "B",
              preheader: "Preview B",
              subject: "Subject B",
            }),
          ],
          winningMetric: "verified_human_ctr",
        })
      )
    ),
  },
  "campaigns.ab_variant_content_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(Schema.Array(CampaignAbVariantContent)), [
        new CampaignAbVariantContent({
          document: null,
          format: "html",
          html: "<p>Variant B</p>",
          id: "B",
          markdown: null,
        }),
      ])
    ),
  },
  "campaigns.document": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(TemplateDocument), {
        blocks: [{ id: "b1", text: "Welcome", type: "text" }],
        version: 1,
      })
    ),
  },
  "campaigns.locale_variant_content_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        Schema.NullOr(Schema.Array(CampaignLocaleVariantContent)),
        [
          new CampaignLocaleVariantContent({
            html: "<p>Hallo Welt</p>",
            locale: "de",
            markdown: null,
          }),
        ]
      )
    ),
  },
  "campaigns.locale_variants_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        Schema.NullOr(Schema.Array(CampaignLocaleVariantSummary)),
        [
          new CampaignLocaleVariantSummary({
            locale: "de",
            preheader: "Vorschau",
            subject: "Willkommen",
          }),
        ]
      )
    ),
  },
  "campaigns.utm_config_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(UtmConfigSchema, {
        campaign: "spring_launch",
        content: "hero_cta",
        enabled: true,
        medium: "email",
        overwriteExisting: false,
        source: "newsletter",
        term: null,
      })
    ),
  },
  "campaigns.warmup_ramp_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        Schema.NullOr(CampaignWarmupRamp),
        new CampaignWarmupRamp({
          dailyLimits: [500, 2000, 10_000],
          intervalHours: 24,
          preset: "standard",
        })
      )
    ),
  },
  "contact_events.properties": {
    roundTrip: Effect.asVoid(
      roundTripSchema(EventProperties, {
        active: true,
        amount: 49.95,
        coupon: null,
        plan: "pro",
      })
    ),
  },
  "contact_import_rows.values": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Array(Schema.String), [
        "ada@example.com",
        "Acme",
        "pro",
      ])
    ),
  },
  "contact_imports.headers": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Array(Schema.String), ["email", "company", "plan"])
    ),
  },
  "contact_imports.list_ids": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Array(ListIdSchema), [LIST_ID])
    ),
  },
  "contact_imports.mapping": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(ContactImportMappingSchema), {
        attributesColumn: null,
        emailColumn: 0,
        fields: { company: 1 },
        tagsColumn: 2,
      })
    ),
  },
  "contact_imports.preview_summary": {
    roundTrip: Effect.asVoid(
      roundTripSchema(ContactImport.fields.previewSummary, {
        ...EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY,
        detectedTagCount: 2,
        sampleTags: ["vip", "founder"],
        subscribed: 10,
      })
    ),
  },
  "contact_imports.sample_rows": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Array(Schema.Array(Schema.String)), [
        ["ada@example.com", "Acme"],
      ])
    ),
  },
  "contact_imports.source_files": {
    roundTrip: Effect.asVoid(
      roundTripSchema(ContactImport.fields.sourceFiles, [
        {
          disposition: "subscribed",
          name: "subscribed_members.csv",
          rowCount: 10,
        },
      ])
    ),
  },
  "content_blocks.row_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(ContentBlockRow), {
        columns: [
          {
            blocks: [
              {
                id: "blk_1",
                props: { content: { content: [], type: "doc" } },
                type: "text",
              },
            ],
            id: "col_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_1",
        props: {
          syncedRowId: "blk_01h455vb4pex5vsknk084sn02q",
          syncedRowName: "Brand footer",
        },
      })
    ),
  },
  "incoming_webhook_samples.headers_scrubbed": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Record(Schema.String, Schema.String), {
        "content-type": "application/json",
        "x-signature": "[redacted]",
      })
    ),
  },
  "incoming_webhook_samples.payload": {
    roundTrip: Effect.sync(() => {
      const sample = {
        data: { email: "ada@example.com", tags: ["vip"] },
        ok: true,
      };

      assert.deepStrictEqual(parseJson(JSON.stringify(sample)), sample);
    }),
  },
  "incoming_webhooks.mapping": {
    roundTrip: Effect.gen(function* checkIncomingWebhookMapping() {
      yield* roundTripSchema(IncomingWebhookMappingSchema, {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        customFields: { company: "data.company" },
        deduplication: { header: "webhook-id", source: "header" },
        emailPath: "data.email",
        eventRouting: {
          path: "event_type",
          properties: { plan: "data.plan" },
          rules: [
            {
              incomingEvent: "transaction.payment_failed",
              mailquiltEvent: "payment_failed",
            },
          ],
          source: "body",
        },
        fallbackEmailPaths: ["data.billing_details.email"],
        listId: LIST_ID,
        tagIds: [TAG_ID],
      });

      const legacyDecoded = yield* decodeStoredIncomingWebhookMapping(
        parseJson(
          JSON.stringify({
            customFields: { company: "data.company" },
            dynamicTagPath: null,
            emailPath: "data.email",
            event: null,
            listId: LIST_ID,
            tagIds: [TAG_ID],
          })
        )
      );

      assert.deepStrictEqual(legacyDecoded, {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        customFields: { company: "data.company" },
        emailPath: "data.email",
        listId: LIST_ID,
        tagIds: [TAG_ID],
      });
    }),
  },
  "instance.system_mailer_settings": {
    roundTrip: Effect.gen(function* checkSystemMailerSettings() {
      yield* roundTripSchema(SystemMailerSesAccount, { region: "us-east-1" });
      yield* roundTripSchema(MailgunTarget, {
        domain: DomainName.make("mg.acme.example"),
        region: "us",
      });
      yield* roundTripSchema(PostmarkTarget, {
        messageStream: "outbound",
        streamType: "transactional",
      });
      yield* roundTripSchema(LettermintTarget, {
        broadcastRoute: "broadcast",
        sandboxRoute: null,
        transactionalRoute: "transactional",
      });
      yield* roundTripSchema(SmtpServer, {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
      });
    }),
  },
  "integrations.settings": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        AddressVerificationSettingsSchema,
        DEFAULT_ADDRESS_VERIFICATION_SETTINGS
      )
    ),
  },
  "organizations.address_check_settings": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        AddressCheckSettingsSchema,
        DEFAULT_ADDRESS_CHECK_SETTINGS
      )
    ),
  },
  "organizations.brand_kit_json": {
    roundTrip: Effect.gen(function* checkBrandKitJson() {
      yield* roundTripSchema(BrandKitSchema, {
        ...DEFAULT_BRAND_KIT,
        enforceBrandInCheck: false,
        lockEmailStyleForMembers: true,
        logoUrl: "https://cdn.example.com/logo.png",
        maxHtmlKilobytes: 150,
        socialLinks: [{ label: "Docs", url: "https://docs.example.com" }],
      });

      const legacyDecoded = yield* makeJsonbCodec(BrandKitSchema).decode(
        parseJson(
          JSON.stringify({
            accentColor: "#b45309",
            backgroundColor: "#faf8f5",
            fontFamily: "system-sans",
            footerAddress: "123 Cedar Lane",
            logoUrl: null,
            primaryColor: "#1f2937",
            socialLinks: [],
            textColor: "#18181b",
          })
        )
      );

      assert.strictEqual(legacyDecoded.enforceBrandInCheck, true);
      assert.strictEqual(legacyDecoded.lockEmailStyleForMembers, false);
      assert.strictEqual(legacyDecoded.maxHtmlKilobytes, 102);
    }),
  },
  "link_triggers.actions": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Array(Schema.Json), [
        { tagId: TAG_ID, type: "add_tag" },
      ])
    ),
  },
  "organizations.public_pages_domain_last_check": {
    roundTrip: Effect.gen(function* checkPublicPagesDomainLastCheck() {
      const encoded = yield* roundTripViaJson(
        encodeTrackingDomainCheck,
        decodeTrackingDomainCheck,
        sampleTrackingDomainCheck
      );

      assert.strictEqual(
        Schema.is(Schema.Struct({ checkedAt: Schema.String }))(encoded),
        true
      );
    }),
  },
  "organizations.tracking_domain_last_check": {
    roundTrip: Effect.gen(function* checkTrackingDomainLastCheck() {
      const encoded = yield* roundTripViaJson(
        encodeTrackingDomainCheck,
        decodeTrackingDomainCheck,
        sampleTrackingDomainCheck
      );

      assert.strictEqual(
        Schema.is(Schema.Struct({ checkedAt: Schema.String }))(encoded),
        true
      );
    }),
  },
  "outbound_webhook_deliveries.payload": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Json, {
        data: { email: "ada@example.com" },
        event: "contact.created",
      })
    ),
  },
  "provider_webhook_deliveries.retry_payload": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(Schema.Json), {
        events: [{ kind: "hard_bounce", providerMessageId: "msg-1" }],
      })
    ),
  },
  "proofing_versions.block_anchors_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(ProofingBlockAnchorsSchema, [
        new ProofingBlockAnchor({
          id: "blk_hero",
          index: 1,
          kind: "block",
          label: "Hero headline",
        }),
        new ProofingBlockAnchor({
          id: "blk_cta",
          index: 2,
          kind: "block",
          label: "Primary button",
        }),
      ])
    ),
  },
  "provider_connections.settings": {
    roundTrip: Effect.gen(function* checkProviderConnectionSettings() {
      const sesAccount = {
        authMode: "access-key" as const,
        configurationSetName: "mailquilt-events",
        region: "us-east-1",
        roleArn: null,
        snsConfirmedAt: TIMESTAMP,
        tenantName: "client-acme",
      };

      const encodedSes = yield* roundTripViaJson(
        encodeAccount,
        decodeStoredSesAccountJson,
        sesAccount
      );

      assert.strictEqual(
        Schema.is(Schema.Struct({ snsConfirmedAt: Schema.String }))(encodedSes),
        true
      );

      const legacySes = yield* decodeStoredSesAccountJson(
        parseJson(JSON.stringify({ region: "eu-west-1" }))
      );

      assert.deepStrictEqual(legacySes, {
        authMode: "access-key",
        configurationSetName: null,
        region: "eu-west-1",
        roleArn: null,
        snsConfirmedAt: null,
        tenantName: null,
      });

      yield* roundTripViaJson(
        encodeMailgunAccount,
        decodeStoredMailgunAccountJson,
        {
          domain: DomainName.make("mg.acme.example"),
          region: "eu",
          webhookConfigured: true,
        }
      );

      yield* roundTripViaJson(
        encodePostmarkAccount,
        decodeStoredPostmarkAccountJson,
        {
          messageStream: "broadcast",
          streamType: "broadcast",
          webhookConfigured: true,
        }
      );

      yield* roundTripViaJson(
        encodeSendGridAccount,
        decodeStoredSendGridAccountJson,
        {
          webhookConfigured: true,
          webhookId: "wh_123",
        }
      );

      yield* roundTripViaJson(
        encodeLettermintAccount,
        decodeStoredLettermintAccountJson,
        {
          broadcastRoute: "broadcast",
          sandboxRoute: "sandbox",
          transactionalRoute: "transactional",
          webhookConfigured: true,
        }
      );

      yield* roundTripSchema(SmtpServer, {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
      });
    }),
  },
  "consent_artifacts.payload": {
    roundTrip: Effect.asVoid(
      roundTripSchema(ConsentArtifactPayloadSchema, {
        additionalLists: [],
        collectedFields: [
          { key: "email", label: "Email", required: true, type: "email" },
        ],
        confirmationEmail: null,
        consentText: "I agree to receive updates.",
        kind: "signup_form",
        legalFooter: null,
        listId: LIST_ID,
        listName: "Weekly",
        locale: "en",
        version: 1,
      })
    ),
  },
  "contact_consent_events.metadata": {
    roundTrip: Effect.all([
      roundTripSchema(Schema.NullOr(ConsentEventMetadataSchema), {
        clickProfilingAllowed: true,
        openPixelAllowed: false,
        previousClickProfilingAllowed: null,
        previousOpenPixelAllowed: null,
      }),
      roundTripSchema(Schema.NullOr(ConsentEventMetadataSchema), {
        reason: "User withdrew consent via DPDPA portal",
        withdrawalId: "wd_01",
      }),
    ]).pipe(Effect.asVoid),
  },
  "contact_consent_events.utm": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(ConsentUtmSchema), {
        campaign: "spring",
        source: "newsletter",
      })
    ),
  },
  "delivery_events.bot_reasons": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(Schema.Array(ClickBotReasonSchema)), [
        "prefetch_header",
        "rapid_link_burst",
      ])
    ),
  },
  "lists.signup_form_additional_list_ids": {
    roundTrip: Effect.asVoid(
      roundTripSchema(SignupFormAdditionalListIdsSchema, [LIST_ID])
    ),
  },
  "lists.signup_form_fields": {
    roundTrip: Effect.asVoid(
      roundTripSchema(SignupFormFieldsSchema, [
        {
          fieldKey: ContactFieldKey.make("first_name"),
          label: "First name",
          required: true,
        },
      ])
    ),
  },
  "segments.definition": {
    roundTrip: Effect.asVoid(
      roundTripSchema(SegmentDefinitionSchema, {
        match: "all",
        rules: [
          { kind: "opted_out", operator: "eq", value: false },
          {
            kind: "group",
            match: "any",
            rules: [
              { kind: "tag", operator: "has", tagId: TAG_ID },
              {
                kind: "list_subscription",
                listId: LIST_ID,
                operator: "subscribed",
              },
            ],
          },
        ],
      })
    ),
  },
  "sending_domains.last_check": {
    roundTrip: Effect.gen(function* checkSendingDomainLastCheck() {
      const encoded = yield* roundTripViaJson(
        encodeSendingDomainCheckJson,
        decodeSendingDomainCheckJson,
        sampleSendingDomainCheck
      );

      assert.strictEqual(
        Schema.is(Schema.Struct({ checkedAt: Schema.String }))(encoded),
        true
      );

      const {
        dnsHost: _,
        dnsZoneApex: __,
        ...legacyWire
      } = sampleSendingDomainCheck;

      const decodedLegacy = yield* decodeSendingDomainCheckJson(
        parseJson(
          JSON.stringify({
            ...legacyWire,
            checkedAt: TIMESTAMP_ISO,
          })
        )
      );

      assert.strictEqual(decodedLegacy.dnsHost, "unknown");
      assert.isNull(decodedLegacy.dnsZoneApex);
    }),
  },
  "template_versions.document": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(TemplateDocument), {
        blocks: [{ id: "b1", text: "Welcome", type: "text" }],
        version: 1,
      })
    ),
  },
  "template_versions.locale_variants_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(Schema.Array(TemplateLocaleVariant)), [
        new TemplateLocaleVariant({
          html: "<p>Hallo Welt</p>",
          locale: "de",
          markdown: null,
          mjml: null,
          preheader: "Vorschau",
          subject: "Willkommen",
          text: "Hallo Welt",
        }),
      ])
    ),
  },
  "template_versions.required_variables": {
    roundTrip: Effect.asVoid(
      roundTripSchema(TemplateVariables, [
        {
          description: "Recipient first name",
          key: "first_name",
          required: true,
          type: "string",
        },
        {
          description: null,
          key: "order.total",
          required: false,
          type: "number",
        },
      ])
    ),
  },
  "templates.document": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(TemplateDocument), {
        blocks: [{ id: "b1", text: "Welcome", type: "text" }],
        version: 1,
      })
    ),
  },
  "templates.locale_variants_json": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(Schema.Array(TemplateLocaleVariant)), [
        new TemplateLocaleVariant({
          html: "<p>Hallo Welt</p>",
          locale: "de",
          markdown: null,
          mjml: null,
          preheader: "Vorschau",
          subject: "Willkommen",
          text: "Hallo Welt",
        }),
      ])
    ),
  },
  "mcp_approval_requests.payload_json": {
    roundTrip: Effect.all([
      roundTripSchema(McpApprovalPayloadSchema, {
        campaignName: "Launch Campaign",
        fromEmail: "news@acme.example",
        kind: "campaign_start",
        preflightSummary: "Ready: 120 recipients, DKIM/DMARC verified.",
        recipientCount: 120,
        snapshotDigest:
          "0000000000000000000000000000000000000000000000000000000000000000",
        subject: "Spring launch",
      }),
      roundTripSchema(McpApprovalPayloadSchema, {
        campaignName: "Scheduled Launch",
        fromEmail: "news@acme.example",
        kind: "campaign_schedule",
        preflightSummary: "Ready: 120 recipients, DKIM/DMARC verified.",
        recipientCount: 120,
        sendAt: TIMESTAMP,
        snapshotDigest:
          "0000000000000000000000000000000000000000000000000000000000000000",
        subject: "Spring launch",
        timeZone: "UTC",
      }),
      roundTripSchema(McpApprovalPayloadSchema, {
        automationName: "Welcome sequence",
        kind: "automation_activate",
        preflightSummary: "Valid acyclic graph with 3 steps.",
        snapshotDigest:
          "0000000000000000000000000000000000000000000000000000000000000000",
        stepCount: 3,
        triggerSummary: "Subscribed to Newsletter",
      }),
    ]).pipe(Effect.asVoid),
  },
  "sunset_policies.excluded_list_ids": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Array(ListIdSchema), [LIST_ID])
    ),
  },
  "templates.required_variables": {
    roundTrip: Effect.asVoid(
      roundTripSchema(TemplateVariables, [
        {
          description: "Recipient first name",
          key: "first_name",
          required: true,
          type: "string",
        },
      ])
    ),
  },
  "transactional_messages.attachment_metadata": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.Array(TransactionalAttachmentMetadata), [
        {
          contentId: null,
          contentType: "application/pdf",
          disposition: "attachment",
          filename: "receipt.pdf",
          sizeBytes: 128,
        },
        {
          contentId: "logo@acme.example",
          contentType: "image/png",
          disposition: "inline",
          filename: "logo.png",
          sizeBytes: 64,
        },
      ])
    ),
  },
  "transactional_messages.attachments": {
    roundTrip: Effect.asVoid(
      roundTripSchema(
        Schema.NullOr(Schema.Array(StoredTransactionalAttachment)),
        [
          {
            contentBase64: "aGVsbG8=",
            contentId: null,
            contentType: "application/pdf",
            disposition: "attachment",
            filename: "receipt.pdf",
            sizeBytes: 5,
          },
        ]
      )
    ),
  },
  "subscriptions.pending_signup_state": {
    roundTrip: Effect.asVoid(
      roundTripSchema(Schema.NullOr(PendingSignupStateSchema), {
        contactCreated: true,
        customFields: { company: "Acme", opted: true, seats: 5 },
        locale: "fr-CA",
        trackingOptIn: true,
        upgradeToExpress: true,
      })
    ),
  },
  "transactional_messages.custom_headers": {
    roundTrip: Effect.asVoid(
      roundTripSchema(TransactionalCustomHeaders, {
        "In-Reply-To": "<msg-1@example.com>",
        "X-Entity-Ref-ID": "order-42",
      })
    ),
  },
} satisfies Readonly<Record<string, JsonbColumnEntry>>;

const discoverSchemaJsonbColumns = () => {
  const columns: string[] = [];

  for (const table of Object.values(schema)) {
    const config = getTableConfig(table);

    for (const column of config.columns) {
      if (column.columnType === "PgJsonb") {
        columns.push(`${config.name}.${column.name}`);
      }
    }
  }

  return columns.toSorted();
};

describe("Postgres JSONB column codec registry", () => {
  it("registers every jsonb column declared in packages/db/src/schema.ts", () => {
    const discovered = discoverSchemaJsonbColumns();
    const registered = Object.keys(JSONB_COLUMN_REGISTRY).toSorted();

    assert.isAbove(discovered.length, 0);
    assert.deepStrictEqual(registered, discovered);
  });

  it.effect(
    "round-trips every registered jsonb column codec through JSON.parse(JSON.stringify(...))",
    () =>
      Effect.forEach(
        Object.entries(JSONB_COLUMN_REGISTRY),
        ([, entry]) => entry.roundTrip
      )
  );
});
