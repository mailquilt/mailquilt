import type { TemplateFormat } from "@repo/domain";

/** Shared base fields for TemplateSummary / Template MSW fixtures in tests. */
export const TEMPLATE_VERSION_DEFAULTS = {
  hasUnpublishedChanges: false,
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
