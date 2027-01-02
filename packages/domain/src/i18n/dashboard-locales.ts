import { Schema } from "effect";

/**
 * Shipped dashboard UI BCP-47 locale codes (`#870`).
 *
 * @public
 */
export const DASHBOARD_UI_LOCALES = [
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
] as const;

/**
 * Validated dashboard UI locale code.
 *
 * @public
 */
export const DashboardUiLocaleSchema = Schema.Literals(DASHBOARD_UI_LOCALES);

/** @public */
export type DashboardUiLocale = typeof DashboardUiLocaleSchema.Type;
