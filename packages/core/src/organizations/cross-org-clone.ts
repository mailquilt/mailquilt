import { loadBlocksDocument } from "@mailquilt/core";
import type {
  AutomationDraft,
  AutomationId,
  AutomationStep,
  AutomationTrigger,
  BranchComparisonOperator,
  CloneResolutionMatchedItem,
  CloneResolutionUnresolvedItem,
  ContactField,
  ContactFieldType,
  ContactFieldValue,
  ImageId,
  ListId,
  OrganizationId,
  ProviderConnectionId,
  SegmentDefinition,
  SegmentId,
  SegmentPredicate,
  SegmentRuleItem,
  TagId,
  TemplateDocumentValue,
  TemplateId,
} from "@repo/domain";
import {
  BillingAccountReadOnly,
  CampaignHtml,
  ClonedAutomationResult,
  ClonedSegmentResult,
  ClonedTemplateResult,
  collectSourceOrganizationImageIds,
  collectSourceOrganizationImageIdsInJson,
  countLockedRegions,
  CrossOrganizationCloneNotAllowed,
  describeLockedRows,
  hasRole,
  imageStorageKey,
  InsufficientRole,
  newImageId,
  OrganizationNotFound,
  OrganizationSuspended,
  rewriteOrganizationImageUrls,
  rewriteOrganizationImageUrlsInJson,
  StorageUnavailable,
  stripSyncedRowReferences,
  TemplateDocument,
  validateContactFieldValue,
  validateSegmentFieldPredicate,
} from "@repo/domain";
import { Effect, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { CurrentUser } from "../account/current-user.ts";
import { Automations } from "../automations/automations-port.ts";
import { ContactFields } from "../contacts/contact-fields.ts";
import { Segments } from "../contacts/segments.ts";
import { Tags } from "../contacts/tags.ts";
import { Images } from "../images/images.ts";
import { Storage } from "../images/storage.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { Lists } from "../lists/lists.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { Templates } from "../templates/templates.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "./current-organization.ts";
import {
  Organizations,
  organizationTwoFactorRequiredError,
} from "./organizations.ts";

const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

const withOrg =
  (organizationId: OrganizationId) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: organizationId })
    );

const verifyTargetAccessWithAccessOf = (input: {
  readonly accessOf: NonNullable<Organizations["Service"]["accessOf"]>;
  readonly hosted: boolean;
  readonly sourceOrganizationId: OrganizationId;
  readonly targetOrganizationId: OrganizationId;
  readonly user: typeof CurrentUser.Service;
}) =>
  Effect.gen(function* checkJoinedTargetAccess() {
    const targetAccessOption = yield* input.accessOf(
      input.user.id,
      input.targetOrganizationId,
      { checkBillingReadOnly: input.hosted }
    );

    if (Option.isNone(targetAccessOption)) {
      return yield* new OrganizationNotFound();
    }

    const targetAccess = targetAccessOption.value;

    const enrolled =
      targetAccess.twoFactorEnabled ?? input.user.twoFactorEnabled;

    if (targetAccess.requireTwoFactor === true && enrolled !== true) {
      return yield* organizationTwoFactorRequiredError(
        input.targetOrganizationId,
        targetAccess.organizationName
      );
    }

    if (!hasRole(targetAccess.role, "admin")) {
      return yield* new InsufficientRole({ required: "admin" });
    }

    if (targetAccess.suspended) {
      return yield* new OrganizationSuspended();
    }

    if (!input.hosted) {
      return {
        sourceOrganizationId: input.sourceOrganizationId,
        userId: input.user.id,
      };
    }

    const sourceAccessOption = yield* input.accessOf(
      input.user.id,
      input.sourceOrganizationId,
      { checkBillingReadOnly: true }
    );

    const sourceBillingAccountId = Option.isSome(sourceAccessOption)
      ? (sourceAccessOption.value.billingAccountId ?? null)
      : null;

    const targetBillingAccountId = targetAccess.billingAccountId ?? null;

    if (
      sourceBillingAccountId === null ||
      targetBillingAccountId === null ||
      sourceBillingAccountId !== targetBillingAccountId
    ) {
      return yield* new CrossOrganizationCloneNotAllowed({
        detail:
          "Cross-organization cloning is only allowed between organizations in the same billing account.",
        reason: "different_billing_account",
      });
    }

    if (targetAccess.billingReadOnly === true) {
      return yield* new BillingAccountReadOnly();
    }

    return {
      sourceOrganizationId: input.sourceOrganizationId,
      userId: input.user.id,
    };
  });

const verifyTargetAccessFallback = (input: {
  readonly hosted: boolean;
  readonly organizations: Organizations["Service"];
  readonly sourceOrganizationId: OrganizationId;
  readonly targetOrganizationId: OrganizationId;
  readonly user: typeof CurrentUser.Service;
}) =>
  Effect.gen(function* checkFallbackTargetAccess() {
    const targetRole = yield* input.organizations.roleOf(
      input.user.id,
      input.targetOrganizationId
    );

    if (Option.isNone(targetRole)) {
      return yield* new OrganizationNotFound();
    }

    if (input.organizations.twoFactorPolicy !== undefined) {
      const targetPolicy = yield* input.organizations.twoFactorPolicy.pipe(
        withOrg(input.targetOrganizationId)
      );

      if (
        targetPolicy.requireTwoFactor &&
        input.user.twoFactorEnabled !== true
      ) {
        return yield* organizationTwoFactorRequiredError(
          input.targetOrganizationId
        );
      }
    }

    if (!hasRole(targetRole.value, "admin")) {
      return yield* new InsufficientRole({ required: "admin" });
    }

    const targetSuspended = yield* input.organizations.isSuspended.pipe(
      withOrg(input.targetOrganizationId)
    );

    if (targetSuspended) {
      return yield* new OrganizationSuspended();
    }

    if (input.hosted) {
      return yield* new CrossOrganizationCloneNotAllowed({
        detail:
          "Cross-organization cloning is only allowed between organizations in the same billing account.",
        reason: "different_billing_account",
      });
    }

    return {
      sourceOrganizationId: input.sourceOrganizationId,
      userId: input.user.id,
    };
  });

