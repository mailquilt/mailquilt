import { assert, describe, it } from "@effect/vitest";
import {
  Automation,
  AutomationIdSchema,
  Campaign,
  CampaignHtml,
  CampaignIdSchema,
  ContactField,
  ContactFieldIdSchema,
  ImageIdSchema,
  ImageNotFound,
  imageStorageKey,
  ListIdSchema,
  OrganizationIdSchema,
  OrganizationTwoFactorPolicy,
  ProviderConnectionIdSchema,
  Segment,
  SegmentIdSchema,
  Template,
  TemplateIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { AutomationDraft, ImageId, OrganizationId } from "@repo/domain";
import { Cause, DateTime, Effect, Exit, Layer, Option } from "effect";
import { Dns } from "effect/net";

import { CurrentUser } from "../account/current-user.ts";
import { Automations } from "../automations/automations-port.ts";
import {
  Campaigns,
  scheduleCampaignAtInstant,
  sendCampaign,
} from "../campaigns/campaigns.ts";
import { ContactFields } from "../contacts/contact-fields.ts";
import { Segments } from "../contacts/segments.ts";
import { Tags } from "../contacts/tags.ts";
import { Images } from "../images/images.ts";
import type { ImageRecord } from "../images/images.ts";
import { InMemoryStorageLive } from "../images/in-memory-storage.ts";
import { Storage, StorageError } from "../images/storage.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { Lists } from "../lists/lists.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { Templates } from "../templates/templates.ts";
import {
  cloneAutomationToOrganization,
  cloneSegmentToOrganization,
  cloneTemplateToOrganization,
} from "./cross-org-clone.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "./current-organization.ts";
import { Organizations } from "./organizations.ts";
import type { OrganizationMemberAccess } from "./organizations.ts";

const NOW = DateTime.makeUnsafe("2026-06-01T12:00:00Z");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const TPL_SRC = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const SEG_DST = SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02r");
const AUT_SRC = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");
const AUT_DST = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02r");
const LST_DST_NEWS = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02c");

const PRV_SRC = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02a"
);

const IMG_SRC = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02a");
const IMG_SECOND = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02b");

const makeAccessLayer = () => {
  const accessByOrg = new Map<OrganizationId, OrganizationMemberAccess>([
    [ORG_A, { role: "owner", suspended: false }],
    [ORG_B, { role: "owner", suspended: false }],
  ]);

  return Layer.mergeAll(
    Layer.succeed(CurrentOrganization, { id: ORG_A }),
    Layer.succeed(CurrentUser, {
      email: "admin@acme.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: NOW,
    }),
    Layer.succeed(DeploymentMode, { hosted: false }),
    Layer.mock(Organizations, {
      accessOf: (_user, orgId) =>
        Effect.succeed(Option.fromUndefinedOr(accessByOrg.get(orgId))),
      isSuspended: Effect.succeed(false),
      roleOf: (_user, orgId) => {
        const entry = accessByOrg.get(orgId);

        return Effect.succeed(
          entry === undefined ? Option.none() : Option.some(entry.role)
        );
      },
    })
  );
};

