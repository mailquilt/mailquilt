import { loadBlocksDocument } from "@mailquilt/core";
import type {
  BrandKit,
  CampaignLocaleVariantInputValue,
  TemplateLocaleVariantInputValue,
  CampaignFromTemplateDraft,
  PublishTemplateRequest,
  RecipientLocale,
  RollbackTemplateVersionRequest,
  Template,
  TemplateDocumentValue,
  TemplateDraft,
  TemplateFormat,
  TemplateId,
  TemplateImportRequest,
  TemplateNotFound,
  TemplatePage,
  TemplateUpdateDraft,
  TemplateVariableValue,
  TemplateVersion,
  TemplateVersionId,
  TemplateVersionNotFound,
  TemplateVersionPage,
  CampaignDraft,
} from "@repo/domain";
import {
  CampaignHtml,
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
  countLockedRegions,
  DEFAULT_RECIPIENT_LOCALE,
  hasValidLocaleVariantKeys,
  importTemplateSource,
  InvalidTemplateContent,
  LockedRegionModificationNotAllowed,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_LOCALE_VARIANTS,
  MAX_TEMPLATE_CONTENT_BYTES,
  TemplateLocaleVariant,
  MAX_TEMPLATE_TEXT_BYTES,
  normalizeTemplateVariables,
  renderMarkdownEmailHtml,
  TemplateDocument,
  TemplateImportResult,
  TemplateName,
  templateContentBytes,
  TemplateRevisionConflict,
  validateLockedRegions,
} from "@repo/domain";
import { Context, Effect, Option, Schema } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { createCampaignWithOrigin } from "../campaigns/campaigns.ts";
import { DeploymentMode, PublicPagesUrl } from "../instance/instance-config.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { canBypassContentLocks } from "../organizations/current-membership.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { notifyTemplateDraftEdited } from "../proofing/proofing-port.ts";
import { plainTextOf } from "../shared/plain-text.ts";
import { renderVisualDocument } from "./synced-row.ts";

/** Which page of Templates to list (ADR 0008). */
export interface TemplateFilter {
  readonly after?: TemplateId | undefined;
  readonly before?: TemplateId | undefined;
  readonly search?: string | undefined;
}

/** Which page of published Template versions to list (ADR 0008). */
export interface TemplateVersionFilter {
  readonly after?: TemplateVersionId | undefined;
  readonly before?: TemplateVersionId | undefined;
}

/** Validated, normalized Template content ready to persist. */
export interface NormalizedTemplateInput {
  readonly defaultLocale: RecipientLocale;
  readonly name: string;
  readonly subject: string | null;
  readonly format: TemplateFormat;
  readonly document: TemplateDocumentValue | null;
  readonly mjml: string | null;
  readonly markdown: string | null;
  readonly html: string;
  readonly text: string;
  readonly localeVariants: readonly TemplateLocaleVariant[];
  readonly requiredVariables: readonly TemplateVariableValue[];
}

/**
 * Resolved Template content for a Transactional send: uses the currently
 * published immutable version when `publishedVersionId` is set, falling back
 * to the draft only for never-published Templates.
 */
export interface TemplateForTransactionalSend {
  readonly html: string;
  readonly id: TemplateId;
  readonly publishedVersionId: TemplateVersionId | null;
  readonly publishedVersionNumber: number | null;
  readonly requiredVariables: readonly TemplateVariableValue[];
  readonly subject: string | null;
}

