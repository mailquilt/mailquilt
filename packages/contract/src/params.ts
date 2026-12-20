import { BillingAccountIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/** The path parameter of every endpoint for one Organization's data (ADR 0007). */
export const organizationParams = { organizationId: OrganizationIdSchema };

/** The path parameter of instance-admin Billing Account endpoints (ADR 0028). */
export const billingAccountParams = {
  billingAccountId: BillingAccountIdSchema,
};

/** Rejects cursor queries that pass both `after` and `before` at once (ADR 0008). */
export const singleCursorFilter = Schema.makeFilter(
  (query: { readonly after?: unknown; readonly before?: unknown }) =>
    query.after === undefined || query.before === undefined,
  { message: "Ask for the page after one cursor or before it, not both." }
);

/** Cursor-paginated query schema accepting at most one of `after` or `before` (ADR 0008). */
export const cursorPageQuery = <S extends Schema.Top>(cursor: S) =>
  Schema.Struct({
    after: Schema.optionalKey(cursor),
    before: Schema.optionalKey(cursor),
  }).check(singleCursorFilter);