const requireCrossOrgCloneAccess = (targetOrganizationId: OrganizationId) =>
  Effect.gen(function* verifyCrossOrgCloneAccess() {
    const sourceOrganizationId = yield* currentOrganizationId;

    if (targetOrganizationId === sourceOrganizationId) {
      return yield* new CrossOrganizationCloneNotAllowed({
        detail: "Choose a different destination organization.",
        reason: "same_organization",
      });
    }

    const user = yield* CurrentUser;
    const organizations = yield* Organizations;
    const mode = yield* Effect.serviceOption(DeploymentMode);
    const hosted = Option.isSome(mode) && mode.value.hosted;

    if (organizations.accessOf !== undefined) {
      return yield* verifyTargetAccessWithAccessOf({
        accessOf: organizations.accessOf,
        hosted,
        sourceOrganizationId,
        targetOrganizationId,
        user,
      });
    }

    return yield* verifyTargetAccessFallback({
      hosted,
      organizations,
      sourceOrganizationId,
      targetOrganizationId,
      user,
    });
  });

const cleanupTargetImages = (input: {
  readonly imageIds: readonly ImageId[];
  readonly keys: readonly string[];
  readonly targetOrganizationId: OrganizationId;
}) =>
  Effect.gen(function* removeOrphanedTargetImages() {
    if (input.imageIds.length > 0) {
      const images = yield* Images;

      yield* Effect.forEach(
        input.imageIds,
        (id) =>
          images
            .remove(id)
            .pipe(withOrg(input.targetOrganizationId), Effect.ignore),
        { discard: true }
      );
    }

    if (input.keys.length > 0) {
      const storage = yield* Storage;

      yield* Effect.forEach(
        input.keys,
        (key) => storage.delete(key).pipe(Effect.ignore),
        { discard: true }
      );
    }
  });

const duplicateReferencedImages = (input: {
  readonly imageIds: ReadonlySet<ImageId>;
  readonly sourceOrganizationId: OrganizationId;
  readonly targetOrganizationId: OrganizationId;
  readonly uploadedByUserId: typeof CurrentUser.Service.id;
}) =>
  Effect.gen(function* copyOrgImages() {
    const idMap = new Map<ImageId, ImageId>();
    const missingIds = new Set<ImageId>();
    const uploadedKeys: string[] = [];
    const createdImageIds: ImageId[] = [];

    if (input.imageIds.size === 0) {
      return {
        copiedCount: 0,
        createdImageIds,
        idMap,
        missingIds,
        uploadedKeys,
      };
    }

    const images = yield* Images;
    const storage = yield* Storage;

    const cleanup = () =>
      cleanupTargetImages({
        imageIds: createdImageIds,
        keys: uploadedKeys,
        targetOrganizationId: input.targetOrganizationId,
      });

    return yield* Effect.gen(function* copyEachImage() {
      for (const sourceImageId of input.imageIds) {
        const recordOption = yield* images.get(sourceImageId).pipe(
          withOrg(input.sourceOrganizationId),
          Effect.map(Option.some),
          Effect.catchTag("ImageNotFound", () => Effect.succeed(Option.none()))
        );

        if (Option.isNone(recordOption)) {
          missingIds.add(sourceImageId);
          continue;
        }

        const sourceRecord = recordOption.value;

        const storedOption = yield* storage.get(sourceRecord.storageKey).pipe(
          Effect.catchTag("StorageError", () =>
            Effect.fail(
              new StorageUnavailable({
                detail: "Image storage is temporarily unavailable.",
              })
            )
          )
        );

        if (Option.isNone(storedOption)) {
          missingIds.add(sourceImageId);
          continue;
        }

        const targetImageId = yield* newImageId.pipe(
          Effect.provide(SecureRandom.layerWebCrypto)
        );

        const targetStorageKey = imageStorageKey(
          input.targetOrganizationId,
          targetImageId
        );

        yield* storage
          .put(
            targetStorageKey,
            storedOption.value.body,
            sourceRecord.contentType
          )
          .pipe(
            Effect.catchTag("StorageError", () =>
              Effect.fail(
                new StorageUnavailable({
                  detail: "Image storage is temporarily unavailable.",
                })
              )
            )
          );

        uploadedKeys.push(targetStorageKey);

        yield* images
          .create({
            byteSize: storedOption.value.body.byteLength,
            contentType: sourceRecord.contentType,
            filename: sourceRecord.filename,
            id: targetImageId,
            storageKey: targetStorageKey,
            uploadedByUserId: input.uploadedByUserId,
          })
          .pipe(withOrg(input.targetOrganizationId));

        createdImageIds.push(targetImageId);
        idMap.set(sourceImageId, targetImageId);
      }

      return {
        copiedCount: idMap.size,
        createdImageIds,
        idMap,
        missingIds,
        uploadedKeys,
      };
    }).pipe(Effect.onError(cleanup));
  });

