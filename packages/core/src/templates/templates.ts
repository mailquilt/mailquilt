import { loadBlocksDocument } from "@mailquilt/core";
import type {
  CampaignFromTemplateDraft,
  Template,
  TemplateDocumentValue,
  TemplateDraft,
  TemplateFormat,
  TemplateId,
  TemplateNotFound,
  TemplatePage,
} from "@repo/domain";
import {
  campaignHtmlBytes,
  InvalidTemplateContent,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  TemplateDocument,
  templateContentBytes,
} from "@repo/domain";
import { Context, Effect, Option, Schema } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { createCampaignWithOrigin } from "../campaigns/campaigns.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { plainTextOf } from "../shared/plain-text.ts";

/** Which page of Templates to list (ADR 0008). */
export interface TemplateFilter {
  readonly after?: TemplateId | undefined;
  readonly before?: TemplateId | undefined;
}

/** Validated, normalized Template content ready to persist. */
export interface NormalizedTemplateInput {
  readonly name: string;
  readonly subject: string | null;
  readonly format: TemplateFormat;
  readonly document: TemplateDocumentValue | null;
  readonly mjml: string | null;
  readonly html: string;
  readonly text: string;
}

/** Port: the Templates of the Organization the work acts in. */
export class Templates extends Context.Service<
  Templates,
  {
    /** Creates a Template in the current Organization. */
    readonly create: (
      input: NormalizedTemplateInput
    ) => Effect.Effect<Template, never, CurrentOrganization>;
    /** Replaces a Template's content in the current Organization. */
    readonly update: (
      id: TemplateId,
      input: NormalizedTemplateInput
    ) => Effect.Effect<Template, TemplateNotFound, CurrentOrganization>;
    /** Returns one Template in the current Organization. */
    readonly get: (
      id: TemplateId
    ) => Effect.Effect<Template, TemplateNotFound, CurrentOrganization>;
    /** One page of the current Organization's Templates, newest first (ADR 0008). */
    readonly page: (
      filter: TemplateFilter
    ) => Effect.Effect<TemplatePage, never, CurrentOrganization>;
    /** Deletes a Template in the current Organization. */
    readonly remove: (
      id: TemplateId
    ) => Effect.Effect<void, TemplateNotFound, CurrentOrganization>;
  }
>()("@repo/core/Templates") {}

const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

const normalizeTemplateDraft = (draft: typeof TemplateDraft.Type) =>
  Effect.gen(function* validateAndNormalizeTemplate() {
    let document: TemplateDocumentValue | null = null;
    let mjml: string | null = null;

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
      const { mjml: source } = draft;

      if (source === undefined || source === null) {
        return yield* new InvalidTemplateContent({
          detail: "MJML templates require MJML source.",
        });
      }

      mjml = source;
    }

    const providedText =
      draft.text === undefined || draft.text === null
        ? undefined
        : draft.text.trim();

    const text =
      providedText !== undefined && providedText !== ""
        ? providedText
        : plainTextOf(draft.html);

    const normalized = {
      document,
      format: draft.format,
      html: draft.html,
      mjml,
      name: draft.name,
      subject: draft.subject ?? null,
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

/** Updates a Template in the current Organization. */
export const updateTemplate = (
  id: TemplateId,
  draft: typeof TemplateDraft.Type
) =>
  Effect.gen(function* updateOrganizationTemplate() {
    const input = yield* normalizeTemplateDraft(draft);
    const templates = yield* Templates;
    const organizationId = yield* currentOrganizationId;
    const deployment = yield* Effect.serviceOption(DeploymentMode);
    const user = yield* Effect.serviceOption(CurrentUser);
    const updated = yield* templates.update(id, input);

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

    return yield* createCampaignWithOrigin(
      {
        ...draft,
        html: template.html,
        subject,
      },
      { fromTemplate: true, templateFormat: template.format }
    );
  });
