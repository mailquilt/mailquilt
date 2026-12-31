import { assert, describe, it } from "@effect/vitest";
import { loadBlocksDocument } from "@mailquilt/core";
import {
  Automation,
  AutomationIdSchema,
  BillingAccountIdSchema,
  CampaignHtml,
  ContactField,
  ContactFieldIdSchema,
  ImageIdSchema,
  ImageNotFound,
  imageStorageKey,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  Segment,
  SegmentIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  SmtpConnection,
  Tag,
  TagIdSchema,
  Template,
  TemplateIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { AutomationDraft, OrganizationId } from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { Automations } from "../automations/automations-port.ts";
import { ContactFields } from "../contacts/contact-fields.ts";
import { Segments } from "../contacts/segments.ts";
import { Tags } from "../contacts/tags.ts";
import { Images } from "../images/images.ts";
import type { ImageRecord } from "../images/images.ts";
import {
  InMemoryStorage,
  InMemoryStorageLive,
} from "../images/in-memory-storage.ts";
import { Storage } from "../images/storage.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { Lists } from "../lists/lists.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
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
const BAC_1 = BillingAccountIdSchema.make("bac_01h455vb4pex5vsknk084sn02q");
const BAC_2 = BillingAccountIdSchema.make("bac_01h455vb4pex5vsknk084sn02r");

const TPL_SRC = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const TPL_DST = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02r");
const SEG_SRC = SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02q");
const SEG_DST = SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02r");
const AUT_SRC = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");
const AUT_DST = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02r");

const LST_SRC_NEWS = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02a");
const LST_SRC_VIP = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02b");
const LST_DST_NEWS = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02c");

const TAG_SRC_VIP = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02a");
const TAG_DST_VIP = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02b");

const PRV_SRC = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02a"
);

const DOM_DST = SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02a");
const IMG_SRC = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02a");
const IMG_MISSING = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02b");