const rewriteDocumentForTarget = (
  document: TemplateDocumentValue | null,
  sourceOrganizationId: OrganizationId,
  targetOrganizationId: OrganizationId,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds: ReadonlySet<ImageId>
) => {
  if (document === null) {
    return Effect.succeed<TemplateDocumentValue | null>(null);
  }

  const stripped = stripSyncedRowReferences(document);

  const rewritten = rewriteOrganizationImageUrlsInJson(
    stripped,
    sourceOrganizationId,
    targetOrganizationId,
    idMap,
    missingIds
  );

  const decoded = decodeTemplateDocument(rewritten);

  if (Option.isNone(decoded)) {
    return Effect.die(
      new Error(
        "Rewritten visual document failed TemplateDocument schema validation during cross-organization clone."
      )
    );
  }

  const loaded = loadBlocksDocument(decoded.value);

  if (!loaded.ok) {
    return Effect.die(
      new Error(
        `Rewritten visual document failed BlocksDocument validation during cross-organization clone: ${loaded.reason}`
      )
    );
  }

  return Effect.succeed<TemplateDocumentValue | null>(decoded.value);
};

const templateFormatLabel = (
  format: "visual" | "html" | "mjml" | "markdown"
) => {
  if (format === "visual") {
    return "Visual";
  }

  if (format === "markdown") {
    return "Markdown";
  }

  return format === "mjml" ? "MJML" : "HTML";
};

const countVisualRows = (document: TemplateDocumentValue | null) => {
  if (document === null || !Array.isArray(document.rows)) {
    return 0;
  }

  return document.rows.length;
};

/**
 * Clones a Template into another Organization owned/administered by the same
 * signed-in user. Duplicates all referenced source-Organization image blobs
 * into destination storage, rewrites URLs, strips cross-Organization synced
 * row IDs, preserves locked brand regions, and lands as an unpublished draft.
 */
export const cloneTemplateToOrganization = (
  templateId: TemplateId,
  targetOrganizationId: OrganizationId
) =>
  Effect.gen(function* cloneTemplateAcrossOrgs() {
    const { sourceOrganizationId, userId } =
      yield* requireCrossOrgCloneAccess(targetOrganizationId);

    const templates = yield* Templates;

    const source = yield* templates
      .get(templateId)
      .pipe(withOrg(sourceOrganizationId));

    const imageIds = new Set<ImageId>();

    if (source.document !== null) {
      collectSourceOrganizationImageIdsInJson(
        source.document,
        sourceOrganizationId,
        imageIds
      );
    }

    for (const part of [
      source.html,
      source.markdown,
      source.mjml,
      source.text,
      ...source.localeVariants.flatMap((variant) => [
        variant.html,
        variant.markdown,
        variant.mjml,
        variant.text,
      ]),
    ]) {
      if (part !== null) {
        for (const id of collectSourceOrganizationImageIds(
          part,
          sourceOrganizationId
        )) {
          imageIds.add(id);
        }
      }
    }

    const copiedImages = yield* duplicateReferencedImages({
      imageIds,
      sourceOrganizationId,
      targetOrganizationId,
      uploadedByUserId: userId,
    });

    const { created, nextDocument } = yield* Effect.gen(
      function* rewriteAndCreateTemplate() {
        const rewrittenDoc = yield* rewriteDocumentForTarget(
          source.document,
          sourceOrganizationId,
          targetOrganizationId,
          copiedImages.idMap,
          copiedImages.missingIds
        );

        const rewriteText = (value: string) =>
          rewriteOrganizationImageUrls(
            value,
            sourceOrganizationId,
            targetOrganizationId,
            copiedImages.idMap,
            copiedImages.missingIds
          );

        const nextHtml = rewriteText(source.html);

        const nextMarkdown =
          source.markdown === null ? null : rewriteText(source.markdown);

        const nextMjml = source.mjml === null ? null : rewriteText(source.mjml);
        const nextText = rewriteText(source.text);

        const nextLocaleVariants = source.localeVariants.map((variant) => ({
          ...variant,
          html: rewriteText(variant.html),
          markdown:
            variant.markdown === null ? null : rewriteText(variant.markdown),
          mjml: variant.mjml === null ? null : rewriteText(variant.mjml),
          text: rewriteText(variant.text),
        }));

        const inserted = yield* templates
          .create({
            defaultLocale: source.defaultLocale,
            document: rewrittenDoc,
            format: source.format,
            html: nextHtml,
            localeVariants: nextLocaleVariants,
            markdown: nextMarkdown,
            mjml: nextMjml,
            name: source.name,
            requiredVariables: source.requiredVariables,
            subject: source.subject,
            text: nextText,
          })
          .pipe(withOrg(targetOrganizationId));

        return { created: inserted, nextDocument: rewrittenDoc };
      }
    ).pipe(
      Effect.onError(() =>
        cleanupTargetImages({
          imageIds: copiedImages.createdImageIds,
          keys: copiedImages.uploadedKeys,
          targetOrganizationId,
        })
      )
    );

    const matched: CloneResolutionMatchedItem[] = [];
    const unresolved: CloneResolutionUnresolvedItem[] = [];

    const rowCount = countVisualRows(nextDocument);

    const contentDetail =
      source.format === "visual"
        ? `Visual template with ${rowCount} ${rowCount === 1 ? "row" : "rows"}`
        : `${templateFormatLabel(source.format)} template source and rendered output`;

    matched.push({
      detail: contentDetail,
      kind: "content",
      label:
        source.format === "visual"
          ? "Visual layout and copy"
          : `${templateFormatLabel(source.format)} layout and copy`,
      status: "copied",
    });

    if (copiedImages.copiedCount > 0) {
      matched.push({
        detail: "Copied to destination storage",
        kind: "image",
        label:
          copiedImages.copiedCount === 1
            ? "Template image (1)"
            : `Template images (${copiedImages.copiedCount})`,
        status: "copied",
      });
    }

    const lockedCount = countLockedRegions(nextDocument);

    if (lockedCount > 0) {
      const descriptions = describeLockedRows(nextDocument);

      matched.push({
        detail: descriptions.join(" and "),
        kind: "locked_region",
        label:
          lockedCount === 1
            ? "Locked brand region (1)"
            : `Locked brand regions (${lockedCount})`,
        status: "preserved",
      });
    }

    if (source.requiredVariables.length > 0) {
      matched.push({
        detail: source.requiredVariables.map((v) => v.key).join(", "),
        kind: "variable",
        label:
          source.requiredVariables.length === 1
            ? "Required variable (1)"
            : `Required variables (${source.requiredVariables.length})`,
        status: "copied",
      });
    }

    if (copiedImages.missingIds.size > 0) {
      const missingCount = copiedImages.missingIds.size;

      unresolved.push({
        actionLabel: "Needs image",
        detail:
          missingCount === 1
            ? "1 source image was no longer available and was cleared"
            : `${missingCount} source images were no longer available and were cleared`,
        kind: "image",
        label: "Missing source images",
      });
    }

    return new ClonedTemplateResult({
      summary: { matched, unresolved },
      targetOrganizationId,
      template: created,
    });
  });