/** Port: the Templates of the Organization the work acts in. */
export class Templates extends Context.Service<
  Templates,
  {
    /** Creates a Template in the current Organization. */
    readonly create: (
      input: NormalizedTemplateInput
    ) => Effect.Effect<Template, never, CurrentOrganization>;
    /**
     * Replaces a Template's draft content in the current Organization,
     * optionally enforcing `expectedRevision` (409 on mismatch).
     */
    readonly update: (
      id: TemplateId,
      input: NormalizedTemplateInput,
      expectedRevision?: number
    ) => Effect.Effect<
      Template,
      TemplateNotFound | TemplateRevisionConflict,
      CurrentOrganization
    >;
    /** Returns one Template in the current Organization. */
    readonly get: (
      id: TemplateId
    ) => Effect.Effect<Template, TemplateNotFound, CurrentOrganization>;
    /**
     * Resolves the published version's content (or draft for never-published
     * Templates) for synchronous Transactional Message rendering.
     */
    readonly getForTransactionalSend: (
      id: TemplateId
    ) => Effect.Effect<
      TemplateForTransactionalSend,
      TemplateNotFound,
      CurrentOrganization
    >;
    /** One page of the current Organization's Templates, newest first (ADR 0008). */
    readonly page: (
      filter: TemplateFilter
    ) => Effect.Effect<TemplatePage, never, CurrentOrganization>;
    /** Deletes a Template and its immutable versions in the current Organization. */
    readonly remove: (
      id: TemplateId
    ) => Effect.Effect<void, TemplateNotFound, CurrentOrganization>;
    /**
     * Snapshots the Template's current draft into a new immutable version
     * (`versionNumber = max + 1`), updates `publishedVersionId`, clears
     * `hasUnpublishedChanges`, and increments `revision`.
     */
    readonly publish: (
      id: TemplateId,
      options: {
        readonly expectedRevision?: number | undefined;
        readonly note: string | null;
      }
    ) => Effect.Effect<
      Template,
      TemplateNotFound | TemplateRevisionConflict,
      CurrentOrganization
    >;
    /** One page of a Template's immutable published versions, newest first (ADR 0008). */
    readonly listVersions: (
      templateId: TemplateId,
      filter: TemplateVersionFilter
    ) => Effect.Effect<
      TemplateVersionPage,
      TemplateNotFound,
      CurrentOrganization
    >;
    /** Returns one immutable published version of a Template. */
    readonly getVersion: (
      templateId: TemplateId,
      versionId: TemplateVersionId
    ) => Effect.Effect<
      TemplateVersion,
      TemplateNotFound | TemplateVersionNotFound,
      CurrentOrganization
    >;
    /**
     * Copies a historical immutable version back into the Template's draft
     * and optionally publishes a new immutable version from it without ever
     * mutating past versions.
     */
    readonly rollback: (
      templateId: TemplateId,
      versionId: TemplateVersionId,
      options: {
        readonly expectedRevision?: number | undefined;
        readonly note: string | null;
        readonly publish: boolean;
      }
    ) => Effect.Effect<
      Template,
      TemplateNotFound | TemplateVersionNotFound | TemplateRevisionConflict,
      CurrentOrganization
    >;
  }
>()("@repo/core/Templates") {}

const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);
const decodeTemplateName = Schema.decodeUnknownOption(TemplateName);

const decodeTemplateSubject = Schema.decodeUnknownOption(
  Schema.NullOr(CampaignSubject)
);

const decodeTemplatePreheader = Schema.decodeUnknownOption(
  Schema.NullOr(CampaignPreheader)
);

const loadOptionalPublicPagesOrigin = Effect.map(
  Effect.serviceOption(PublicPagesUrl),
  Option.match({
    onNone: () => null,
    onSome: (url) => url.origin,
  })
);

const loadOptionalBrandKit = Effect.gen(function* readOptionalBrandKit() {
  const organizations = yield* Effect.serviceOption(Organizations);

  if (
    Option.isNone(organizations) ||
    organizations.value.brandKitState === undefined
  ) {
    return { brandKit: null, name: null };
  }

  const state = yield* organizations.value.brandKitState;

  return Option.match(state, {
    onNone: () => ({ brandKit: null, name: null }),
    onSome: (value) => value,
  });
});

const resolveTemplateSourceFields = (
  draft: typeof TemplateDraft.Type | typeof TemplateUpdateDraft.Type
) =>
  Effect.gen(function* parseTemplateSource() {
    let document: TemplateDocumentValue | null = null;
    let mjml: string | null = null;
    let markdown: string | null = null;
    let html = draft.html ?? "";

    if (draft.format === "visual") {
      if (draft.document === undefined || draft.document === null) {
        return yield* new InvalidTemplateContent({
          detail: "Visual templates require a Mailquilt editor document.",
        });
      }

      const loaded = loadBlocksDocument(draft.document);

      if (!loaded.ok) {
        return yield* new InvalidTemplateContent({
          detail: `Invalid Mailquilt editor document: ${loaded.reason}`,
        });
      }

      const decoded = decodeTemplateDocument(loaded.document);

      if (Option.isNone(decoded)) {
        return yield* new InvalidTemplateContent({
          detail: "Invalid Mailquilt editor document.",
        });
      }

      document = decoded.value;
    } else if (draft.format === "mjml") {
      if (draft.mjml === undefined || draft.mjml === null) {
        return yield* new InvalidTemplateContent({
          detail: "MJML templates require MJML source.",
        });
      }

      ({ mjml } = draft);
    } else if (draft.format === "markdown") {
      if (draft.markdown === undefined || draft.markdown === null) {
        return yield* new InvalidTemplateContent({
          detail: "Markdown templates require Markdown source.",
        });
      }

      ({ markdown } = draft);
      const brand = yield* loadOptionalBrandKit;
      const publicPagesOrigin = yield* loadOptionalPublicPagesOrigin;

      html = renderMarkdownEmailHtml(draft.markdown, {
        brandKit: brand.brandKit,
        organizationName: brand.name,
        publicPagesOrigin,
      });
    }

    return { document, html, markdown, mjml };
  });

