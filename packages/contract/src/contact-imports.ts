import {
  ContactImport,
  ContactImportColumnIndex,
  ContactImportFilename,
  ContactImportIdSchema,
  ContactImportPage,
  ContactImportRowNumber,
  ContactImportSkippedRowPage,
  ContactImportSourcePlatformSchema,
  ContactImportStartInput,
  ContactImportVerificationEstimate,
  LiveImportListsInput,
  LiveImportListsResponse,
  LiveImportPullInput,
  MAX_CSV_IMPORT_BYTES,
} from "@repo/domain";
import { ByteSize, Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  ContactImportNotFoundError,
  ContactImportNotStartableError,
  InsufficientScopeError,
  InvalidContactImportMappingError,
  InvalidCsvFileError,
  ListNotFoundError,
  LiveImportFailedError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { cursorPageQuery, organizationParams } from "./params.ts";

const importParams = {
  ...organizationParams,
  importId: ContactImportIdSchema,
};

const RowNumberFromString = Schema.FiniteFromString.pipe(
  Schema.decodeTo(ContactImportRowNumber)
);

const ColumnIndexFromString = Schema.FiniteFromString.pipe(
  Schema.decodeTo(ContactImportColumnIndex)
);

const ContactImportQuery = cursorPageQuery(ContactImportIdSchema);

const ContactImportSkippedRowQuery = cursorPageQuery(RowNumberFromString);

/**
 * Contact imports for an Organization. Members upload a CSV or Mailchimp
 * audience export ZIP (capped at 10 MiB) from Mailchimp, Klaviyo, Beehiiv,
 * Brevo, Kit, Substack, Sendy, listmonk, or standard CSV, map columns to
 * `email`, custom fields, platform tags, or listmonk JSON attributes, and
 * start the background import job. Progress, consent/suppression counts, and
 * skipped rows with reasons can be polled until completion.
 */
export class ContactImportsApi extends HttpApiGroup.make("contactImports")
  .add(
    HttpApiEndpoint.get(
      "list",
      "/organizations/:organizationId/contact-imports",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: ContactImportQuery,
        success: ContactImportPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "upload",
      "/organizations/:organizationId/contact-imports",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          InvalidCsvFileError,
        ],
        params: organizationParams,
        payload: HttpApiSchema.StreamUint8Array({
          contentType: [
            "text/csv",
            "text/plain",
            "application/octet-stream",
            "application/zip",
            "application/x-zip-compressed",
          ],
          maxBytes: ByteSize.bytes(MAX_CSV_IMPORT_BYTES),
        }),
        query: Schema.Struct({
          filename: Schema.optionalKey(ContactImportFilename),
          sourcePlatform: Schema.optionalKey(ContactImportSourcePlatformSchema),
        }),
        success: ContactImport.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "liveLists",
      "/organizations/:organizationId/contact-imports/live/lists",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          LiveImportFailedError,
        ],
        params: organizationParams,
        payload: LiveImportListsInput,
        success: LiveImportListsResponse,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "livePull",
      "/organizations/:organizationId/contact-imports/live/pull",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          InvalidCsvFileError,
          LiveImportFailedError,
        ],
        params: organizationParams,
        payload: LiveImportPullInput,
        success: ContactImport.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/contact-imports/:importId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactImportNotFoundError,
        ],
        params: importParams,
        success: ContactImport,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "discard",
      "/organizations/:organizationId/contact-imports/:importId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactImportNotFoundError,
          ContactImportNotStartableError,
        ],
        params: importParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "verificationEstimate",
      "/organizations/:organizationId/contact-imports/:importId/verification-estimate",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactImportNotFoundError,
          InvalidContactImportMappingError,
        ],
        params: importParams,
        query: Schema.Struct({
          emailColumn: ColumnIndexFromString,
        }),
        success: ContactImportVerificationEstimate,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "start",
      "/organizations/:organizationId/contact-imports/:importId/start",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          ContactImportNotFoundError,
          ContactImportNotStartableError,
          ListNotFoundError,
          InvalidContactImportMappingError,
        ],
        params: importParams,
        payload: ContactImportStartInput,
        success: ContactImport,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "skippedRows",
      "/organizations/:organizationId/contact-imports/:importId/skipped-rows",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactImportNotFoundError,
        ],
        params: importParams,
        query: ContactImportSkippedRowQuery,
        success: ContactImportSkippedRowPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "exportSkippedRows",
      "/organizations/:organizationId/contact-imports/:importId/skipped-rows/export",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          ContactImportNotFoundError,
        ],
        params: importParams,
        success: HttpApiSchema.WithHeaders(
          HttpApiSchema.StreamUint8Array({
            contentType: "text/csv; charset=utf-8",
          }),
          {
            "cache-control": Schema.String,
            "content-disposition": Schema.String,
          }
        ),
      }
    )
  ) {}