const pushUniqueMatched = (
  items: CloneResolutionMatchedItem[],
  seen: Set<string>,
  dedupeKey: string,
  item: CloneResolutionMatchedItem
) => {
  if (!seen.has(dedupeKey)) {
    seen.add(dedupeKey);
    items.push(item);
  }
};

const pushUniqueUnresolved = (
  items: CloneResolutionUnresolvedItem[],
  seen: Set<string>,
  dedupeKey: string,
  item: CloneResolutionUnresolvedItem
) => {
  if (!seen.has(dedupeKey)) {
    seen.add(dedupeKey);
    items.push(item);
  }
};

const buildNameLookup = <Id extends string>(
  items: readonly { readonly id: Id; readonly name: string }[]
) => {
  const byId = new Map<Id, string>();
  const byName = new Map<string, Id>();

  for (const item of items) {
    byId.set(item.id, item.name);

    if (!byName.has(item.name)) {
      byName.set(item.name, item.id);
    }
  }

  return { byId, byName };
};

const buildFieldLookup = (fields: readonly ContactField[]) => {
  const byKey = new Map<string, ContactField>();

  for (const field of fields) {
    byKey.set(field.key, field);
  }

  return byKey;
};

/**
 * Clones a Segment into another Organization, remapping Lists, Tags, and
 * custom fields by exact name/key where matched and clearing unmatched or
 * org-private (Campaign) references to safe `null` placeholders so zero
 * source Organization IDs ever leak.
 */