const validateTemplateVariantBody = (
  locale: RecipientLocale,
  html: string,
  rawText: string | null | undefined
) =>
  Effect.gen(function* checkVariantBody() {
    if (html === "") {
      return yield* new InvalidTemplateContent({
        detail: `Locale "${locale}" rendered email HTML cannot be empty.`,
      });
    }

    if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: `Locale "${locale}" rendered email HTML must stay under 256 KB.`,
      });
    }

    const text =
      rawText !== undefined && rawText !== null && rawText.trim() !== ""
        ? rawText
        : plainTextOf(html);

    if (campaignHtmlBytes(text) > MAX_TEMPLATE_TEXT_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: `Locale "${locale}" plain text must stay under 256 KB.`,
      });
    }

    return { html, text };
  });

const normalizeOneTemplateVariant = (
  draft: typeof TemplateDraft.Type | typeof TemplateUpdateDraft.Type,
  variant: TemplateLocaleVariantInputValue,
  brand: {
    readonly brandKit: BrandKit | null;
    readonly name: string | null;
  } | null,
  publicPagesOrigin?: string | null
) =>
  Effect.gen(function* normalizeOneVariant() {
    const subjectOption = decodeTemplateSubject(variant.subject ?? null);

    if (Option.isNone(subjectOption)) {
      return yield* new InvalidTemplateContent({
        detail: `Locale "${variant.locale}" subject must be 1 to 200 characters without NUL bytes.`,
      });
    }

    const preheaderOption = decodeTemplatePreheader(variant.preheader ?? null);

    if (Option.isNone(preheaderOption)) {
      return yield* new InvalidTemplateContent({
        detail: `Locale "${variant.locale}" preview text must be a single line of at most 200 characters.`,
      });
    }

    let html = variant.html ?? "";
    let markdown: string | null = null;
    let mjml: string | null = null;

    if (draft.format === "markdown") {
      if (variant.markdown === undefined || variant.markdown === null) {
        return yield* new InvalidTemplateContent({
          detail: `Locale "${variant.locale}" requires Markdown source.`,
        });
      }

      ({ markdown } = variant);
      html = renderMarkdownEmailHtml(variant.markdown, {
        brandKit: brand?.brandKit ?? null,
        organizationName: brand?.name ?? null,
        publicPagesOrigin,
      });
    } else if (draft.format === "mjml") {
      if (variant.mjml === undefined || variant.mjml === null) {
        return yield* new InvalidTemplateContent({
          detail: `Locale "${variant.locale}" requires MJML source.`,
        });
      }

      ({ mjml } = variant);
    }

    const checkedBody = yield* validateTemplateVariantBody(
      variant.locale,
      html,
      variant.text
    );

    return new TemplateLocaleVariant({
      html: CampaignHtml.make(checkedBody.html),
      locale: variant.locale,
      markdown,
      mjml,
      preheader: preheaderOption.value,
      subject: subjectOption.value,
      text: checkedBody.text,
    });
  });

