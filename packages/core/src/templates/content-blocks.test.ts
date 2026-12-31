import { assert, describe, it } from "@effect/vitest";
import { headingText } from "@mailquilt/core";
import {
  ContentBlock,
  ContentBlockIdSchema,
  ContentBlockRow,
  LockedRegionModificationNotAllowed,
  OrganizationIdSchema,
  SyncContentBlockResult,
  validateLockedRegions,
} from "@repo/domain";
import type { ContentBlockRowValue } from "@repo/domain";
import { DateTime, Effect, Layer, Schema } from "effect";

import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  ContentBlocks,
  syncVisualContentBlock,
  updateContentBlock,
} from "./content-blocks.ts";
import type {
  NormalizedContentBlockInput,
  NormalizedSyncVisualRowInput,
} from "./content-blocks.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const BLK_ID = ContentBlockIdSchema.make("blk_01h455vb4pex5vsknk084sn02q");
const NOW = DateTime.makeUnsafe("2026-06-01T12:00:00Z");

const decodeContentBlockRow = Schema.decodeUnknownSync(ContentBlockRow);

interface TestRowProps {
  backgroundColor: string;
  lock?: { readonly content?: boolean; readonly design?: boolean };
  syncedRowId?: string;
  syncedRowName?: string;
}

const makeRow = (options: {
  readonly id?: string;
  readonly lock?: { readonly content?: boolean; readonly design?: boolean };
  readonly syncedName?: string;
  readonly title?: string;
}) => {
  const rowProps: TestRowProps = {
    backgroundColor: "#111113",
  };

  if (options.lock !== undefined) {
    rowProps.lock = options.lock;
  }

  if (options.syncedName !== undefined) {
    rowProps.syncedRowId = BLK_ID;
    rowProps.syncedRowName = options.syncedName;
  }

  return {
    columns: [
      {
        blocks: [
          {
            id: "blk_heading",
            props: {
              align: "left",
              color: "#ffffff",
              content: headingText(options.title ?? "FERNHILL"),
              fontSize: 18,
              level: 2,
            },
            type: "heading",
          },
        ],
        id: "col_1",
        props: {},
        width: 100,
      },
    ],
    id: options.id ?? "row_brand",
    props: rowProps,
  } satisfies ContentBlockRowValue;
};

const makeStoredVisualBlock = (row: ContentBlockRowValue, name = "Header") =>
  new ContentBlock({
    category: "header",
    content: JSON.stringify(row),
    createdAt: NOW,
    format: "visual",
    id: BLK_ID,
    kind: "visual_row",
    name,
    row,
    rowDocumentVersion: 7,
    updatedAt: NOW,
    version: 1,
  });