export const cloneSegmentToOrganization = (
  segmentId: SegmentId,
  targetOrganizationId: OrganizationId
) =>
  Effect.gen(function* cloneSegmentAcrossOrgs() {
    const { sourceOrganizationId } =
      yield* requireCrossOrgCloneAccess(targetOrganizationId);

    const segments = yield* Segments;
    const lists = yield* Lists;
    const tags = yield* Tags;
    const contactFields = yield* ContactFields;

    const source = yield* segments
      .get(segmentId)
      .pipe(withOrg(sourceOrganizationId));

    const [sourceLists, targetLists, sourceTags, targetTags, targetFields] =
      yield* Effect.all([
        lists.names.pipe(withOrg(sourceOrganizationId)),
        lists.names.pipe(withOrg(targetOrganizationId)),
        tags.all.pipe(withOrg(sourceOrganizationId)),
        tags.all.pipe(withOrg(targetOrganizationId)),
        contactFields.list().pipe(withOrg(targetOrganizationId)),
      ]);

    const sourceListMap = buildNameLookup<ListId>(sourceLists);
    const targetListMap = buildNameLookup<ListId>(targetLists);
    const sourceTagMap = buildNameLookup<TagId>(sourceTags);
    const targetTagMap = buildNameLookup<TagId>(targetTags);
    const targetFieldMap = buildFieldLookup(targetFields);

    const matched: CloneResolutionMatchedItem[] = [];
    const matchedSeen = new Set<string>();
    const unresolved: CloneResolutionUnresolvedItem[] = [];
    const unresolvedSeen = new Set<string>();

    const remapPredicate = (predicate: SegmentPredicate) => {
      if (predicate.kind === "list_subscription") {
        if (predicate.listId === null) {
          pushUniqueUnresolved(unresolved, unresolvedSeen, "list:null", {
            actionLabel: "Needs list",
            detail: "Choose a list for this segment rule",
            kind: "list",
            label: "List rule",
          });

          return predicate;
        }

        const sourceName = sourceListMap.byId.get(predicate.listId);

        const mappedId =
          sourceName === undefined
            ? undefined
            : targetListMap.byName.get(sourceName);

        if (mappedId !== undefined && sourceName !== undefined) {
          pushUniqueMatched(matched, matchedSeen, `list:${sourceName}`, {
            detail: "Matched by exact name",
            kind: "list",
            label: `${sourceName} list`,
            status: "remapped",
          });

          return { ...predicate, listId: mappedId };
        }

        pushUniqueUnresolved(
          unresolved,
          unresolvedSeen,
          `list:${sourceName ?? predicate.listId}`,
          {
            actionLabel: "Needs list",
            detail:
              sourceName === undefined
                ? "Source list no longer exists"
                : `No list named “${sourceName}” found`,
            kind: "list",
            label: "List rule",
          }
        );

        return { ...predicate, listId: null };
      }

      if (predicate.kind === "tag") {
        if (predicate.tagId === null) {
          pushUniqueUnresolved(unresolved, unresolvedSeen, "tag:null", {
            actionLabel: "Needs tag",
            detail: "Choose a tag for this segment rule",
            kind: "tag",
            label: "Tag rule",
          });

          return predicate;
        }

        const sourceName = sourceTagMap.byId.get(predicate.tagId);

        const mappedId =
          sourceName === undefined
            ? undefined
            : targetTagMap.byName.get(sourceName);

        if (mappedId !== undefined && sourceName !== undefined) {
          pushUniqueMatched(matched, matchedSeen, `tag:${sourceName}`, {
            detail: "Matched by exact name",
            kind: "tag",
            label: `${sourceName} tag`,
            status: "remapped",
          });

          return { ...predicate, tagId: mappedId };
        }

        pushUniqueUnresolved(
          unresolved,
          unresolvedSeen,
          `tag:${sourceName ?? predicate.tagId}`,
          {
            actionLabel: "Needs tag",
            detail:
              sourceName === undefined
                ? "Source tag no longer exists"
                : `No tag named “${sourceName}” found`,
            kind: "tag",
            label: "Tag rule",
          }
        );

        return { ...predicate, tagId: null };
      }

      if (predicate.kind === "field") {
        if (predicate.fieldKey === null) {
          pushUniqueUnresolved(unresolved, unresolvedSeen, "field:null", {
            actionLabel: "Needs field",
            detail: "Choose a custom field for this segment rule",
            kind: "field",
            label: "Custom field rule",
          });

          return predicate;
        }

        const targetField = targetFieldMap.get(predicate.fieldKey);

        if (targetField !== undefined) {
          const valid = validateSegmentFieldPredicate(
            targetField.type,
            predicate
          );

          if (valid.ok) {
            pushUniqueMatched(
              matched,
              matchedSeen,
              `field:${predicate.fieldKey}`,
              {
                detail: "Matched by exact key",
                kind: "field",
                label: `Custom field ${predicate.fieldKey}`,
                status: "remapped",
              }
            );

            return predicate;
          }

          pushUniqueUnresolved(
            unresolved,
            unresolvedSeen,
            `field:${predicate.fieldKey}`,
            {
              actionLabel: "Needs field",
              detail: `Custom field “${predicate.fieldKey}” has a different type in destination`,
              kind: "field",
              label: `Custom field ${predicate.fieldKey}`,
            }
          );

          return { ...predicate, fieldKey: null };
        }

        pushUniqueUnresolved(
          unresolved,
          unresolvedSeen,
          `field:${predicate.fieldKey}`,
          {
            actionLabel: "Needs field",
            detail: `No custom field with key “${predicate.fieldKey}” found`,
            kind: "field",
            label: `Custom field ${predicate.fieldKey}`,
          }
        );

        return { ...predicate, fieldKey: null };
      }

      if (predicate.kind === "campaign_activity") {
        pushUniqueUnresolved(unresolved, unresolvedSeen, "campaign", {
          actionLabel: "Needs campaign",
          detail: "Campaigns are not shared across organizations",
          kind: "campaign",
          label: "Campaign activity rule",
        });

        return { ...predicate, campaignId: null };
      }

      return predicate;
    };

    const remapRuleItem = (item: SegmentRuleItem) => {
      if (item.kind === "group") {
        const mappedRules = item.rules.map(remapPredicate);
        const [first, ...rest] = mappedRules;

        return first === undefined
          ? item
          : ({ ...item, rules: [first, ...rest] } satisfies SegmentRuleItem);
      }

      return remapPredicate(item);
    };

    const mappedRules = source.definition.rules.map(remapRuleItem);
    const [firstRule, ...restRules] = mappedRules;

    const nextDefinition: SegmentDefinition =
      firstRule === undefined
        ? source.definition
        : {
            match: source.definition.match,
            rules: [firstRule, ...restRules],
          };

    if (matched.length === 0 && unresolved.length === 0) {
      matched.push({
        detail: "All portable contact rules copied as-is",
        kind: "content",
        label: "Segment rules",
        status: "copied",
      });
    }

    const created = yield* segments
      .create(
        {
          definition: nextDefinition,
          name: source.name,
        },
        { allowUnresolved: true }
      )
      .pipe(withOrg(targetOrganizationId));

    return new ClonedSegmentResult({
      segment: created,
      summary: { matched, unresolved },
      targetOrganizationId,
    });
  });

const RANGE_BRANCH_OPERATORS = new Set<BranchComparisonOperator>([
  "gt",
  "gte",
  "lt",
  "lte",
]);