const normalizeTemplateLocaleVariants = (
  draft: typeof TemplateDraft.Type | typeof TemplateUpdateDraft.Type,
  defaultLocale: RecipientLocale
) =>
  Effect.gen(function* normalizeVariants() {
    const rawVariants = draft.localeVariants;
    const normalized: TemplateLocaleVariant[] = [];

    if (rawVariants === undefined || rawVariants.length === 0) {
      return normalized;
    }

    if (!hasValidLocaleVariantKeys(defaultLocale, rawVariants)) {
      return yield* new InvalidTemplateContent({
        detail: `Include at most ${MAX_LOCALE_VARIANTS} unique non-default locale variants.`,
      });
    }

    const brand =
      draft.format === "markdown" ? yield* loadOptionalBrandKit : null;

    const publicPagesOrigin =
      draft.format === "markdown" ? yield* loadOptionalPublicPagesOrigin : null;

    for (const variant of rawVariants) {
      normalized.push(
        yield* normalizeOneTemplateVariant(
          draft,
          variant,
          brand,
          publicPagesOrigin
        )
      );
    }

    return normalized;
  });

const normalizeTemplateDraft = (
  draft: typeof TemplateDraft.Type | typeof TemplateUpdateDraft.Type
) =>
  Effect.gen(function* validateAndNormalizeTemplate() {
    const validatedName = decodeTemplateName(draft.name);

    if (Option.isNone(validatedName)) {
      return yield* new InvalidTemplateContent({
        detail: "Template name must be 1 to 100 characters without NUL bytes.",
      });
    }

    const validatedSubject = decodeTemplateSubject(draft.subject ?? null);

    if (Option.isNone(validatedSubject)) {
      return yield* new InvalidTemplateContent({
        detail:
          "Template subject must be 1 to 200 characters without NUL bytes.",
      });
    }

    const { document, html, markdown, mjml } =
      yield* resolveTemplateSourceFields(draft);

    if (html === "") {
      return yield* new InvalidTemplateContent({
        detail: "Rendered email HTML cannot be empty.",
      });
    }

    if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: "The HTML is too large to save. Keep it under 256 KB.",
      });
    }

    const providedText =
      draft.text === undefined || draft.text === null
        ? undefined
        : draft.text.trim();

    const text =
      providedText !== undefined && providedText !== ""
        ? providedText
        : plainTextOf(html);

    const defaultLocale = draft.defaultLocale ?? DEFAULT_RECIPIENT_LOCALE;

    const localeVariants = yield* normalizeTemplateLocaleVariants(
      draft,
      defaultLocale
    );

    const normalized = {
      defaultLocale,
      document,
      format: draft.format,
      html,
      localeVariants,
      markdown,
      mjml,
      name: validatedName.value,
      requiredVariables: normalizeTemplateVariables(draft.requiredVariables),
      subject: validatedSubject.value,
      text,
    } satisfies NormalizedTemplateInput;

    if (campaignHtmlBytes(normalized.text) > MAX_TEMPLATE_TEXT_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: "The plain text is too large to save. Keep it under 256 KB.",
      });
    }

    if (templateContentBytes(normalized) > MAX_TEMPLATE_CONTENT_BYTES) {
      return yield* new InvalidTemplateContent({
        detail:
          "The template content is too large to save. Keep the combined content under 900 KB.",
      });
    }

    return normalized;
  });

/** Lists one page of the current Organization's Templates, newest first. */
export const listTemplates = (filter: TemplateFilter) =>
  Effect.gen(function* listOrganizationTemplates() {
    const templates = yield* Templates;

    return yield* templates.page(filter);
  });

/** Creates a Template in the current Organization. */
export const createTemplate = (draft: typeof TemplateDraft.Type) =>
  Effect.gen(function* createOrganizationTemplate() {
    const input = yield* normalizeTemplateDraft(draft);
    const templates = yield* Templates;
    const organizationId = yield* currentOrganizationId;
    const deployment = yield* Effect.serviceOption(DeploymentMode);
    const user = yield* Effect.serviceOption(CurrentUser);
    const created = yield* templates.create(input);

    const userId =
      Option.isSome(deployment) &&
      deployment.value.hosted &&
      Option.isSome(user)
        ? user.value.id
        : undefined;

    yield* captureTelemetry({
      event: "template_created",
      organizationId,
      properties: {
        format: created.format,
        from_starter: draft.fromStarter ?? false,
      },
      userId,
    });

    return created;
  });

/** Returns one Template in the current Organization. */
export const getTemplate = (id: TemplateId) =>
  Effect.gen(function* getOrganizationTemplate() {
    const templates = yield* Templates;

    return yield* templates.get(id);
  });

