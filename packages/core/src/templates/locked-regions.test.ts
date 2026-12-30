import { assert, describe, it } from "@effect/vitest";
import { effectiveLock, headingText, richText } from "@mailquilt/core";
import { CONTENT_PROP_KEYS } from "@mailquilt/core/internal";
import {
  Campaign,
  CampaignHtml,
  CampaignIdSchema,
  effectiveLockConfig,
  LOCK_CONTENT_PROP_KEYS,
  OrganizationIdSchema,
  Template,
  TemplateIdSchema,
  TemplateVersion,
  TemplateVersionIdSchema,
} from "@repo/domain";
import type { TemplateDocumentValue } from "@repo/domain";
import { DateTime, Effect, Layer } from "effect";

import { Campaigns, updateCampaign } from "../campaigns/campaigns.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import {
  rollbackTemplateVersion,
  Templates,
  updateTemplate,
} from "./templates.ts";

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
    document: doc,
    format: "visual",
    hasUnpublishedChanges: false,
    html: CampaignHtml.make("<p>Stored</p>"),
    id: TPL_ID,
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
          document: versionDoc,
          format: "visual",
          html: CampaignHtml.make("<p>Version</p>"),
          id: VER_ID,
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
    document: storedDoc,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "visual",
    from: { email: "news@fernhill.example", name: "Fernhill" },
    html: CampaignHtml.make("<p>Stored</p>"),
    id: CMP_ID,
    listIds: [],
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
});
