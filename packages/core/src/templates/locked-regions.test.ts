import { assert, describe, it } from "@effect/vitest";
import {
  effectiveLock,
  headingText,
  loadBlocksDocument,
  richText,
} from "@mailquilt/core";
import { CONTENT_PROP_KEYS } from "@mailquilt/core/internal";
import {
  AbVariantIdSchema,
  Campaign,
  CampaignHtml,
  CampaignIdSchema,
  ContentBlock,
  ContentBlockIdSchema,
  effectiveLockConfig,
  LOCK_CONTENT_PROP_KEYS,
  LockedRegionModificationNotAllowed,
  OrganizationIdSchema,
  restoreLockedRegions,
  SyncContentBlockResult,
  Template,
  TemplateIdSchema,
  TemplateVersion,
  TemplateVersionIdSchema,
  validateLockedRegions,
} from "@repo/domain";
import type { TemplateDocumentValue } from "@repo/domain";
import { DateTime, Effect, Layer } from "effect";

import { Campaigns, updateCampaign } from "../campaigns/campaigns.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { ContentBlocks, syncVisualContentBlock } from "./content-blocks.ts";
import type { NormalizedSyncVisualRowInput } from "./content-blocks.ts";
import { applyAndRenderSyncedVisualRow } from "./synced-row.ts";
import {
  rollbackTemplateVersion,
  Templates,
  updateTemplate,
} from "./templates.ts";
import type { NormalizedTemplateInput } from "./templates.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const TPL_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const VER_ID = TemplateVersionIdSchema.make("tpv_01h455vb4pex5vsknk084sn02q");
const CMP_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const NOW = DateTime.makeUnsafe("2026-06-01T12:00:00Z");