/** Updates a Template draft in the current Organization. */
export const updateTemplate = (
  id: TemplateId,
  draft: typeof TemplateUpdateDraft.Type
) =>
  Effect.gen(function* updateOrganizationTemplate() {
    let input = yield* normalizeTemplateDraft(draft);
    const templates = yield* Templates;
    const canBypass = yield* canBypassContentLocks;
    let effectiveExpectedRevision = draft.expectedRevision;

    if (!canBypass) {
      const existing = yield* templates.get(id);

      if (
        draft.expectedRevision !== undefined &&
        existing.revision !== draft.expectedRevision
      ) {
        return yield* new TemplateRevisionConflict({
          currentRevision: existing.revision,
          expectedRevision: draft.expectedRevision,
        });
      }

      effectiveExpectedRevision = draft.expectedRevision ?? existing.revision;

      const lockCheck = validateLockedRegions(
        existing.document,
        input.document
      );

      if (!lockCheck.ok) {
        return yield* new LockedRegionModificationNotAllowed({
          detail: lockCheck.detail,
          lockedRows: [...lockCheck.lockedRows],
        });
      }

      if (
        countLockedRegions(existing.document) > 0 &&
        input.document !== null
      ) {
        const rendered = yield* renderVisualDocument(input.document, {
          includeText: true,
        });

        const renderedVariants: TemplateLocaleVariant[] = [];

        for (const variant of input.localeVariants) {
          const variantRendered = yield* renderVisualDocument(input.document, {
            includeText: true,
            locale: variant.locale,
          });

          renderedVariants.push({
            ...variant,
            html: variantRendered.html,
            text: variantRendered.text,
          });
        }

        input = {
          ...input,
          html: rendered.html,
          localeVariants: renderedVariants,
          text: rendered.text,
        };
      }
    }

    const organizationId = yield* currentOrganizationId;
    const deployment = yield* Effect.serviceOption(DeploymentMode);
    const user = yield* Effect.serviceOption(CurrentUser);

    const updated = yield* templates.update(
      id,
      input,
      effectiveExpectedRevision
    );

    yield* notifyTemplateDraftEdited(updated, "edited");

    const userId =
      Option.isSome(deployment) &&
      deployment.value.hosted &&
      Option.isSome(user)
        ? user.value.id
        : undefined;

    yield* captureTelemetry({
      event: "template_updated",
      organizationId,
      properties: { format: updated.format },
      userId,
    });

    return updated;
  });

/** Deletes a Template in the current Organization. */
export const deleteTemplate = (id: TemplateId) =>
  Effect.gen(function* deleteOrganizationTemplate() {
    const templates = yield* Templates;

    return yield* templates.remove(id);
  });

/** Publishes a Template's current draft into a new immutable version. */
export const publishTemplate = (
  id: TemplateId,
  request: typeof PublishTemplateRequest.Type
) =>
  Effect.gen(function* publishOrganizationTemplate() {
    const templates = yield* Templates;

    return yield* templates.publish(id, {
      expectedRevision: request.expectedRevision,
      note: request.note ?? null,
    });
  });

/** Lists one page of a Template's immutable published versions, newest first. */
export const listTemplateVersions = (
  templateId: TemplateId,
  filter: TemplateVersionFilter
) =>
  Effect.gen(function* listOrganizationTemplateVersions() {
    const templates = yield* Templates;

    return yield* templates.listVersions(templateId, filter);
  });

/** Returns one immutable published version of a Template. */
export const getTemplateVersion = (
  templateId: TemplateId,
  versionId: TemplateVersionId
) =>
  Effect.gen(function* getOrganizationTemplateVersion() {
    const templates = yield* Templates;

    return yield* templates.getVersion(templateId, versionId);
  });

/**
 * Rolls a Template back to a historical published version by copying it into
 * the draft and optionally publishing a new immutable version from it.
 */