type AutomationFieldCompatibilityCheck =
  | { readonly kind: "value"; readonly value: ContactFieldValue | null }
  | {
      readonly kind: "branch";
      readonly operator: BranchComparisonOperator;
      readonly value: ContactFieldValue | null;
    };

const isAutomationFieldCompatible = (
  fieldType: ContactFieldType,
  check: AutomationFieldCompatibilityCheck
) => {
  if (check.kind === "value") {
    return (
      check.value === null ||
      validateContactFieldValue(fieldType, check.value).ok
    );
  }

  if (check.operator === "is_set" || check.operator === "is_empty") {
    return true;
  }

  if (check.operator === "contains" && fieldType !== "text") {
    return false;
  }

  if (
    RANGE_BRANCH_OPERATORS.has(check.operator) &&
    fieldType !== "number" &&
    fieldType !== "date"
  ) {
    return false;
  }

  return (
    check.value !== null && validateContactFieldValue(fieldType, check.value).ok
  );
};

const emailDomainOf = (email: string) =>
  email.slice(email.lastIndexOf("@") + 1).toLowerCase();

const collectAutomationSendImageIds = (
  steps: readonly AutomationStep[],
  sourceOrganizationId: OrganizationId
) => {
  const imageIds = new Set<ImageId>();

  for (const step of steps) {
    if (step.kind !== "send") {
      continue;
    }

    if (step.document !== null) {
      collectSourceOrganizationImageIdsInJson(
        step.document,
        sourceOrganizationId,
        imageIds
      );
    }

    for (const part of [step.html, step.markdown ?? null, step.text]) {
      if (part !== null) {
        for (const id of collectSourceOrganizationImageIds(
          part,
          sourceOrganizationId
        )) {
          imageIds.add(id);
        }
      }
    }
  }

  return imageIds;
};

const collectVerifiedDomainNames = (
  domains: readonly {
    readonly check: { readonly status: string } | null;
    readonly domain: string;
  }[]
) => {
  const verified = new Set<string>();

  for (const domain of domains) {
    if (domain.check !== null && domain.check.status !== "blocked") {
      verified.add(domain.domain.toLowerCase());
    }
  }

  return verified;
};

/**
 * Clones an Automation into another Organization as an unpublished `draft` with
 * zero active runs, auto-remaps matching Lists, Tags, Contact Fields, Sending
 * Domains, and Provider Connections by exact name/key (clearing unmatched ones
 * to `null` placeholders so no source Organization ID leaks), copies referenced
 * internal images into destination storage, and returns a resolution summary.
 */
