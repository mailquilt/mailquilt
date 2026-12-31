import { assert, describe, it } from "@effect/vitest";
import { headingText, richText } from "@mailquilt/core";
import {
  Campaign,
  CampaignAbTest,
  CampaignHtml,
  CampaignIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  TemplateDocument,
} from "@repo/domain";
import type { CampaignDraft, TemplateDocumentValue } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Ref, Schema } from "effect";

import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { Campaigns, updateCampaign } from "./campaigns.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CREATED_AT = DateTime.makeUnsafe("2026-12-31T00:00:00.000Z");

const makeVisualDoc = (options?: {
  readonly bodyText?: string;
  readonly headerLocked?: boolean;
  readonly headerTitle?: string;
}) =>
  Schema.decodeUnknownSync(TemplateDocument)({
    kind: "blocks" as const,
    rows: [
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_header_1",
                props: {
                  align: "left",
                  color: "#ffffff",
                  content: headingText(options?.headerTitle ?? "ACME BRAND"),
                  fontSize: 18,
                  level: 2,
                },
                type: "heading",
              },
            ],
            id: "col_header_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_brand_header",
        props:
          options?.headerLocked === false
            ? { backgroundColor: "#111113" }
            : {
                backgroundColor: "#111113",
                lock: { content: true, design: true },
              },
      },
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_body_1",
                props: {
                  align: "left",
                  color: "#111113",
                  content: richText(options?.bodyText ?? "Editable copy"),
                  fontSize: 15,
                },
                type: "text",
              },
            ],
            id: "col_body_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_body",
        props: { backgroundColor: "#ffffff" },
      },
    ],
    settings: {
      backgroundColor: "#f4f4f5",
      fontFamily: "Arial, sans-serif",
      width: 600,
    },
    version: 7,
  });

const makeCampaign = (
  status: Campaign["status"],
  overrides?: {
    readonly abTest?: Campaign["abTest"];
    readonly document?: TemplateDocumentValue | null;
    readonly format?: Campaign["format"];
  }
) =>
  new Campaign({
    abState: null,
    abTest: overrides?.abTest ?? null,
    archiveSlug: null,
    archivedAt: null,
    createdAt: CREATED_AT,
    defaultLocale: "en",
    document: overrides?.document ?? null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: overrides?.format ?? "html",
    from: { email: "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    localeVariants: [],
    markdown: null,
    pauseDetail: null,
    pauseReason: null,
    preheader: null,
    providerConnectionId: CONN_ID,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 10 },
    replyTo: null,
    revision: 1,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: null,
    sentAt: null,
    status,
    subject: "Subject",
    trackClicks: true,
    trackOpens: true,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  });