export const rollbackTemplateVersion = (
  templateId: TemplateId,
  versionId: TemplateVersionId,
  request: typeof RollbackTemplateVersionRequest.Type
) =>
  Effect.gen(function* rollbackOrganizationTemplateVersion() {
    const templates = yield* Templates;
    const canBypass = yield* canBypassContentLocks;
    let effectiveExpectedRevision = request.expectedRevision;

    if (!canBypass) {
      const existing = yield* templates.get(templateId);

      if (
        request.expectedRevision !== undefined &&
        existing.revision !== request.expectedRevision
      ) {
        return yield* new TemplateRevisionConflict({
          currentRevision: existing.revision,
          expectedRevision: request.expectedRevision,
        });
      }

      effectiveExpectedRevision = request.expectedRevision ?? existing.revision;

      const targetVersion = yield* templates.getVersion(templateId, versionId);

      const lockCheck = validateLockedRegions(
        existing.document,
        targetVersion.document
      );

      if (!lockCheck.ok) {
        return yield* new LockedRegionModificationNotAllowed({
          detail: lockCheck.detail,
          lockedRows: [...lockCheck.lockedRows],
        });
      }
    }

    const rolledBack = yield* templates.rollback(templateId, versionId, {
      expectedRevision: effectiveExpectedRevision,
      note: request.note ?? null,
      publish: request.publish ?? false,
    });

    yield* notifyTemplateDraftEdited(rolledBack, "rolled_back");

    return rolledBack;
  });

/**
 * Sanitizes and converts legacy Mailchimp, Klaviyo, or generic HTML/MJML
 * template source into Mailquilt's safe Liquid format. When `dryRun` is true,
 * returns the conversion report without creating a Template; otherwise creates
 * a draft Template via `createTemplate` and returns both `{ template, report }`.
 */
export const importTemplate = (request: typeof TemplateImportRequest.Type) =>
  Effect.gen(function* importOrganizationTemplate() {
    const outcome = importTemplateSource({
      compiledHtml: request.compiledHtml,
      format: request.format,
      name: request.name,
      platform: request.platform,
      source: request.source,
      subject: request.subject,
    });

    if (!outcome.ok) {
      return yield* new InvalidTemplateContent({ detail: outcome.detail });
    }

    const { report } = outcome;

    const draft = {
      format: report.format,
      html: report.html,
      mjml: report.mjml,
      name: report.name,
      subject: report.subject,
    };

    if (request.dryRun === true) {
      yield* normalizeTemplateDraft(draft);

      return new TemplateImportResult({
        report,
        template: null,
      });
    }

    const created = yield* createTemplate(draft);

    return new TemplateImportResult({
      report,
      template: created,
    });
  });

/**
 * Creates a draft Campaign by copying a Template's rendered HTML (and default
 * subject when omitted). Editing or deleting the Template afterwards never
 * changes the Campaign.
 */
export const createCampaignFromTemplate = (
  templateId: TemplateId,
  draft: typeof CampaignFromTemplateDraft.Type
) =>
  Effect.gen(function* copyTemplateIntoCampaign() {
    const templates = yield* Templates;
    const template = yield* templates.get(templateId);
    const subject = draft.subject ?? template.subject;

    if (subject === null) {
      return yield* new InvalidTemplateContent({
        detail:
          "Enter a subject for the campaign, or set a default subject on the template.",
      });
    }

    const campaignLocaleVariants =
      template.localeVariants.length === 0
        ? undefined
        : template.localeVariants.map((variant) => {
            const mapped: CampaignLocaleVariantInputValue = {
              html: variant.html,
              locale: variant.locale,
              preheader: variant.preheader,
              subject: variant.subject ?? subject,
            };

            if (template.format === "markdown") {
              return { ...mapped, markdown: variant.markdown };
            }

            return mapped;
          });

    let nextCampaignDraft: typeof CampaignDraft.Type;

    if (template.format === "visual" && template.document !== null) {
      nextCampaignDraft = {
        ...draft,
        defaultLocale: template.defaultLocale,
        document: template.document,
        format: "visual",
        html: template.html,
        markdown: null,
        subject,
      };
    } else if (template.format === "markdown" && template.markdown !== null) {
      nextCampaignDraft = {
        ...draft,
        defaultLocale: template.defaultLocale,
        document: null,
        format: "markdown",
        html: template.html,
        markdown: template.markdown,
        subject,
      };
    } else {
      nextCampaignDraft = {
        ...draft,
        defaultLocale: template.defaultLocale,
        document: null,
        format: "html",
        html: template.html,
        markdown: null,
        subject,
      };
    }

    if (campaignLocaleVariants !== undefined) {
      nextCampaignDraft = {
        ...nextCampaignDraft,
        localeVariants: campaignLocaleVariants,
      };
    }

    return yield* createCampaignWithOrigin(nextCampaignDraft, {
      fromTemplate: true,
      templateFormat: template.format,
    });
  });