const makeVisualDoc = (options?: {
  readonly headerLocked?: boolean;
  readonly headerTitle?: string;
  readonly bodyText?: string;
}) => ({
  kind: "blocks" as const,
  rows: [
    {
      columns: [
        {
          blocks: [
            {
              id: "blk_header",
              props: {
                align: "left",
                color: "#ffffff",
                content: headingText(options?.headerTitle ?? "FERNHILL"),
                fontSize: 18,
                level: 2,
              },
              type: "heading",
            },
          ],
          id: "col_header",
          props: {},
          width: 100,
        },
      ],
      id: "row_header",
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
              id: "blk_body",
              props: {
                align: "left",
                color: "#111113",
                content: richText(options?.bodyText ?? "Unlocked body"),
                fontSize: 15,
              },
              type: "text",
            },
          ],
          id: "col_body",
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

const makeStoredTemplate = (doc: TemplateDocumentValue) =>
  new Template({
    createdAt: NOW,
    defaultLocale: "en",
    document: doc,
    format: "visual",
    hasUnpublishedChanges: false,
    html: CampaignHtml.make("<p>Stored</p>"),
    id: TPL_ID,
    locales: [],
    localeVariants: [],
    markdown: null,
    mjml: null,
    name: "Brand Newsletter",
    publishedVersionId: VER_ID,
    publishedVersionNumber: 1,
    requiredVariables: [],
    revision: 2,
    subject: "Hello",
    text: "Stored",
    updatedAt: NOW,
  });

const makeTemplatesLayer = (
  storedDoc: TemplateDocumentValue,
  versionDoc: TemplateDocumentValue
) =>
  Layer.mock(Templates, {
    get: () => Effect.succeed(makeStoredTemplate(storedDoc)),
    getVersion: () =>
      Effect.succeed(
        new TemplateVersion({
          createdAt: NOW,
          defaultLocale: "en",
          document: versionDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Version</p>"),
          id: VER_ID,
          locales: [],
          localeVariants: [],
          markdown: null,
          mjml: null,
          note: null,
          requiredVariables: [],
          subject: "Hello",
          templateId: TPL_ID,
          text: "Version",
          versionNumber: 1,
        })
      ),
    rollback: () => Effect.succeed(makeStoredTemplate(versionDoc)),
    update: (_id, input) =>
      Effect.succeed(
        new Template({
          ...makeStoredTemplate(input.document ?? storedDoc),
          revision: 3,
        })
      ),
  });

const makeCampaignsLayer = (storedDoc: TemplateDocumentValue) => {
  const storedCampaign = new Campaign({
    abState: null,
    abTest: null,
    archivedAt: null,
    archiveSlug: null,
    createdAt: NOW,
    defaultLocale: "en",
    document: storedDoc,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "visual",
    from: { email: "news@fernhill.example", name: "Fernhill" },
    html: CampaignHtml.make("<p>Stored</p>"),
    id: CMP_ID,
    listIds: [],
    localeVariants: [],
    markdown: null,
    pauseDetail: null,
    pauseReason: null,
    preheader: null,
    providerConnectionId: null,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 0 },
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
    status: "draft",
    subject: "Spring drop",
    trackClicks: false,
    trackOpens: false,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  });

  return Layer.mock(Campaigns, {
    get: () => Effect.succeed(storedCampaign),
    update: (_id, draft) =>
      Effect.succeed(
        new Campaign({
          ...storedCampaign,
          document: draft.document ?? null,
          revision: 2,
        })
      ),
  });
};

const makeColumnDoc = (
  columns: readonly {
    readonly blocks: readonly TemplateDocumentValue[];
    readonly id: string;
    readonly width: number;
  }[]
) =>
  ({
    kind: "blocks",
    rows: [
      {
        columns: columns.map((col) => ({
          blocks: col.blocks,
          id: col.id,
          props: {},
          width: col.width,
        })),
        id: "row_mixed",
        props: {},
      },
    ],
    settings: {
      backgroundColor: "#f4f4f5",
      fontFamily: "Arial, sans-serif",
      width: 600,
    },
    version: 7,
  }) satisfies TemplateDocumentValue;

const makeOpenTextBlock = (copy: string) => ({
  id: "blk_open",
  props: { content: richText(copy) },
  type: "text",
});

describe("locked brand region enforcement in @repo/core", () => {
  it("stays in exact parity with @mailquilt/core CONTENT_PROP_KEYS and effectiveLock", () => {
    assert.deepStrictEqual(
      [...LOCK_CONTENT_PROP_KEYS].toSorted(),
      [...CONTENT_PROP_KEYS].toSorted()
    );

    const configs = [
      undefined,
      {},
      { content: true },
      { design: true },
      { content: true, design: true },
    ];

    for (const rowLock of configs) {
      for (const blockLock of configs) {
        assert.deepStrictEqual(
          effectiveLockConfig(rowLock, blockLock),
          effectiveLock(rowLock, blockLock)
        );
      }
    }
  });

  it.effect(
    "rejects locked-region edits on template update for members and API keys while allowing admins",
    () =>
      Effect.gen(function* testTemplateLockEnforcement() {
        const storedDoc = makeVisualDoc({ headerLocked: true });

        const tamperedDoc = makeVisualDoc({
          headerLocked: true,
          headerTitle: "TAMPERED",
        });

        const allowedDoc = makeVisualDoc({
          bodyText: "Member updated unlocked body",
          headerLocked: true,
        });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          makeTemplatesLayer(storedDoc, makeVisualDoc({ headerLocked: false }))
        );

        const memberFailure = yield* updateTemplate(TPL_ID, {
          document: tamperedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Tampered</p>"),
          name: "Brand Newsletter",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "member",
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          memberFailure._tag,
          "LockedRegionModificationNotAllowed"
        );

        const apiKeyFailure = yield* updateTemplate(TPL_ID, {
          document: tamperedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Tampered</p>"),
          name: "Brand Newsletter",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "api",
                role: "member",
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          apiKeyFailure._tag,
          "LockedRegionModificationNotAllowed"
        );

        const memberUnlockedEdit = yield* updateTemplate(TPL_ID, {
          document: allowedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Allowed</p>"),
          name: "Brand Newsletter",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "member",
              })
            )
          )
        );

        assert.strictEqual(memberUnlockedEdit.revision, 3);

        const adminEdit = yield* updateTemplate(TPL_ID, {
          document: tamperedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Admin edit</p>"),
          name: "Brand Newsletter",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "admin",
              })
            )
          )
        );

        assert.strictEqual(adminEdit.revision, 3);
      })
  );

  it.effect(
    "blocks non-admin template rollback that would unlock or alter a locked brand region",
    () =>
      Effect.gen(function* testRollbackLockEnforcement() {
        const storedDoc = makeVisualDoc({ headerLocked: true });
        const historicalUnlockedDoc = makeVisualDoc({ headerLocked: false });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          makeTemplatesLayer(storedDoc, historicalUnlockedDoc)
        );

        const memberRollbackError = yield* rollbackTemplateVersion(
          TPL_ID,
          VER_ID,
          {}
        ).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "member",
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          memberRollbackError._tag,
          "LockedRegionModificationNotAllowed"
        );

        const ownerRollback = yield* rollbackTemplateVersion(
          TPL_ID,
          VER_ID,
          {}
        ).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "owner",
              })
            )
          )
        );

        assert.strictEqual(ownerRollback.id, TPL_ID);
      })
  );

  it.effect(
    "enforces locked brand regions on campaign draft updates for members and API keys",
    () =>
      Effect.gen(function* testCampaignLockEnforcement() {
        const storedDoc = makeVisualDoc({ headerLocked: true });

        const tamperedDoc = makeVisualDoc({
          headerLocked: true,
          headerTitle: "CHANGED",
        });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(Organizations, {}),
          makeCampaignsLayer(storedDoc)
        );

        const memberError = yield* updateCampaign(CMP_ID, {
          document: tamperedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Changed</p>"),
          providerConnectionId: null,
          subject: "Spring drop",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "member",
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          memberError._tag,
          "LockedRegionModificationNotAllowed"
        );

        const formatBypassError = yield* updateCampaign(CMP_ID, {
          format: "html",
          html: CampaignHtml.make("<p>Bypass</p>"),
          providerConnectionId: null,
          subject: "Spring drop",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "api",
                role: "member",
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          formatBypassError._tag,
          "LockedRegionModificationNotAllowed"
        );

        const adminUpdate = yield* updateCampaign(CMP_ID, {
          document: tamperedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Admin</p>"),
          providerConnectionId: null,
          subject: "Spring drop",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "admin",
              })
            )
          )
        );

        assert.strictEqual(adminUpdate.revision, 2);
      })
  );

  it.effect(
    "re-renders template html and text server-side on locked visual docs and pins expectedRevision for non-admins",
    () =>
      Effect.gen(function* testTemplateServerRenderAndRevision() {
        const storedDoc = makeVisualDoc({ headerLocked: true });

        const allowedDoc = makeVisualDoc({
          bodyText: "Member updated unlocked body",
          headerLocked: true,
        });

        let savedInput: NormalizedTemplateInput | null = null;
        let savedExpectedRevision: number | undefined;
        let rollbackExpectedRevision: number | undefined;

        const templatesLayer = Layer.mock(Templates, {
          get: () => Effect.succeed(makeStoredTemplate(storedDoc)),
          getVersion: () =>
            Effect.succeed(
              new TemplateVersion({
                createdAt: NOW,
                defaultLocale: "en",
                document: storedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>Version</p>"),
                id: VER_ID,
                locales: [],
                localeVariants: [],
                markdown: null,
                mjml: null,
                note: null,
                requiredVariables: [],
                subject: "Hello",
                templateId: TPL_ID,
                text: "Version",
                versionNumber: 1,
              })
            ),
          rollback: (_id, _ver, options) => {
            rollbackExpectedRevision = options.expectedRevision;

            return Effect.succeed(makeStoredTemplate(storedDoc));
          },
          update: (_id, input, expectedRevision) => {
            savedInput = input;
            savedExpectedRevision = expectedRevision;

            return Effect.succeed(
              new Template({
                ...makeStoredTemplate(input.document ?? storedDoc),
                html: CampaignHtml.make(input.html),
                revision: 3,
                text: input.text,
              })
            );
          },
        });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          templatesLayer
        );

        const updated = yield* updateTemplate(TPL_ID, {
          document: allowedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>TAMPERED CLIENT HTML</p>"),
          name: "Brand Newsletter",
          text: "TAMPERED CLIENT TEXT",
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "member",
              })
            )
          )
        );

        assert.isNotNull(savedInput);
        assert.isFalse(updated.html.includes("TAMPERED CLIENT HTML"));
        assert.isTrue(updated.html.includes("FERNHILL"));
        assert.isTrue(updated.html.includes("Member updated unlocked body"));
        assert.isFalse(updated.text.includes("TAMPERED CLIENT TEXT"));
        assert.isTrue(updated.text.includes("FERNHILL"));
        assert.strictEqual(savedExpectedRevision, 2);

        yield* rollbackTemplateVersion(TPL_ID, VER_ID, {}).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "api",
                role: "member",
              })
            )
          )
        );

        assert.strictEqual(rollbackExpectedRevision, 2);
      })
  );

  it.effect(
    "re-renders campaign main and A/B content variant html server-side, blocks A/B lock injection, and pins expectedRevision",
    () =>
      Effect.gen(function* testCampaignServerRenderAndAbLocks() {
        const storedDocA = makeVisualDoc({ headerLocked: true });

        const storedDocB = makeVisualDoc({
          bodyText: "Variant B body",
          headerLocked: true,
          headerTitle: "BRAND B",
        });

        const unlockedDoc = makeVisualDoc({ headerLocked: false });
        const varA = AbVariantIdSchema.make("A");
        const varB = AbVariantIdSchema.make("B");

        let lastSavedHtml: string | undefined;
        let lastSavedVariantBHtml: string | null | undefined;
        let lastExpectedRevision: number | undefined;

        const makeCampaign = (options: {
          readonly abTest: Campaign["abTest"];
          readonly document: TemplateDocumentValue | null;
        }) =>
          new Campaign({
            abState: null,
            abTest: options.abTest,
            archivedAt: null,
            archiveSlug: null,
            createdAt: NOW,
            defaultLocale: "en",
            document: options.document,
            excludedListIds: [],
            excludedSegmentIds: [],
            format: options.document === null ? "html" : "visual",
            from: { email: "news@fernhill.example", name: "Fernhill" },
            html: CampaignHtml.make("<p>Stored</p>"),
            id: CMP_ID,
            listIds: [],
            localeVariants: [],
            markdown: null,
            pauseDetail: null,
            pauseReason: null,
            preheader: null,
            providerConnectionId: null,
            publishedToArchive: false,
            recipients: { failed: 0, sent: 0, total: 0 },
            replyTo: null,
            revision: 4,
            sampleEvaluateAt: null,
            sampleEvaluatedAt: null,
            sampleFirst: false,
            sampleSize: null,
            schedule: null,
            segmentIds: [],
            sendingStartedAt: null,
            sentAt: null,
            status: "draft",
            subject: "Spring drop",
            trackClicks: false,
            trackOpens: false,
            utmConfig: null,
            warmupCurrentDayLimit: null,
            warmupDay: null,
            warmupDaySentCount: 0,
            warmupNextSliceAt: null,
            warmupRamp: null,
          });

        const makeLayerFor = (stored: Campaign) =>
          Layer.mergeAll(
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.succeed(DeploymentMode, { hosted: false }),
            Layer.mock(Organizations, {}),
            Layer.succeed(CurrentMembership, {
              actor: "member",
              role: "member",
            }),
            Layer.mock(Campaigns, {
              get: () => Effect.succeed(stored),
              update: (_id, draft, expectedRevision) => {
                lastSavedHtml = draft.html;

                lastSavedVariantBHtml =
                  draft.abTest?.axis === "content"
                    ? draft.abTest.variants.find((v) => v.id === varB)?.html
                    : undefined;

                lastExpectedRevision = expectedRevision;

                return Effect.succeed(
                  new Campaign({
                    ...stored,
                    html: CampaignHtml.make(draft.html ?? "<p>ok</p>"),
                    revision: stored.revision + 1,
                  })
                );
              },
            })
          );

        const abCampaign = makeCampaign({
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: storedDocA,
                format: "visual",
                html: CampaignHtml.make("<p>A</p>"),
                id: varA,
                markdown: null,
                preheader: null,
                subject: "Subject A",
              },
              {
                document: storedDocB,
                format: "visual",
                html: CampaignHtml.make("<p>B</p>"),
                id: varB,
                markdown: null,
                preheader: null,
                subject: "Subject B",
              },
            ],
            winningMetric: "verified_human_ctr",
          },
          document: storedDocA,
        });

        yield* updateCampaign(CMP_ID, {
          abTest: {
            axis: "content",
            variants: [
              {
                document: makeVisualDoc({
                  bodyText: "Updated A body",
                  headerLocked: true,
                }),
                format: "visual",
                html: CampaignHtml.make("<p>TAMPERED A HTML</p>"),
                id: varA,
                subject: "Subject A",
              },
              {
                document: makeVisualDoc({
                  bodyText: "Updated B body",
                  headerLocked: true,
                  headerTitle: "BRAND B",
                }),
                format: "visual",
                html: CampaignHtml.make("<p>TAMPERED B HTML</p>"),
                id: varB,
                subject: "Subject B",
              },
            ],
          },
          document: storedDocA,
          format: "visual",
          html: CampaignHtml.make("<p>TAMPERED TOP HTML</p>"),
          providerConnectionId: null,
          subject: "Subject A",
        }).pipe(Effect.provide(makeLayerFor(abCampaign)));

        assert.strictEqual(lastExpectedRevision, 4);
        assert.isFalse((lastSavedHtml ?? "").includes("TAMPERED"));
        assert.isTrue((lastSavedHtml ?? "").includes("FERNHILL"));
        assert.isTrue((lastSavedHtml ?? "").includes("Updated A body"));
        assert.isFalse((lastSavedVariantBHtml ?? "").includes("TAMPERED"));
        assert.isTrue((lastSavedVariantBHtml ?? "").includes("BRAND B"));
        assert.isTrue((lastSavedVariantBHtml ?? "").includes("Updated B body"));

        const noAbCampaign = makeCampaign({
          abTest: null,
          document: unlockedDoc,
        });

        const injectedOnNewContentAb = yield* updateCampaign(CMP_ID, {
          abTest: {
            axis: "content",
            variants: [
              {
                document: unlockedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>A</p>"),
                id: varA,
                subject: "Subject A",
              },
              {
                document: storedDocB,
                format: "visual",
                html: CampaignHtml.make("<p>B</p>"),
                id: varB,
                subject: "Subject B",
              },
            ],
          },
          document: unlockedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>A</p>"),
          providerConnectionId: null,
          subject: "Subject A",
        }).pipe(Effect.provide(makeLayerFor(noAbCampaign)), Effect.flip);

        assert.strictEqual(
          injectedOnNewContentAb._tag,
          "LockedRegionModificationNotAllowed"
        );

        const htmlVariantBCampaign = makeCampaign({
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: unlockedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>A</p>"),
                id: varA,
                markdown: null,
                preheader: null,
                subject: "Subject A",
              },
              {
                document: null,
                format: "html",
                html: CampaignHtml.make("<p>B</p>"),
                id: varB,
                markdown: null,
                preheader: null,
                subject: "Subject B",
              },
            ],
            winningMetric: "verified_human_ctr",
          },
          document: unlockedDoc,
        });

        const injectedOnNullVariantDoc = yield* updateCampaign(CMP_ID, {
          abTest: {
            axis: "content",
            variants: [
              {
                document: unlockedDoc,
                format: "visual",
                html: CampaignHtml.make("<p>A</p>"),
                id: varA,
                subject: "Subject A",
              },
              {
                document: storedDocB,
                format: "visual",
                html: CampaignHtml.make("<p>B</p>"),
                id: varB,
                subject: "Subject B",
              },
            ],
          },
          document: unlockedDoc,
          format: "visual",
          html: CampaignHtml.make("<p>A</p>"),
          providerConnectionId: null,
          subject: "Subject A",
        }).pipe(
          Effect.provide(makeLayerFor(htmlVariantBCampaign)),
          Effect.flip
        );

        assert.strictEqual(
          injectedOnNullVariantDoc._tag,
          "LockedRegionModificationNotAllowed"
        );
      })
  );

  it.effect(
    "threads canBypassLocks into syncVisualContentBlock and rejects synced overwrites of locked rows",
    () =>
      Effect.gen(function* testSyncVisualContentBlockLocks() {
        const blockId = ContentBlockIdSchema.make(
          "blk_01h455vb4pex5vsknk084sn02q"
        );

        const lockedDoc = makeVisualDoc({ headerLocked: true });
        const [firstRow] = lockedDoc.rows;
        assert.isDefined(firstRow);

        const lockedSyncedDoc: TemplateDocumentValue = {
          ...lockedDoc,
          rows: [
            {
              ...firstRow,
              props: {
                ...firstRow.props,
                syncedRowId: blockId,
                syncedRowName: "Brand header",
              },
            },
            lockedDoc.rows[1],
          ],
        };

        const receivedBypassFlags: boolean[] = [];

        const syncedRowPayload = {
          columns: [
            {
              blocks: [
                {
                  id: "blk_header_new",
                  props: {
                    align: "left",
                    color: "#ffffff",
                    content: headingText("HIJACKED HEADER"),
                    fontSize: 18,
                    level: 2,
                  },
                  type: "heading",
                },
              ],
              id: "col_header_new",
              props: {},
              width: 100,
            },
          ],
          id: "row_header_new",
          props: {
            backgroundColor: "#111113",
            syncedRowId: blockId,
            syncedRowName: "Brand header",
          },
        };

        const blocksLayer = Layer.mock(ContentBlocks, {
          syncVisualRow: (_id, input: NormalizedSyncVisualRowInput) => {
            receivedBypassFlags.push(input.canBypassLocks === true);

            return Effect.gen(function* simulateSyncLockCheck() {
              const rendered = yield* applyAndRenderSyncedVisualRow(
                lockedSyncedDoc,
                blockId,
                input.row,
                { includeText: true }
              );

              if (input.canBypassLocks !== true) {
                const check = validateLockedRegions(
                  lockedSyncedDoc,
                  rendered.document
                );

                if (!check.ok) {
                  return yield* new LockedRegionModificationNotAllowed({
                    detail: check.detail,
                    lockedRows: [...check.lockedRows],
                  });
                }
              }

              return new SyncContentBlockResult({
                block: new ContentBlock({
                  category: "header",
                  content: JSON.stringify(input.row),
                  createdAt: NOW,
                  format: "visual",
                  id: blockId,
                  kind: "visual_row",
                  name: "Brand header",
                  row: syncedRowPayload,
                  rowDocumentVersion: 7,
                  updatedAt: NOW,
                  version: 2,
                }),
                updatedCampaigns: [],
                updatedTemplates: [{ id: TPL_ID, revision: 3 }],
              });
            });
          },
        });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          blocksLayer
        );

        const memberSyncError = yield* syncVisualContentBlock(blockId, {
          row: syncedRowPayload,
          rowDocumentVersion: 7,
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "member",
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          memberSyncError._tag,
          "LockedRegionModificationNotAllowed"
        );

        const apiKeySyncError = yield* syncVisualContentBlock(blockId, {
          row: syncedRowPayload,
          rowDocumentVersion: 7,
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "api",
                role: "member",
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          apiKeySyncError._tag,
          "LockedRegionModificationNotAllowed"
        );

        yield* syncVisualContentBlock(blockId, {
          row: syncedRowPayload,
          rowDocumentVersion: 7,
        }).pipe(
          Effect.provide(
            Layer.merge(
              baseLayer,
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "admin",
              })
            )
          )
        );

        assert.deepStrictEqual(receivedBypassFlags, [false, false, true]);
      })
  );

  it("produces loadBlocksDocument-valid column widths when restoring unlocked rows with locked blocks", () => {
    const lockedBlock = {
      id: "blk_locked",
      props: {
        content: richText("Brand disclosure"),
        lock: { content: true, design: true },
      },
      type: "text",
    };

    const stored = makeColumnDoc([
      { blocks: [lockedBlock], id: "col_locked", width: 50 },
      { blocks: [makeOpenTextBlock("Original")], id: "col_open", width: 50 },
    ]);

    const cases = [
      makeColumnDoc([
        { blocks: [lockedBlock], id: "col_locked", width: 1 },
        { blocks: [makeOpenTextBlock("Resized")], id: "col_open", width: 99 },
      ]),
      makeColumnDoc([
        {
          blocks: [makeOpenTextBlock("Deleted locked")],
          id: "col_open",
          width: 1,
        },
        {
          blocks: [
            {
              id: "blk_added",
              props: { content: richText("New col") },
              type: "text",
            },
          ],
          id: "col_new",
          width: 99,
        },
      ]),
      makeColumnDoc([
        {
          blocks: [makeOpenTextBlock("Five cols fallback")],
          id: "col_open",
          width: 25,
        },
        { blocks: [], id: "col_extra_1", width: 25 },
        { blocks: [], id: "col_extra_2", width: 25 },
        { blocks: [], id: "col_extra_3", width: 25 },
      ]),
      makeColumnDoc([{ blocks: [lockedBlock], id: "col_locked", width: 100 }]),
    ];

    for (const tampered of cases) {
      const restored = restoreLockedRegions(stored, tampered);
      const loaded = loadBlocksDocument(restored);
      assert.isTrue(loaded.ok);
      assert.isTrue(validateLockedRegions(stored, restored).ok);
    }
  });
});