describe("Campaign locked-region A/B test guardrails", () => {
  it.effect(
    "enforces locked regions and server-side HTML re-rendering across newly added content A/B variants for non-admins",
    () =>
      Effect.gen(function* enforcesLocksOnNewAbVariants() {
        const lockedDoc = makeVisualDoc({ headerLocked: true });
        const unlockedDoc = makeVisualDoc({ headerLocked: false });

        const validVariantBDoc = makeVisualDoc({
          bodyText: "Variant B copy",
          headerLocked: true,
        });

        const savedDraftRef = yield* Ref.make<
          Option.Option<typeof CampaignDraft.Type>
        >(Option.none());

        const existing = makeCampaign("draft", {
          document: lockedDoc,
          format: "visual",
        });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentMembership, { actor: "member", role: "member" }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(Organizations, {}),
          Layer.mock(Campaigns, {
            get: () => Effect.succeed(existing),
            update: (_id, draft) =>
              Ref.set(savedDraftRef, Option.some(draft)).pipe(
                Effect.as(
                  makeCampaign("draft", {
                    document: draft.document ?? null,
                    format: draft.format ?? "visual",
                  })
                )
              ),
          })
        );

        const unlockedBError = yield* updateCampaign(CAMPAIGN_ID, {
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: lockedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>A</p>"),
                id: "A",
                subject: "Subject A",
              },
              {
                document: unlockedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>Unlocked B</p>"),
                id: "B",
                subject: "Subject B",
              },
            ],
            winningMetric: "verified_human_ctr",
          },
          document: lockedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>A</p>"),
          providerConnectionId: CONN_ID,
          subject: "Subject A",
        }).pipe(Effect.provide(baseLayer), Effect.flip);

        assert.strictEqual(
          unlockedBError._tag,
          "LockedRegionModificationNotAllowed"
        );

        const htmlBError = yield* updateCampaign(CAMPAIGN_ID, {
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: lockedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>A</p>"),
                id: "A",
                subject: "Subject A",
              },
              {
                format: "html",
                html: CampaignHtml.make("<p>Raw HTML B</p>"),
                id: "B",
                subject: "Subject B",
              },
            ],
            winningMetric: "verified_human_ctr",
          },
          document: lockedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>A</p>"),
          providerConnectionId: CONN_ID,
          subject: "Subject A",
        }).pipe(Effect.provide(baseLayer), Effect.flip);

        assert.strictEqual(
          htmlBError._tag,
          "LockedRegionModificationNotAllowed"
        );

        yield* updateCampaign(CAMPAIGN_ID, {
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: lockedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>FORGED_A_HTML</p>"),
                id: "A",
                subject: "Subject A",
              },
              {
                document: validVariantBDoc,
                format: "visual",
                html: CampaignHtml.make("<p>FORGED_B_HTML</p>"),
                id: "B",
                subject: "Subject B",
              },
            ],
            winningMetric: "verified_human_ctr",
          },
          document: lockedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>FORGED_A_HTML</p>"),
          providerConnectionId: CONN_ID,
          subject: "Subject A",
        }).pipe(Effect.provide(baseLayer));

        const savedDraft = yield* Ref.get(savedDraftRef);

        assert.isTrue(Option.isSome(savedDraft));

        const savedVariants =
          Option.isSome(savedDraft) &&
          savedDraft.value.abTest?.axis === "content"
            ? savedDraft.value.abTest.variants
            : [];

        assert.lengthOf(savedVariants, 2);
        assert.notInclude(savedVariants[0]?.html ?? "", "FORGED_A_HTML");
        assert.include(savedVariants[0]?.html ?? "", "ACME BRAND");
        assert.notInclude(savedVariants[1]?.html ?? "", "FORGED_B_HTML");
        assert.include(savedVariants[1]?.html ?? "", "ACME BRAND");
        assert.include(savedVariants[1]?.html ?? "", "Variant B copy");
      })
  );

  it.effect(
    "allows non-admin members to disable a content A/B test or switch to subject_preheader when preserving Variant A's locked visual document",
    () =>
      Effect.gen(function* allowsDisablingLockedContentAbTest() {
        const lockedDocA = makeVisualDoc({
          bodyText: "Variant A body",
          headerLocked: true,
        });

        const lockedDocB = makeVisualDoc({
          bodyText: "Variant B body",
          headerLocked: true,
        });

        const updatedDoc = makeVisualDoc({
          bodyText: "Updated single body",
          headerLocked: true,
        });

        const existing = makeCampaign("draft", {
          abTest: Schema.decodeUnknownSync(CampaignAbTest)({
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: lockedDocA,
                format: "visual",
                html: "<p>A</p>",
                id: "A",
                markdown: null,
                preheader: null,
                subject: "Subject A",
              },
              {
                document: lockedDocB,
                format: "visual",
                html: "<p>B</p>",
                id: "B",
                markdown: null,
                preheader: null,
                subject: "Subject B",
              },
            ],
            winningMetric: "verified_human_ctr",
          }),
          document: lockedDocA,
          format: "visual",
        });

        const savedDraftRef = yield* Ref.make<
          Option.Option<typeof CampaignDraft.Type>
        >(Option.none());

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentMembership, { actor: "member", role: "member" }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(Organizations, {}),
          Layer.mock(Campaigns, {
            get: () => Effect.succeed(existing),
            update: (_id, draft) =>
              Ref.set(savedDraftRef, Option.some(draft)).pipe(
                Effect.as(
                  makeCampaign("draft", {
                    document: draft.document ?? null,
                    format: draft.format ?? "visual",
                  })
                )
              ),
          })
        );

        yield* updateCampaign(CAMPAIGN_ID, {
          abTest: null,
          document: updatedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>FORGED_SINGLE_HTML</p>"),
          providerConnectionId: CONN_ID,
          subject: "Subject A",
        }).pipe(Effect.provide(baseLayer));

        const firstSaved = yield* Ref.get(savedDraftRef);

        assert.isTrue(Option.isSome(firstSaved));

        if (Option.isSome(firstSaved)) {
          assert.notInclude(firstSaved.value.html ?? "", "FORGED_SINGLE_HTML");
          assert.include(firstSaved.value.html ?? "", "ACME BRAND");
          assert.include(firstSaved.value.html ?? "", "Updated single body");
        }

        yield* updateCampaign(CAMPAIGN_ID, {
          abTest: {
            axis: "subject_preheader",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              { id: "A", subject: "Subject A" },
              { id: "B", subject: "Subject B" },
            ],
            winningMetric: "verified_human_ctr",
          },
          document: updatedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>FORGED_SUBJECT_HTML</p>"),
          providerConnectionId: CONN_ID,
          subject: "Subject A",
        }).pipe(Effect.provide(baseLayer));

        const secondSaved = yield* Ref.get(savedDraftRef);

        assert.isTrue(Option.isSome(secondSaved));

        if (Option.isSome(secondSaved)) {
          assert.notInclude(
            secondSaved.value.html ?? "",
            "FORGED_SUBJECT_HTML"
          );
          assert.include(secondSaved.value.html ?? "", "ACME BRAND");
        }

        const strippedErr = yield* updateCampaign(CAMPAIGN_ID, {
          abTest: null,
          format: "html",
          html: CampaignHtml.make("<p>No locks</p>"),
          providerConnectionId: CONN_ID,
          subject: "Subject A",
        }).pipe(Effect.provide(baseLayer), Effect.flip);

        assert.strictEqual(
          strippedErr._tag,
          "LockedRegionModificationNotAllowed"
        );
      })
  );
});