export const cloneAutomationToOrganization = (
  automationId: AutomationId,
  targetOrganizationId: OrganizationId
) =>
  Effect.gen(function* cloneAutomationAcrossOrgs() {
    const { sourceOrganizationId, userId } =
      yield* requireCrossOrgCloneAccess(targetOrganizationId);

    const automations = yield* Automations;
    const lists = yield* Lists;
    const tags = yield* Tags;
    const contactFields = yield* ContactFields;
    const sendingDomains = yield* SendingDomains;
    const providerConnections = yield* ProviderConnections;

    const source = yield* automations
      .get(automationId)
      .pipe(withOrg(sourceOrganizationId));

    const [
      sourceLists,
      targetLists,
      sourceTags,
      targetTags,
      targetFields,
      targetDomains,
      sourceProviders,
      targetProviders,
    ] = yield* Effect.all([
      lists.names.pipe(withOrg(sourceOrganizationId)),
      lists.names.pipe(withOrg(targetOrganizationId)),
      tags.all.pipe(withOrg(sourceOrganizationId)),
      tags.all.pipe(withOrg(targetOrganizationId)),
      contactFields.list().pipe(withOrg(targetOrganizationId)),
      sendingDomains.list().pipe(withOrg(targetOrganizationId)),
      providerConnections.all.pipe(withOrg(sourceOrganizationId)),
      providerConnections.all.pipe(withOrg(targetOrganizationId)),
    ]);

    const sourceListMap = buildNameLookup<ListId>(sourceLists);
    const targetListMap = buildNameLookup<ListId>(targetLists);
    const sourceTagMap = buildNameLookup<TagId>(sourceTags);
    const targetTagMap = buildNameLookup<TagId>(targetTags);
    const targetFieldMap = buildFieldLookup(targetFields);

    const sourceProviderMap =
      buildNameLookup<ProviderConnectionId>(sourceProviders);

    const targetProviderMap =
      buildNameLookup<ProviderConnectionId>(targetProviders);

    const verifiedTargetDomains = collectVerifiedDomainNames(targetDomains);

    const imageIds = collectAutomationSendImageIds(
      source.draftDefinition.steps,
      sourceOrganizationId
    );

    const copiedImages = yield* duplicateReferencedImages({
      imageIds,
      sourceOrganizationId,
      targetOrganizationId,
      uploadedByUserId: userId,
    });

    const matched: CloneResolutionMatchedItem[] = [];
    const matchedSeen = new Set<string>();
    const unresolved: CloneResolutionUnresolvedItem[] = [];
    const unresolvedSeen = new Set<string>();

    const remapListId = (listId: ListId | null, contextLabel: string) => {
      if (listId === null) {
        pushUniqueUnresolved(
          unresolved,
          unresolvedSeen,
          `list:${contextLabel}:null`,
          {
            actionLabel: "Needs list",
            detail: "Choose a list before publishing",
            kind: "list",
            label: contextLabel,
          }
        );

        return null;
      }

      const sourceName = sourceListMap.byId.get(listId);

      const mappedId =
        sourceName === undefined
          ? undefined
          : targetListMap.byName.get(sourceName);

      if (mappedId !== undefined && sourceName !== undefined) {
        pushUniqueMatched(matched, matchedSeen, `list:${sourceName}`, {
          detail: "Matched by exact name",
          kind: "list",
          label: `${sourceName} list`,
          status: "remapped",
        });

        return mappedId;
      }

      pushUniqueUnresolved(
        unresolved,
        unresolvedSeen,
        `list:${contextLabel}:${sourceName ?? listId}`,
        {
          actionLabel: "Needs list",
          detail:
            sourceName === undefined
              ? "Source list no longer exists"
              : `No list named “${sourceName}” found`,
          kind: "list",
          label: contextLabel,
        }
      );

      return null;
    };

    const remapTagId = (tagId: TagId | null, contextLabel: string) => {
      if (tagId === null) {
        pushUniqueUnresolved(
          unresolved,
          unresolvedSeen,
          `tag:${contextLabel}:null`,
          {
            actionLabel: "Needs tag",
            detail: "Choose a tag before publishing",
            kind: "tag",
            label: contextLabel,
          }
        );

        return null;
      }

      const sourceName = sourceTagMap.byId.get(tagId);

      const mappedId =
        sourceName === undefined
          ? undefined
          : targetTagMap.byName.get(sourceName);

      if (mappedId !== undefined && sourceName !== undefined) {
        pushUniqueMatched(matched, matchedSeen, `tag:${sourceName}`, {
          detail: "Matched by exact name",
          kind: "tag",
          label: `${sourceName} tag`,
          status: "remapped",
        });

        return mappedId;
      }

      pushUniqueUnresolved(
        unresolved,
        unresolvedSeen,
        `tag:${contextLabel}:${sourceName ?? tagId}`,
        {
          actionLabel: "Needs tag",
          detail:
            sourceName === undefined
              ? "Source tag no longer exists"
              : `No tag named “${sourceName}” found`,
          kind: "tag",
          label: contextLabel,
        }
      );

      return null;
    };

    const remapFieldKey = (
      fieldKey: string | null,
      contextLabel: string,
      compatibility: AutomationFieldCompatibilityCheck
    ) => {
      if (fieldKey === null) {
        pushUniqueUnresolved(
          unresolved,
          unresolvedSeen,
          `field:${contextLabel}:null`,
          {
            actionLabel: "Needs field",
            detail: "Choose a custom field before publishing",
            kind: "field",
            label: contextLabel,
          }
        );

        return null;
      }

      const targetField = targetFieldMap.get(fieldKey);

      if (targetField !== undefined) {
        if (isAutomationFieldCompatible(targetField.type, compatibility)) {
          pushUniqueMatched(matched, matchedSeen, `field:${fieldKey}`, {
            detail: "Matched by exact key",
            kind: "field",
            label: `Custom field ${fieldKey}`,
            status: "remapped",
          });

          return fieldKey;
        }

        pushUniqueUnresolved(
          unresolved,
          unresolvedSeen,
          `field:${contextLabel}:${fieldKey}:type`,
          {
            actionLabel: "Needs field",
            detail: `Custom field “${fieldKey}” has a different type in destination`,
            kind: "field",
            label: contextLabel,
          }
        );

        return null;
      }

      pushUniqueUnresolved(
        unresolved,
        unresolvedSeen,
        `field:${contextLabel}:${fieldKey}`,
        {
          actionLabel: "Needs field",
          detail: `No custom field with key “${fieldKey}” found`,
          kind: "field",
          label: contextLabel,
        }
      );

      return null;
    };

    let needsProvider = false;

    const remapProviderId = (providerId: ProviderConnectionId | null) => {
      if (providerId === null) {
        return null;
      }

      const sourceName = sourceProviderMap.byId.get(providerId);

      const mappedId =
        sourceName === undefined
          ? undefined
          : targetProviderMap.byName.get(sourceName);

      if (mappedId !== undefined && sourceName !== undefined) {
        pushUniqueMatched(matched, matchedSeen, `provider:${sourceName}`, {
          detail: "Matched by exact name",
          kind: "provider",
          label: `${sourceName} provider`,
          status: "remapped",
        });

        return mappedId;
      }

      needsProvider = true;

      return null;
    };

    const remappedTopProviderId = remapProviderId(source.providerConnectionId);

    const remapTrigger = (trigger: AutomationTrigger) => {
      if (trigger.kind === "list_joined") {
        return {
          ...trigger,
          listId: remapListId(trigger.listId, "Trigger list"),
        };
      }

      if (trigger.kind === "tag_added" || trigger.kind === "tag_removed") {
        return {
          ...trigger,
          tagId: remapTagId(trigger.tagId, "Trigger tag"),
        };
      }

      if (trigger.kind === "field_changed") {
        return {
          ...trigger,
          fieldKey: remapFieldKey(trigger.fieldKey, "Trigger custom field", {
            kind: "value",
            value: trigger.value,
          }),
        };
      }

      return trigger;
    };

    const rewriteText = (value: string) =>
      rewriteOrganizationImageUrls(
        value,
        sourceOrganizationId,
        targetOrganizationId,
        copiedImages.idMap,
        copiedImages.missingIds
      );

    let unresolvedSendDomainSteps = 0;
    let sendStepCount = 0;

    const remapStep = (step: AutomationStep) =>
      Effect.gen(function* remapSingleStep() {
        if (step.kind === "send") {
          sendStepCount += 1;
          const stepProviderId = remapProviderId(step.providerConnectionId);
          let nextFromEmail = step.fromEmail;

          if (nextFromEmail === null) {
            unresolvedSendDomainSteps += 1;
          } else {
            const domain = emailDomainOf(nextFromEmail);

            if (verifiedTargetDomains.has(domain)) {
              pushUniqueMatched(matched, matchedSeen, `domain:${domain}`, {
                detail: "Verified sending domain in destination",
                kind: "domain",
                label: `Sending domain ${domain}`,
                status: "remapped",
              });
            } else {
              nextFromEmail = null;
              unresolvedSendDomainSteps += 1;
            }
          }

          const nextDocument = yield* rewriteDocumentForTarget(
            step.document,
            sourceOrganizationId,
            targetOrganizationId,
            copiedImages.idMap,
            copiedImages.missingIds
          );

          const nextHtml = CampaignHtml.make(rewriteText(step.html));

          const nextMarkdown =
            step.markdown === undefined || step.markdown === null
              ? undefined
              : rewriteText(step.markdown);

          const nextText = step.text === null ? null : rewriteText(step.text);

          const baseSendStep = {
            ...step,
            document: nextDocument,
            fromEmail: nextFromEmail,
            html: nextHtml,
            providerConnectionId: stepProviderId,
            text: nextText,
          };

          return nextMarkdown === undefined
            ? baseSendStep
            : { ...baseSendStep, markdown: nextMarkdown };
        }

        if (step.kind === "add_to_list" || step.kind === "remove_from_list") {
          return {
            ...step,
            listId: remapListId(step.listId, "List step"),
          };
        }

        if (step.kind === "add_tag" || step.kind === "remove_tag") {
          return {
            ...step,
            tagId: remapTagId(step.tagId, "Tag step"),
          };
        }

        if (step.kind === "update_field") {
          return {
            ...step,
            fieldKey: remapFieldKey(step.fieldKey, "Update field step", {
              kind: "value",
              value: step.value,
            }),
          };
        }

        if (step.kind === "branch") {
          if (step.condition.kind === "has_tag") {
            return {
              ...step,
              condition: {
                ...step.condition,
                tagId: remapTagId(step.condition.tagId, "Branch tag"),
              },
            };
          }

          if (step.condition.kind === "field_value") {
            return {
              ...step,
              condition: {
                ...step.condition,
                fieldKey: remapFieldKey(
                  step.condition.fieldKey,
                  "Branch custom field",
                  {
                    kind: "branch",
                    operator: step.condition.operator,
                    value: step.condition.value,
                  }
                ),
              },
            };
          }
        }

        return step;
      });

    const created = yield* Effect.gen(function* remapAndCreateAutomation() {
      const nextTrigger = remapTrigger(source.draftDefinition.trigger);
      const nextSteps: AutomationStep[] = [];

      for (const step of source.draftDefinition.steps) {
        nextSteps.push(yield* remapStep(step));
      }

      if (unresolvedSendDomainSteps > 0) {
        pushUniqueUnresolved(unresolved, unresolvedSeen, "sending-domain", {
          actionLabel: "Needs domain",
          detail:
            unresolvedSendDomainSteps === 1
              ? "Choose a verified domain for 1 send step"
              : `Choose a verified domain for ${unresolvedSendDomainSteps} send steps`,
          kind: "domain",
          label: "Sending domain",
        });
      }

      if (
        needsProvider ||
        (sendStepCount > 0 && targetProviders.length === 0)
      ) {
        pushUniqueUnresolved(unresolved, unresolvedSeen, "provider", {
          actionLabel: "Needs provider",
          detail: "Assign an active sending provider",
          kind: "provider",
          label: "Provider connection",
        });
      }

      if (copiedImages.copiedCount > 0) {
        matched.push({
          detail: "Copied to destination storage",
          kind: "image",
          label:
            copiedImages.copiedCount === 1
              ? "Email image (1)"
              : `Email images (${copiedImages.copiedCount})`,
          status: "copied",
        });
      }

      if (copiedImages.missingIds.size > 0) {
        const missingCount = copiedImages.missingIds.size;

        unresolved.push({
          actionLabel: "Needs image",
          detail:
            missingCount === 1
              ? "1 source image was no longer available and was cleared"
              : `${missingCount} source images were no longer available and were cleared`,
          kind: "image",
          label: "Missing source images",
        });
      }

      if (matched.length === 0 && unresolved.length === 0) {
        matched.push({
          detail: `Automation flow with ${nextSteps.length} ${nextSteps.length === 1 ? "step" : "steps"}`,
          kind: "content",
          label: "Automation steps",
          status: "copied",
        });
      }

      const nextDraft: AutomationDraft = {
        definition: {
          entryStepId: source.draftDefinition.entryStepId,
          goal: source.draftDefinition.goal ?? null,
          steps: nextSteps,
          trigger: nextTrigger,
        },
        name: source.name,
        providerConnectionId: remappedTopProviderId,
      };

      return yield* automations
        .create(nextDraft)
        .pipe(withOrg(targetOrganizationId));
    }).pipe(
      Effect.onError(() =>
        cleanupTargetImages({
          imageIds: copiedImages.createdImageIds,
          keys: copiedImages.uploadedKeys,
          targetOrganizationId,
        })
      )
    );

    return new ClonedAutomationResult({
      automation: created,
      summary: { matched, unresolved },
      targetOrganizationId,
    });
  });