describe("cross-organization cloning hardening & unresolved segment gates", () => {
  it.effect(
    "cleans up both destination image DB rows and storage blobs when a cross-org clone fails partway through",
    () =>
      Effect.gen(function* testPartialImageCloneCleanup() {
        const key1 = imageStorageKey(ORG_A, IMG_SRC);
        const key2 = imageStorageKey(ORG_A, IMG_SECOND);
        const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

        const imageStore = new Map<string, ImageRecord>([
          [
            `${ORG_A}:${IMG_SRC}`,
            {
              byteSize: pngBytes.byteLength,
              contentType: "image/png",
              createdAt: NOW,
              filename: "one.png",
              id: IMG_SRC,
              organizationId: ORG_A,
              storageKey: key1,
              uploadedByUserId: USER_ID,
            },
          ],
          [
            `${ORG_A}:${IMG_SECOND}`,
            {
              byteSize: pngBytes.byteLength,
              contentType: "image/png",
              createdAt: NOW,
              filename: "two.png",
              id: IMG_SECOND,
              organizationId: ORG_A,
              storageKey: key2,
              uploadedByUserId: USER_ID,
            },
          ],
        ]);

        const removedTargetIds: ImageId[] = [];
        const deletedKeys: string[] = [];
        let putCount = 0;

        const sourceTemplate = new Template({
          createdAt: NOW,
          defaultLocale: "en",
          document: null,
          format: "html",
          hasUnpublishedChanges: false,
          html: CampaignHtml.make(
            `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_SRC}"><img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_SECOND}">`
          ),
          id: TPL_SRC,
          locales: [],
          localeVariants: [],
          markdown: null,
          mjml: null,
          name: "Two images",
          publishedVersionId: null,
          publishedVersionNumber: null,
          requiredVariables: [],
          revision: 1,
          subject: "Two images",
          text: "Two images",
          updatedAt: NOW,
        });

        const storageLayer = Layer.mock(Storage, {
          configured: true,
          delete: (key) =>
            Effect.sync(() => {
              deletedKeys.push(key);
            }),
          get: (key) =>
            Effect.succeed(
              key === key1 || key === key2
                ? Option.some({ body: pngBytes, contentType: "image/png" })
                : Option.none()
            ),
          put: () => {
            putCount += 1;

            if (putCount === 2) {
              return Effect.fail(
                new StorageError({
                  detail: "Simulated S3 outage on second image",
                  reason: "unavailable",
                })
              );
            }

            return Effect.void;
          },
        });

        const imagesLayer = Layer.mock(Images, {
          create: (input) =>
            Effect.gen(function* saveTargetImg() {
              const orgId = yield* currentOrganizationId;

              const record: ImageRecord = {
                ...input,
                createdAt: NOW,
                organizationId: orgId,
              };

              imageStore.set(`${orgId}:${record.id}`, record);

              return record;
            }),
          get: (id) =>
            Effect.gen(function* getImg() {
              const orgId = yield* currentOrganizationId;
              const found = imageStore.get(`${orgId}:${id}`);

              return found === undefined
                ? yield* new ImageNotFound({ id })
                : found;
            }),
          remove: (id) =>
            Effect.gen(function* removeImg() {
              const orgId = yield* currentOrganizationId;
              const key = `${orgId}:${id}`;
              const found = imageStore.get(key);

              if (found === undefined) {
                return yield* new ImageNotFound({ id });
              }

              imageStore.delete(key);
              removedTargetIds.push(id);

              return found;
            }),
        });

        const failure = yield* cloneTemplateToOrganization(TPL_SRC, ORG_B).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer(),
              storageLayer,
              imagesLayer,
              Layer.mock(Templates, {
                get: () => Effect.succeed(sourceTemplate),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(failure._tag, "StorageUnavailable");
        assert.strictEqual(removedTargetIds.length, 1);
        assert.strictEqual(deletedKeys.length, 1);

        const remainingTargetRows = [...imageStore.values()].filter(
          (rec) => rec.organizationId === ORG_B
        );

        assert.strictEqual(remainingTargetRows.length, 0);
      })
  );

  it.effect(
    "fails closed when rewriteDocumentForTarget produces an invalid TemplateDocument and cleans up copied images",
    () =>
      Effect.gen(function* testRewriteDocumentFailsClosed() {
        const srcKey = imageStorageKey(ORG_A, IMG_SRC);
        const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

        const imageStore = new Map<string, ImageRecord>([
          [
            `${ORG_A}:${IMG_SRC}`,
            {
              byteSize: pngBytes.byteLength,
              contentType: "image/png",
              createdAt: NOW,
              filename: "logo.png",
              id: IMG_SRC,
              organizationId: ORG_A,
              storageKey: srcKey,
              uploadedByUserId: USER_ID,
            },
          ],
        ]);

        const removedTargetIds: ImageId[] = [];
        let createCalled = false;

        const documentWithNulByte = {
          kind: "blocks",
          rows: [
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_corrupt",
                      props: {
                        bad: "has\0nul",
                        src: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_SRC}`,
                      },
                      type: "image",
                    },
                  ],
                  id: "col_1",
                  props: {},
                  width: 100,
                },
              ],
              id: "row_1",
              props: {},
            },
          ],
          settings: { width: 600 },
          version: 7,
        };

        const sourceTemplate = new Template(
          {
            createdAt: NOW,
            defaultLocale: "en",
            document: documentWithNulByte,
            format: "visual",
            hasUnpublishedChanges: false,
            html: CampaignHtml.make("<p>Hi</p>"),
            id: TPL_SRC,
            locales: [],
            localeVariants: [],
            markdown: null,
            mjml: null,
            name: "Corrupt doc",
            publishedVersionId: null,
            publishedVersionNumber: null,
            requiredVariables: [],
            revision: 1,
            subject: "Hi",
            text: "Hi",
            updatedAt: NOW,
          },
          { disableChecks: true }
        );

        const storage = yield* Storage;
        yield* storage.put(srcKey, pngBytes, "image/png");

        const exit = yield* cloneTemplateToOrganization(TPL_SRC, ORG_B).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer(),
              Layer.succeed(Storage, storage),
              Layer.mock(Images, {
                create: (input) =>
                  Effect.gen(function* saveImg() {
                    const orgId = yield* currentOrganizationId;

                    const record: ImageRecord = {
                      ...input,
                      createdAt: NOW,
                      organizationId: orgId,
                    };

                    imageStore.set(`${orgId}:${record.id}`, record);

                    return record;
                  }),
                get: (id) =>
                  Effect.gen(function* getImg() {
                    const orgId = yield* currentOrganizationId;
                    const found = imageStore.get(`${orgId}:${id}`);

                    return found === undefined
                      ? yield* new ImageNotFound({ id })
                      : found;
                  }),
                remove: (id) =>
                  Effect.gen(function* removeImg() {
                    const orgId = yield* currentOrganizationId;
                    const found = imageStore.get(`${orgId}:${id}`);

                    if (found === undefined) {
                      return yield* new ImageNotFound({ id });
                    }

                    imageStore.delete(`${orgId}:${id}`);
                    removedTargetIds.push(id);

                    return found;
                  }),
              }),
              Layer.mock(Templates, {
                create: () => {
                  createCalled = true;

                  return Effect.succeed(sourceTemplate);
                },
                get: () => Effect.succeed(sourceTemplate),
              })
            )
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));

        if (Exit.isFailure(exit)) {
          assert.isTrue(Cause.hasDies(exit.cause));
        }

        assert.isFalse(createCalled);
        assert.strictEqual(removedTargetIds.length, 1);
      }).pipe(Effect.provide(InMemoryStorageLive))
  );

  it.effect(
    "fails closed when rewriteDocumentForTarget produces a visual document rejected by loadBlocksDocument and cleans up copied images",
    () =>
      Effect.gen(function* testRewriteDocumentRejectsInvalidBlocksDocument() {
        const srcKey = imageStorageKey(ORG_A, IMG_SRC);
        const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

        const imageStore = new Map<string, ImageRecord>([
          [
            `${ORG_A}:${IMG_SRC}`,
            {
              byteSize: pngBytes.byteLength,
              contentType: "image/png",
              createdAt: NOW,
              filename: "logo.png",
              id: IMG_SRC,
              organizationId: ORG_A,
              storageKey: srcKey,
              uploadedByUserId: USER_ID,
            },
          ],
        ]);

        const removedTargetIds: ImageId[] = [];
        let createCalled = false;

        const invalidVisualDocument = {
          kind: "blocks",
          rows: [
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_bad_img",
                      props: {
                        src: "ftp://example.com/disallowed-scheme.png",
                      },
                      type: "image",
                    },
                    {
                      id: "blk_good_img",
                      props: {
                        src: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_SRC}`,
                      },
                      type: "image",
                    },
                  ],
                  id: "col_1",
                  props: {},
                  width: 100,
                },
              ],
              id: "row_1",
              props: {},
            },
          ],
          settings: {
            backgroundColor: "#ffffff",
            fontFamily: "Arial, sans-serif",
            width: 600,
          },
          version: 7,
        };

        const sourceTemplate = new Template({
          createdAt: NOW,
          defaultLocale: "en",
          document: invalidVisualDocument,
          format: "visual",
          hasUnpublishedChanges: false,
          html: CampaignHtml.make("<p>Hi</p>"),
          id: TPL_SRC,
          locales: [],
          localeVariants: [],
          markdown: null,
          mjml: null,
          name: "Invalid blocks schema",
          publishedVersionId: null,
          publishedVersionNumber: null,
          requiredVariables: [],
          revision: 1,
          subject: "Hi",
          text: "Hi",
          updatedAt: NOW,
        });

        const storage = yield* Storage;
        yield* storage.put(srcKey, pngBytes, "image/png");

        const exit = yield* cloneTemplateToOrganization(TPL_SRC, ORG_B).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer(),
              Layer.succeed(Storage, storage),
              Layer.mock(Images, {
                create: (input) =>
                  Effect.gen(function* saveImg() {
                    const orgId = yield* currentOrganizationId;

                    const record: ImageRecord = {
                      ...input,
                      createdAt: NOW,
                      organizationId: orgId,
                    };

                    imageStore.set(`${orgId}:${record.id}`, record);

                    return record;
                  }),
                get: (id) =>
                  Effect.gen(function* getImg() {
                    const orgId = yield* currentOrganizationId;
                    const found = imageStore.get(`${orgId}:${id}`);

                    return found === undefined
                      ? yield* new ImageNotFound({ id })
                      : found;
                  }),
                remove: (id) =>
                  Effect.gen(function* removeImg() {
                    const orgId = yield* currentOrganizationId;
                    const found = imageStore.get(`${orgId}:${id}`);

                    if (found === undefined) {
                      return yield* new ImageNotFound({ id });
                    }

                    imageStore.delete(`${orgId}:${id}`);
                    removedTargetIds.push(id);

                    return found;
                  }),
              }),
              Layer.mock(Templates, {
                create: () => {
                  createCalled = true;

                  return Effect.succeed(sourceTemplate);
                },
                get: () => Effect.succeed(sourceTemplate),
              })
            )
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));

        if (Exit.isFailure(exit)) {
          assert.isTrue(Cause.hasDies(exit.cause));
        }

        assert.isFalse(createCalled);
        assert.strictEqual(removedTargetIds.length, 1);
      }).pipe(Effect.provide(InMemoryStorageLive))
  );

  it.effect(
    "clears incompatible destination custom fields on cloned automations while keeping compatible ones",
    () =>
      Effect.gen(function* testAutomationFieldTypeCompatibility() {
        const sourceAutomation = new Automation({
          createdAt: NOW,
          draftDefinition: {
            entryStepId: "step_branch",
            goal: null,
            steps: [
              {
                condition: {
                  fieldKey: "score",
                  kind: "field_value",
                  operator: "contains",
                  value: "high",
                },
                id: "step_branch",
                kind: "branch",
                noStepId: "step_update_ok",
                yesStepId: "step_update_bad",
              },
              {
                fieldKey: "score",
                id: "step_update_bad",
                kind: "update_field",
                nextStepId: null,
                value: "not-a-number",
              },
              {
                fieldKey: "first_name",
                id: "step_update_ok",
                kind: "update_field",
                nextStepId: null,
                value: "Ada",
              },
            ],
            trigger: {
              fieldKey: "score",
              kind: "field_changed",
              reEntry: "once",
              value: "vip",
            },
          },
          id: AUT_SRC,
          name: "Score router",
          providerConnectionId: null,
          publishedVersion: null,
          publishedVersionId: null,
          status: "draft",
          updatedAt: NOW,
        });

        let savedDraft: AutomationDraft | null = null;

        const result = yield* cloneAutomationToOrganization(
          AUT_SRC,
          ORG_B
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer(),
              InMemoryStorageLive,
              Layer.mock(Images, {}),
              Layer.mock(Lists, { names: Effect.succeed([]) }),
              Layer.mock(Tags, { all: Effect.succeed([]) }),
              Layer.mock(SendingDomains, { list: () => Effect.succeed([]) }),
              Layer.mock(ProviderConnections, { all: Effect.succeed([]) }),
              Layer.mock(ContactFields, {
                list: () =>
                  Effect.succeed([
                    new ContactField({
                      createdAt: NOW,
                      id: ContactFieldIdSchema.make(
                        "fld_01h455vb4pex5vsknk084sn02a"
                      ),
                      key: "score",
                      name: "Score",
                      type: "number",
                    }),
                    new ContactField({
                      createdAt: NOW,
                      id: ContactFieldIdSchema.make(
                        "fld_01h455vb4pex5vsknk084sn02b"
                      ),
                      key: "first_name",
                      name: "First name",
                      type: "text",
                    }),
                  ]),
              }),
              Layer.mock(Automations, {
                create: (draft) => {
                  savedDraft = draft;

                  return Effect.succeed(
                    new Automation({
                      createdAt: NOW,
                      draftDefinition: {
                        entryStepId: draft.definition.entryStepId,
                        goal: null,
                        // SAFETY: test mock echoes AutomationDraft steps back as stored Automation steps.
                        steps: draft.definition
                          .steps as Automation["draftDefinition"]["steps"],
                        trigger: draft.definition.trigger,
                      },
                      id: AUT_DST,
                      name: draft.name,
                      providerConnectionId: null,
                      publishedVersion: null,
                      publishedVersionId: null,
                      status: "draft",
                      updatedAt: NOW,
                    })
                  );
                },
                get: () => Effect.succeed(sourceAutomation),
              })
            )
          )
        );

        assert.isNotNull(savedDraft);
        assert.strictEqual(
          result.automation.draftDefinition.trigger.kind === "field_changed"
            ? result.automation.draftDefinition.trigger.fieldKey
            : "wrong",
          null
        );

        const branchStep = result.automation.draftDefinition.steps.find(
          (step) => step.id === "step_branch"
        );

        assert.strictEqual(
          branchStep?.kind === "branch" &&
            branchStep.condition.kind === "field_value"
            ? branchStep.condition.fieldKey
            : "wrong",
          null
        );

        const badUpdateStep = result.automation.draftDefinition.steps.find(
          (step) => step.id === "step_update_bad"
        );

        assert.strictEqual(
          badUpdateStep?.kind === "update_field"
            ? badUpdateStep.fieldKey
            : "wrong",
          null
        );

        const okUpdateStep = result.automation.draftDefinition.steps.find(
          (step) => step.id === "step_update_ok"
        );

        assert.strictEqual(
          okUpdateStep?.kind === "update_field"
            ? okUpdateStep.fieldKey
            : "wrong",
          "first_name"
        );

        assert.strictEqual(result.summary.unresolved.length, 3);
        assert.isTrue(
          result.summary.unresolved.every((item) =>
            item.detail.includes("different type")
          )
        );
      })
  );

  it.effect(
    "blocks sending and scheduling a campaign that references an unresolved cloned segment in segmentIds or excludedSegmentIds",
    () =>
      Effect.gen(
        function* testUnresolvedSegmentBlocksCampaignSendAndSchedule() {
          const cmpId = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

          const unresolvedSegment = new Segment({
            createdAt: NOW,
            definition: {
              match: "all",
              rules: [
                {
                  kind: "list_subscription",
                  listId: null,
                  operator: "subscribed",
                },
              ],
            },
            id: SEG_DST,
            name: "Cloned VIPs",
            updatedAt: NOW,
          });

          const makeCampaignWithSegments = (options: {
            readonly excludedSegmentIds: readonly (typeof SEG_DST)[];
            readonly listIds: readonly (typeof LST_DST_NEWS)[];
            readonly segmentIds: readonly (typeof SEG_DST)[];
          }) =>
            new Campaign({
              abState: null,
              abTest: null,
              archivedAt: null,
              archiveSlug: null,
              createdAt: NOW,
              defaultLocale: "en",
              document: null,
              excludedListIds: [],
              excludedSegmentIds: options.excludedSegmentIds,
              format: "html",
              from: { email: "news@northbound.example", name: "Northbound" },
              html: CampaignHtml.make("<p>Hello</p>"),
              id: cmpId,
              listIds: options.listIds,
              localeVariants: [],
              markdown: null,
              pauseDetail: null,
              pauseReason: null,
              preheader: null,
              providerConnectionId: PRV_SRC,
              publishedToArchive: false,
              recipients: { failed: 0, sent: 0, total: 0 },
              replyTo: null,
              revision: 1,
              sampleEvaluateAt: null,
              sampleEvaluatedAt: null,
              sampleFirst: false,
              sampleSize: null,
              schedule: null,
              segmentIds: options.segmentIds,
              sendingStartedAt: null,
              sentAt: null,
              status: "draft",
              subject: "Launch",
              trackClicks: false,
              trackOpens: false,
              utmConfig: null,
              warmupCurrentDayLimit: null,
              warmupDay: null,
              warmupDaySentCount: 0,
              warmupNextSliceAt: null,
              warmupRamp: null,
            });

          const runChecksFor = (campaign: Campaign) =>
            Effect.gen(function* verifySendAndScheduleRefused() {
              const layer = Layer.mergeAll(
                Layer.succeed(CurrentOrganization, { id: ORG_B }),
                Layer.succeed(DeploymentMode, { hosted: false }),
                Layer.mock(Dns.Dns, {}),
                Layer.mock(Organizations, {
                  isSuspended: Effect.succeed(false),
                }),
                Layer.mock(Queue, {}),
                Layer.mock(Scheduler, {}),
                Layer.mock(SendingDomains, {}),
                Layer.mock(Segments, {
                  get: () => Effect.succeed(unresolvedSegment),
                }),
                Layer.mock(Campaigns, {
                  get: () => Effect.succeed(campaign),
                })
              );

              const sendErr = yield* sendCampaign(cmpId).pipe(
                Effect.provide(layer),
                Effect.flip
              );

              assert.strictEqual(sendErr._tag, "InvalidSegmentDefinition");

              const scheduleErr = yield* scheduleCampaignAtInstant(
                cmpId,
                DateTime.makeUnsafe("2030-06-01T12:00:00Z"),
                "UTC"
              ).pipe(Effect.provide(layer), Effect.flip);

              assert.strictEqual(scheduleErr._tag, "InvalidSegmentDefinition");
            });

          yield* runChecksFor(
            makeCampaignWithSegments({
              excludedSegmentIds: [],
              listIds: [],
              segmentIds: [SEG_DST],
            })
          );

          yield* runChecksFor(
            makeCampaignWithSegments({
              excludedSegmentIds: [SEG_DST],
              listIds: [LST_DST_NEWS],
              segmentIds: [],
            })
          );
        }
      )
  );

  it.effect(
    "refuses cross-org cloning from a non-2FA source into a 2FA-enforcing target for unenrolled users and allows enrolled users",
    () =>
      Effect.gen(function* testCrossOrgCloneTwoFactorEnforcement() {
        const sourceSegment = new Segment({
          createdAt: NOW,
          definition: {
            match: "all",
            rules: [
              {
                kind: "list_subscription",
                listId: LST_DST_NEWS,
                operator: "subscribed",
              },
            ],
          },
          id: SEG_DST,
          name: "Active readers",
          updatedAt: NOW,
        });

        let targetCreateCalls = 0;

        const baseResourceLayers = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_A }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(Lists, { names: Effect.succeed([]) }),
          Layer.mock(Tags, { all: Effect.succeed([]) }),
          Layer.mock(ContactFields, { list: () => Effect.succeed([]) }),
          Layer.mock(Segments, {
            create: (input) =>
              Effect.sync(() => {
                targetCreateCalls += 1;

                return new Segment({
                  createdAt: NOW,
                  definition: input.definition,
                  id: SEG_DST,
                  name: input.name,
                  updatedAt: NOW,
                });
              }),
            get: () => Effect.succeed(sourceSegment),
          })
        );

        const unenrolledError = yield* cloneSegmentToOrganization(
          SEG_DST,
          ORG_B
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseResourceLayers,
              Layer.succeed(CurrentUser, {
                email: "admin@acme.example",
                id: USER_ID,
                ipAddress: Option.none(),
                signedInAt: NOW,
                twoFactorEnabled: false,
              }),
              Layer.mock(Organizations, {
                accessOf: (_user, orgId) =>
                  Effect.succeed(
                    Option.some({
                      organizationName:
                        orgId === ORG_B ? "Protected Target" : "Open Source",
                      requireTwoFactor: orgId === ORG_B,
                      role: "admin",
                      suspended: false,
                      twoFactorEnabled: false,
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          unenrolledError._tag,
          "OrganizationTwoFactorRequired"
        );

        if (unenrolledError._tag === "OrganizationTwoFactorRequired") {
          assert.strictEqual(unenrolledError.organizationId, ORG_B);
          assert.strictEqual(
            unenrolledError.organizationName,
            "Protected Target"
          );
        }

        assert.strictEqual(targetCreateCalls, 0);

        const fallbackError = yield* cloneSegmentToOrganization(
          SEG_DST,
          ORG_B
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseResourceLayers,
              Layer.succeed(CurrentUser, {
                email: "admin@acme.example",
                id: USER_ID,
                ipAddress: Option.none(),
                signedInAt: NOW,
                twoFactorEnabled: false,
              }),
              Layer.mock(Organizations, {
                accessOf: undefined,
                isSuspended: Effect.succeed(false),
                roleOf: () => Effect.succeed(Option.some("admin")),
                twoFactorPolicy: Effect.succeed(
                  new OrganizationTwoFactorPolicy({
                    enrolledMemberCount: 1,
                    requireTwoFactor: true,
                    totalMemberCount: 2,
                  })
                ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(fallbackError._tag, "OrganizationTwoFactorRequired");
        assert.strictEqual(targetCreateCalls, 0);

        const cloned = yield* cloneSegmentToOrganization(SEG_DST, ORG_B).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseResourceLayers,
              Layer.succeed(CurrentUser, {
                email: "admin@acme.example",
                id: USER_ID,
                ipAddress: Option.none(),
                signedInAt: NOW,
                twoFactorEnabled: true,
              }),
              Layer.mock(Organizations, {
                accessOf: (_user, orgId) =>
                  Effect.succeed(
                    Option.some({
                      organizationName:
                        orgId === ORG_B ? "Protected Target" : "Open Source",
                      requireTwoFactor: orgId === ORG_B,
                      role: "admin",
                      suspended: false,
                      twoFactorEnabled: true,
                    })
                  ),
              })
            )
          )
        );

        assert.strictEqual(cloned.targetOrganizationId, ORG_B);
        assert.strictEqual(targetCreateCalls, 1);
      })
  );
});