describe("content block locked-region enforcement", () => {
  it.effect(
    "rejects non-admin modifications and snippet conversions of locked visual row blocks in updateContentBlock while allowing admins",
    () =>
      Effect.gen(function* testUpdateContentBlockLocks() {
        const storedRow = makeRow({
          lock: { content: true, design: true },
          syncedName: "Header",
          title: "FERNHILL",
        });

        const storedBlock = makeStoredVisualBlock(storedRow, "Header");
        const receivedUpdates: NormalizedContentBlockInput[] = [];

        const blocksLayer = Layer.mock(ContentBlocks, {
          get: () => Effect.succeed(storedBlock),
          update: (_id, input) => {
            receivedUpdates.push(input);

            return Effect.succeed(
              new ContentBlock({
                ...storedBlock,
                content: input.content,
                format: input.format,
                kind: input.kind,
                name: input.name,
                row:
                  input.row === null ? null : decodeContentBlockRow(input.row),
                rowDocumentVersion: input.rowDocumentVersion,
                version: storedBlock.version + 1,
              })
            );
          },
        });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          blocksLayer
        );

        const strippedRow = makeRow({
          title: "HIJACKED",
        });

        const memberTamperError = yield* updateContentBlock(BLK_ID, {
          category: "header",
          content: JSON.stringify(strippedRow),
          format: "visual",
          kind: "visual_row",
          name: "Header",
          row: strippedRow,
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
          memberTamperError._tag,
          "LockedRegionModificationNotAllowed"
        );

        const apiKeyConvertError = yield* updateContentBlock(BLK_ID, {
          category: "header",
          content: "<p>Converted to snippet</p>",
          format: "html",
          kind: "snippet",
          name: "Header",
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
          apiKeyConvertError._tag,
          "LockedRegionModificationNotAllowed"
        );

        assert.strictEqual(receivedUpdates.length, 0);

        const adminUpdated = yield* updateContentBlock(BLK_ID, {
          category: "header",
          content: "<p>Admin converted to snippet</p>",
          format: "html",
          kind: "snippet",
          name: "Header",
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

        assert.strictEqual(adminUpdated.kind, "snippet");
        assert.strictEqual(receivedUpdates.length, 1);
        assert.strictEqual(receivedUpdates[0]?.canBypassLocks, true);
      })
  );

  it.effect(
    "allows non-admin content-only updates to design-locked visual rows and rejects non-admin lock escalation",
    () =>
      Effect.gen(function* testDesignLockedAndEscalation() {
        const designLockedRow = makeRow({
          lock: { content: false, design: true },
          syncedName: "Header",
          title: "SPRING EDITION",
        });

        const storedDesignLocked = makeStoredVisualBlock(
          designLockedRow,
          "Header"
        );

        const receivedBypass: (boolean | undefined)[] = [];

        const designLockedLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentMembership, {
            actor: "member",
            role: "member",
          }),
          Layer.mock(ContentBlocks, {
            get: () => Effect.succeed(storedDesignLocked),
            update: (_id, input) => {
              receivedBypass.push(input.canBypassLocks);

              return Effect.succeed(storedDesignLocked);
            },
          })
        );

        const contentEditedRow = makeRow({
          lock: { content: false, design: true },
          title: "FALL EDITION",
        });

        yield* updateContentBlock(BLK_ID, {
          category: "header",
          content: JSON.stringify(contentEditedRow),
          format: "visual",
          kind: "visual_row",
          name: "Header",
          row: contentEditedRow,
          rowDocumentVersion: 7,
        }).pipe(Effect.provide(designLockedLayer));

        assert.deepStrictEqual(receivedBypass, [false]);

        const unlockedBlock = makeStoredVisualBlock(
          makeRow({ syncedName: "Header", title: "Open" }),
          "Header"
        );

        const escalatedRow = makeRow({
          lock: { content: true, design: true },
          title: "Open",
        });

        const escalationError = yield* updateContentBlock(BLK_ID, {
          category: "header",
          content: JSON.stringify(escalatedRow),
          format: "visual",
          kind: "visual_row",
          name: "Header",
          row: escalatedRow,
          rowDocumentVersion: 7,
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.succeed(CurrentMembership, {
                actor: "member",
                role: "member",
              }),
              Layer.mock(ContentBlocks, {
                get: () => Effect.succeed(unlockedBlock),
                update: () => Effect.succeed(unlockedBlock),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          escalationError._tag,
          "LockedRegionModificationNotAllowed"
        );
      })
  );

  it.effect(
    "validates synced visual row updates against existing.row even with zero referencing drafts",
    () =>
      Effect.gen(function* testSyncZeroDraftsLockEnforcement() {
        const storedRow = makeRow({
          lock: { content: true, design: true },
          syncedName: "Header",
          title: "FERNHILL",
        });

        let persistedRow: ContentBlockRowValue = storedRow;

        const blocksLayer = Layer.mock(ContentBlocks, {
          syncVisualRow: (_id, input: NormalizedSyncVisualRowInput) =>
            Effect.gen(function* simulateRepoSyncCheck() {
              if (input.canBypassLocks !== true) {
                const check = validateLockedRegions(
                  { rows: [persistedRow] },
                  { rows: [input.row] }
                );

                if (!check.ok) {
                  return yield* new LockedRegionModificationNotAllowed({
                    detail: check.detail,
                    lockedRows: [...check.lockedRows],
                  });
                }
              }

              persistedRow = decodeContentBlockRow(input.row);

              return new SyncContentBlockResult({
                block: makeStoredVisualBlock(persistedRow, "Header"),
                updatedCampaigns: [],
                updatedTemplates: [],
              });
            }),
        });

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          blocksLayer
        );

        const tamperedRow = makeRow({
          title: "OVERWRITTEN",
        });

        const memberErr = yield* syncVisualContentBlock(BLK_ID, {
          row: tamperedRow,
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
          memberErr._tag,
          "LockedRegionModificationNotAllowed"
        );
        assert.strictEqual(persistedRow, storedRow);

        const adminResult = yield* syncVisualContentBlock(BLK_ID, {
          row: tamperedRow,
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

        assert.strictEqual(adminResult.updatedCampaigns.length, 0);
        assert.strictEqual(adminResult.updatedTemplates.length, 0);
      })
  );
});
