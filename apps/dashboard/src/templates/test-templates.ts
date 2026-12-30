import type { TemplateFormat } from "@repo/domain";
import { http, HttpResponse } from "msw";

/** Shared MSW handler returning unconfigured AI writing status for visual editor tests. */
export const unconfiguredAiWritingHandler = () =>
  http.get("*/api/organizations/:organizationId/integrations/ai-writing", () =>
    HttpResponse.json({
      baseUrl: null,
      configured: false,
      enabled: false,
      keyHint: null,
      lastVerifiedAt: null,
      model: null,
      provider: null,
    })
  );

/** Shared base fields for TemplateSummary / Template MSW fixtures in tests. */
export const TEMPLATE_VERSION_DEFAULTS = {
  defaultLocale: "en",
  hasUnpublishedChanges: false,
  locales: ["en"],
  localeVariants: [],
  publishedVersionId: null,
  publishedVersionNumber: null,
  revision: 1,
} as const;

/** Shared TemplateSummary MSW fixture builder. */
export const makeTemplateSummaryFixture = (overrides: {
  readonly createdAt?: string;
  readonly format?: TemplateFormat;
  readonly id: string;
  readonly name: string;
  readonly subject: string | null;
  readonly updatedAt?: string;
}) => ({
  ...TEMPLATE_VERSION_DEFAULTS,
  createdAt: overrides.createdAt ?? "2026-12-01T09:00:00.000Z",
  format: overrides.format ?? ("html" as const),
  id: overrides.id,
  name: overrides.name,
  subject: overrides.subject,
  updatedAt: overrides.updatedAt ?? "2026-12-02T09:00:00.000Z",
});