const makeAccessLayer = (options: {
  readonly hosted?: boolean;
  readonly sourceAccess: OrganizationMemberAccess;
  readonly targetAccess: OrganizationMemberAccess | null;
}) => {
  const accessByOrg = new Map<OrganizationId, OrganizationMemberAccess>([
    [ORG_A, options.sourceAccess],
  ]);

  if (options.targetAccess !== null) {
    accessByOrg.set(ORG_B, options.targetAccess);
  }

  return Layer.mergeAll(
    Layer.succeed(CurrentOrganization, { id: ORG_A }),
    Layer.succeed(CurrentUser, {
      email: "admin@acme.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: NOW,
    }),
    Layer.succeed(DeploymentMode, { hosted: options.hosted ?? false }),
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

describe("cross-organization cloning use cases", () => {
  it.effect(
    "clones a template across organizations, copies internal images, strips syncedRowId, preserves locks, and leaves external URLs intact",
    () =>
      Effect.gen(function* testCloneTemplate() {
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

        const sourceTemplate = new Template({
          createdAt: NOW,
          defaultLocale: "en",
          document: {
            kind: "blocks",
            rows: [
              {
                columns: [
                  {
                    blocks: [
                      {
                        id: "blk_img",
                        props: {
                          src: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_SRC}`,
                        },
                        type: "image",
                      },
                      {
                        id: "blk_ext",
                        props: {
                          src: "https://external.example/banner.png",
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
                props: {
                  lock: { content: true, design: true },
                  syncedRowId: "blk_01h455vb4pex5vsknk084sn02q",
                  syncedRowName: "Header",
                },
              },
            ],
            settings: {
              backgroundColor: "#ffffff",
              fontFamily: "Arial, sans-serif",
              width: 600,
            },
            version: 7,
          },
          format: "visual",
          hasUnpublishedChanges: false,
          html: CampaignHtml.make(
            `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_SRC}" /><img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}" /><img src="https://external.example/banner.png" />`
          ),
          id: TPL_SRC,
          locales: ["de"],
          localeVariants: [
            {
              html: CampaignHtml.make(
                `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_SRC}" /><p>Frühling</p>`
              ),
              locale: "de",
              markdown: null,
              mjml: null,
              preheader: null,
              subject: "Frühlingsstart",
              text: "Frühling",
            },
          ],
          markdown: null,
          mjml: null,
          name: "Spring launch newsletter",
          publishedVersionId: null,
          publishedVersionNumber: null,
          requiredVariables: [
            {
              description: null,
              key: "first_name",
              required: true,
              type: "string",
            },
          ],
          revision: 4,
          subject: "Spring drop",
          text: "Spring drop",
          updatedAt: NOW,
        });

        let savedInOrg: OrganizationId | null = null;
        let createdTemplate: Template | null = null;

        const layer = Layer.mergeAll(
          makeAccessLayer({
            hosted: true,
            sourceAccess: {
              billingAccountId: BAC_1,
              billingReadOnly: false,
              role: "owner",
              suspended: false,
            },
            targetAccess: {
              billingAccountId: BAC_1,
              billingReadOnly: false,
              role: "admin",
              suspended: false,
            },
          }),
          InMemoryStorageLive,
          Layer.mock(Images, {
            create: (input) =>
              Effect.gen(function* saveTargetImage() {
                const orgId = yield* currentOrganizationId;

                const record: ImageRecord = {
                  ...input,
                  createdAt: NOW,
                  organizationId: orgId,
                };

                imageStore.set(`${orgId}:${input.id}`, record);

                return record;
              }),
            get: (id) =>
              Effect.gen(function* getOrgImage() {
                const orgId = yield* currentOrganizationId;
                const found = imageStore.get(`${orgId}:${id}`);

                if (found === undefined) {
                  return yield* new ImageNotFound({ id });
                }

                return found;
              }),
          }),
          Layer.mock(Templates, {
            create: (input) =>
              Effect.gen(function* createInTarget() {
                savedInOrg = yield* currentOrganizationId;
                createdTemplate = new Template({
                  createdAt: NOW,
                  defaultLocale: input.defaultLocale,
                  document: input.document,
                  format: input.format,
                  hasUnpublishedChanges: false,
                  html: CampaignHtml.make(input.html),
                  id: TPL_DST,
                  locales: input.localeVariants.map((v) => v.locale),
                  localeVariants: [...input.localeVariants],
                  markdown: input.markdown,
                  mjml: input.mjml,
                  name: input.name,
                  publishedVersionId: null,
                  publishedVersionNumber: null,
                  requiredVariables: [...input.requiredVariables],
                  revision: 1,
                  subject: input.subject,
                  text: input.text,
                  updatedAt: NOW,
                });

                return createdTemplate;
              }),
            get: () => Effect.succeed(sourceTemplate),
          })
        );

        const result = yield* Effect.gen(function* runTemplateClone() {
          const storage = yield* Storage;
          yield* storage.put(srcKey, pngBytes, "image/png");
          const cloned = yield* cloneTemplateToOrganization(TPL_SRC, ORG_B);
          const inspector = yield* InMemoryStorage;
          const keys = yield* inspector.keys;

          return { cloned, keys };
        }).pipe(Effect.provide(layer));

        const { cloned, keys } = result;

        assert.strictEqual(savedInOrg, ORG_B);
        assert.strictEqual(cloned.template.id, TPL_DST);
        assert.strictEqual(cloned.template.publishedVersionId, null);
        assert.strictEqual(cloned.template.revision, 1);

        assert.isFalse(cloned.template.html.includes(ORG_A));
        assert.isTrue(cloned.template.html.includes(`/images/${ORG_B}/img_`));
        assert.match(
          cloned.template.html,
          /src="https:\/\/external\.example\/banner\.png"/u
        );
        assert.strictEqual(cloned.template.defaultLocale, "en");
        assert.strictEqual(cloned.template.localeVariants.length, 1);
        assert.strictEqual(cloned.template.localeVariants[0]?.locale, "de");
        assert.isFalse(
          cloned.template.localeVariants[0]?.html.includes(ORG_A) ?? true
        );
        assert.isTrue(
          cloned.template.localeVariants[0]?.html.includes(
            `/images/${ORG_B}/img_`
          ) ?? false
        );

        const serializedDoc = JSON.stringify(cloned.template.document);
        assert.isFalse(serializedDoc.includes(ORG_A));
        assert.isFalse(serializedDoc.includes("syncedRowId"));
        assert.isTrue(
          serializedDoc.includes('"lock":{"content":true,"design":true}')
        );
        assert.match(
          serializedDoc,
          /"src":"https:\/\/external\.example\/banner\.png"/u
        );

        const targetImages = [...imageStore.values()].filter(
          (record) => record.organizationId === ORG_B
        );

        assert.strictEqual(targetImages.length, 1);
        const [firstTargetImage] = targetImages;

        assert.isDefined(firstTargetImage);

        if (firstTargetImage !== undefined) {
          assert.isTrue(
            keys.includes(imageStorageKey(ORG_B, firstTargetImage.id))
          );
        }

        assert.isTrue(
          cloned.summary.matched.some((item) => item.kind === "locked_region")
        );
        assert.isTrue(
          cloned.summary.matched.some((item) => item.kind === "image")
        );
        assert.strictEqual(cloned.summary.unresolved.length, 1);
        assert.strictEqual(cloned.summary.unresolved[0]?.kind, "image");
      })
  );

  it.effect(
    "refuses cross-billing-account clones on hosted installs, suspended targets, read-only targets, and member targets",
    () =>
      Effect.gen(function* testCloneGuards() {
        const stubTemplates = Layer.mock(Templates, {});
        const stubStorage = InMemoryStorageLive;
        const stubImages = Layer.mock(Images, {});

        const diffBillingErr = yield* cloneTemplateToOrganization(
          TPL_SRC,
          ORG_B
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer({
                hosted: true,
                sourceAccess: {
                  billingAccountId: BAC_1,
                  billingReadOnly: false,
                  role: "owner",
                  suspended: false,
                },
                targetAccess: {
                  billingAccountId: BAC_2,
                  billingReadOnly: false,
                  role: "owner",
                  suspended: false,
                },
              }),
              stubTemplates,
              stubStorage,
              stubImages
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          diffBillingErr._tag,
          "CrossOrganizationCloneNotAllowed"
        );

        const memberErr = yield* cloneTemplateToOrganization(
          TPL_SRC,
          ORG_B
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer({
                hosted: false,
                sourceAccess: { role: "owner", suspended: false },
                targetAccess: { role: "member", suspended: false },
              }),
              stubTemplates,
              stubStorage,
              stubImages
            )
          ),
          Effect.flip
        );

        assert.strictEqual(memberErr._tag, "InsufficientRole");

        const suspendedErr = yield* cloneTemplateToOrganization(
          TPL_SRC,
          ORG_B
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer({
                hosted: false,
                sourceAccess: { role: "owner", suspended: false },
                targetAccess: { role: "admin", suspended: true },
              }),
              stubTemplates,
              stubStorage,
              stubImages
            )
          ),
          Effect.flip
        );

        assert.strictEqual(suspendedErr._tag, "OrganizationSuspended");

        const readOnlyErr = yield* cloneTemplateToOrganization(
          TPL_SRC,
          ORG_B
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer({
                hosted: true,
                sourceAccess: {
                  billingAccountId: BAC_1,
                  billingReadOnly: false,
                  role: "owner",
                  suspended: false,
                },
                targetAccess: {
                  billingAccountId: BAC_1,
                  billingReadOnly: true,
                  role: "admin",
                  suspended: false,
                },
              }),
              stubTemplates,
              stubStorage,
              stubImages
            )
          ),
          Effect.flip
        );

        assert.strictEqual(readOnlyErr._tag, "BillingAccountReadOnly");

        const sameOrgErr = yield* cloneTemplateToOrganization(
          TPL_SRC,
          ORG_A
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              makeAccessLayer({
                hosted: false,
                sourceAccess: { role: "owner", suspended: false },
                targetAccess: { role: "owner", suspended: false },
              }),
              stubTemplates,
              stubStorage,
              stubImages
            )
          ),
          Effect.flip
        );

        assert.strictEqual(sameOrgErr._tag, "CrossOrganizationCloneNotAllowed");
      })
  );

  it.effect(
    "clones segments and automations with exact-name remapping, null placeholders for unmatched refs, and draft status",
    () =>
      Effect.gen(function* testCloneSegmentAndAutomation() {
        const sourceSegment = new Segment({
          createdAt: NOW,
          definition: {
            match: "all",
            rules: [
              {
                kind: "list_subscription",
                listId: LST_SRC_NEWS,
                operator: "subscribed",
              },
              {
                kind: "list_subscription",
                listId: LST_SRC_VIP,
                operator: "subscribed",
              },
              { kind: "tag", operator: "has", tagId: TAG_SRC_VIP },
              { fieldKey: "first_name", kind: "field", operator: "is_set" },
            ],
          },
          id: SEG_SRC,
          name: "VIP Newsletter",
          updatedAt: NOW,
        });

        const sourceAutomation = new Automation({
          createdAt: NOW,
          draftDefinition: {
            entryStepId: "step_send",
            goal: null,
            steps: [
              {
                document: null,
                format: "html",
                fromEmail: "hello@fernhill.example",
                fromName: "Fernhill",
                html: CampaignHtml.make("<p>Welcome</p>"),
                id: "step_send",
                kind: "send",
                nextStepId: "step_list",
                preheader: null,
                providerConnectionId: PRV_SRC,
                replyTo: null,
                subject: "Welcome",
                text: null,
                trackClicks: true,
                trackOpens: true,
              },
              {
                id: "step_list",
                kind: "add_to_list",
                listId: LST_SRC_NEWS,
                nextStepId: null,
              },
            ],
            trigger: {
              kind: "list_joined",
              listId: LST_SRC_VIP,
              reEntry: "once",
            },
          },
          id: AUT_SRC,
          name: "Welcome series",
          providerConnectionId: PRV_SRC,
          publishedVersion: null,
          publishedVersionId: null,
          status: "active",
          updatedAt: NOW,
        });

        let savedAutomationDraft: AutomationDraft | null = null;

        const sharedLayer = Layer.mergeAll(
          makeAccessLayer({
            hosted: false,
            sourceAccess: { role: "owner", suspended: false },
            targetAccess: { role: "admin", suspended: false },
          }),
          InMemoryStorageLive,
          Layer.mock(Images, {}),
          Layer.mock(Lists, {
            names: Effect.gen(function* listNamesForOrg() {
              const orgId = yield* currentOrganizationId;

              return orgId === ORG_A
                ? [
                    { id: LST_SRC_NEWS, name: "Newsletter" },
                    { id: LST_SRC_VIP, name: "VIP Subscribers" },
                  ]
                : [{ id: LST_DST_NEWS, name: "Newsletter" }];
            }),
          }),
          Layer.mock(Tags, {
            all: Effect.gen(function* tagsForOrg() {
              const orgId = yield* currentOrganizationId;

              return orgId === ORG_A
                ? [
                    new Tag({
                      contactCount: 1,
                      createdAt: NOW,
                      id: TAG_SRC_VIP,
                      name: "VIP",
                    }),
                  ]
                : [
                    new Tag({
                      contactCount: 0,
                      createdAt: NOW,
                      id: TAG_DST_VIP,
                      name: "VIP",
                    }),
                  ];
            }),
          }),
          Layer.mock(ContactFields, {
            list: () =>
              Effect.succeed([
                new ContactField({
                  createdAt: NOW,
                  id: ContactFieldIdSchema.make(
                    "fld_01h455vb4pex5vsknk084sn02a"
                  ),
                  key: "first_name",
                  name: "First name",
                  type: "text",
                }),
              ]),
          }),
          Layer.mock(SendingDomains, {
            list: () =>
              Effect.succeed([
                new SendingDomain({
                  check: null,
                  createdAt: NOW,
                  dkimSelectors: ["s1"],
                  domain: "northbound.example",
                  id: DOM_DST,
                  returnPath: null,
                }),
              ]),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.gen(function* providersForOrg() {
              const orgId = yield* currentOrganizationId;

              return orgId === ORG_A
                ? [
                    new SmtpConnection({
                      bounceMailbox: null,
                      createdAt: NOW,
                      defaultForCampaigns: true,
                      defaultForTransactional: false,
                      emailsPerMinute: null,
                      from: { email: "hello@fernhill.example", name: null },
                      id: PRV_SRC,
                      name: "Source SMTP",
                      provider: "smtp",
                      signsIn: true,
                      smtp: {
                        host: "smtp.fernhill.example",
                        port: 587,
                        security: "starttls",
                      },
                      webhookConfigured: false,
                    }),
                  ]
                : [];
            }),
          }),
          Layer.mock(Segments, {
            create: (draft) =>
              Effect.succeed(
                new Segment({
                  createdAt: NOW,
                  definition: draft.definition,
                  id: SEG_DST,
                  name: draft.name,
                  updatedAt: NOW,
                })
              ),
            get: () => Effect.succeed(sourceSegment),
          }),
          Layer.mock(Automations, {
            create: (draft) => {
              savedAutomationDraft = draft;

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
                  providerConnectionId: draft.providerConnectionId ?? null,
                  publishedVersion: null,
                  publishedVersionId: null,
                  status: "draft",
                  updatedAt: NOW,
                })
              );
            },
            get: () => Effect.succeed(sourceAutomation),
          })
        );

        const segResult = yield* cloneSegmentToOrganization(
          SEG_SRC,
          ORG_B
        ).pipe(Effect.provide(sharedLayer));

        const segJson = JSON.stringify(segResult.segment.definition);
        assert.isFalse(segJson.includes(LST_SRC_NEWS));
        assert.isFalse(segJson.includes(LST_SRC_VIP));
        assert.isFalse(segJson.includes(TAG_SRC_VIP));
        assert.isTrue(segJson.includes(LST_DST_NEWS));
        assert.isTrue(segJson.includes(TAG_DST_VIP));
        assert.strictEqual(segResult.summary.unresolved.length, 1);
        assert.strictEqual(
          segResult.summary.unresolved[0]?.actionLabel,
          "Needs list"
        );
        assert.strictEqual(segResult.summary.matched.length, 3);

        const autResult = yield* cloneAutomationToOrganization(
          AUT_SRC,
          ORG_B
        ).pipe(Effect.provide(sharedLayer));

        assert.strictEqual(autResult.automation.status, "draft");
        assert.strictEqual(autResult.automation.publishedVersionId, null);
        assert.strictEqual(autResult.automation.providerConnectionId, null);
        assert.isNotNull(savedAutomationDraft);

        const autJson = JSON.stringify(autResult.automation.draftDefinition);
        assert.isFalse(autJson.includes(LST_SRC_NEWS));
        assert.isFalse(autJson.includes(LST_SRC_VIP));
        assert.isFalse(autJson.includes(PRV_SRC));
        assert.isFalse(autJson.includes("fernhill.example"));
        assert.isTrue(autJson.includes(LST_DST_NEWS));

        assert.deepStrictEqual(
          autResult.summary.unresolved.map((item) => item.actionLabel),
          ["Needs list", "Needs domain", "Needs provider"]
        );
      })
  );

  it.effect(
    "scrubs missing source image URLs in visual Templates and Automation Send Steps so cloned documents still pass loadBlocksDocument",
    () =>
      Effect.gen(function* testMissingImageScrubPassesLoadBlocksDocument() {
        const visualDocWithMissingImages = {
          kind: "blocks",
          rows: [
            {
              columns: [
                {
                  blocks: [
                    {
                      id: "blk_img_missing",
                      props: {
                        alt: "Hero banner",
                        href: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?dl=1#top`,
                        src: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?w=600#hero`,
                      },
                      type: "image",
                    },
                    {
                      id: "blk_vid_missing",
                      props: {
                        play: "on",
                        playThumbnail: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?play=1`,
                        thumbnail: `/api/organizations/${ORG_A}/images/${IMG_MISSING}?thumb=1`,
                        url: "https://external.example/video",
                      },
                      type: "video",
                    },
                  ],
                  id: "col_1",
                  props: {
                    backgroundColor: "#ffffff",
                    backgroundImage: {
                      size: "cover",
                      url: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?col=1`,
                    },
                  },
                  width: 100,
                },
              ],
              id: "row_1",
              props: {
                backgroundColor: "#f4f4f5",
                backgroundImage: {
                  size: "cover",
                  url: `https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?row=1`,
                },
              },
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
          document: visualDocWithMissingImages,
          format: "visual",
          hasUnpublishedChanges: false,
          html: CampaignHtml.make(
            `<img src="https://cdn.mailquilt.example/images/${ORG_A}/${IMG_MISSING}?w=600#hero" />`
          ),
          id: TPL_SRC,
          locales: [],
          localeVariants: [],
          markdown: null,
          mjml: null,
          name: "Missing image visual template",
          publishedVersionId: null,
          publishedVersionNumber: null,
          requiredVariables: [],
          revision: 1,
          subject: "Hello",
          text: "Hello",
          updatedAt: NOW,
        });

        const sourceAutomation = new Automation({
          createdAt: NOW,
          draftDefinition: {
            entryStepId: "step_send",
            goal: null,
            steps: [
              {
                document: visualDocWithMissingImages,
                format: "html",
                fromEmail: null,
                fromName: null,
                html: CampaignHtml.make("<p>Hello</p>"),
                id: "step_send",
                kind: "send",
                nextStepId: null,
                preheader: null,
                providerConnectionId: null,
                replyTo: null,
                subject: "Hello",
                text: null,
                trackClicks: false,
                trackOpens: false,
              },
            ],
            trigger: {
              kind: "list_joined",
              listId: null,
              reEntry: "once",
            },
          },
          id: AUT_SRC,
          name: "Visual automation with missing image",
          providerConnectionId: null,
          publishedVersion: null,
          publishedVersionId: null,
          status: "draft",
          updatedAt: NOW,
        });

        const layer = Layer.mergeAll(
          makeAccessLayer({
            hosted: false,
            sourceAccess: { role: "owner", suspended: false },
            targetAccess: { role: "admin", suspended: false },
          }),
          InMemoryStorageLive,
          Layer.mock(Images, {
            get: (id) => Effect.fail(new ImageNotFound({ id })),
          }),
          Layer.mock(Lists, { names: Effect.succeed([]) }),
          Layer.mock(Tags, { all: Effect.succeed([]) }),
          Layer.mock(ContactFields, { list: () => Effect.succeed([]) }),
          Layer.mock(SendingDomains, { list: () => Effect.succeed([]) }),
          Layer.mock(ProviderConnections, { all: Effect.succeed([]) }),
          Layer.mock(Templates, {
            create: (input) =>
              Effect.succeed(
                new Template({
                  createdAt: NOW,
                  defaultLocale: input.defaultLocale,
                  document: input.document,
                  format: input.format,
                  hasUnpublishedChanges: false,
                  html: CampaignHtml.make(input.html),
                  id: TPL_DST,
                  locales: [],
                  localeVariants: [],
                  markdown: input.markdown,
                  mjml: input.mjml,
                  name: input.name,
                  publishedVersionId: null,
                  publishedVersionNumber: null,
                  requiredVariables: [],
                  revision: 1,
                  subject: input.subject,
                  text: input.text,
                  updatedAt: NOW,
                })
              ),
            get: () => Effect.succeed(sourceTemplate),
          }),
          Layer.mock(Automations, {
            create: (draft) =>
              Effect.succeed(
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
              ),
            get: () => Effect.succeed(sourceAutomation),
          })
        );

        const clonedTemplate = yield* cloneTemplateToOrganization(
          TPL_SRC,
          ORG_B
        ).pipe(Effect.provide(layer));

        const templateLoaded = loadBlocksDocument(
          clonedTemplate.template.document
        );

        assert.isTrue(templateLoaded.ok);
        assert.isFalse(
          JSON.stringify(clonedTemplate.template.document).includes(ORG_A)
        );
        assert.isFalse(clonedTemplate.template.html.includes("?w=600"));
        assert.strictEqual(clonedTemplate.summary.unresolved[0]?.kind, "image");

        const clonedAutomation = yield* cloneAutomationToOrganization(
          AUT_SRC,
          ORG_B
        ).pipe(Effect.provide(layer));

        const [sendStep] = clonedAutomation.automation.draftDefinition.steps;
        assert.isDefined(sendStep);
        assert.strictEqual(sendStep?.kind, "send");

        if (sendStep?.kind === "send") {
          const stepLoaded = loadBlocksDocument(sendStep.document);
          assert.isTrue(stepLoaded.ok);
          assert.isFalse(JSON.stringify(sendStep.document).includes(ORG_A));
        }
      })
  );
});
