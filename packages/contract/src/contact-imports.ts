import {
  ContactImport,
  ContactImportFilename,
  ContactImportIdSchema,
  ContactImportPage,
  ContactImportRowNumber,
  ContactImportSkippedRowPage,
  ContactImportStartInput,
  MAX_CSV_IMPORT_BYTES,
} from "@repo/domain";
import { ByteSize, Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  ContactImportNotFoundError,
  ContactImportNotStartableError,
  InsufficientScopeError,
  InvalidContactImportMappingError,
  InvalidCsvFileError,
  ListNotFoundError,
  OrganizationNotFoundError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const importParams = {
  ...organizationParams,
  importId: ContactImportIdSchema,
};

const RowNumberFromString = Schema.FiniteFromString.pipe(
  Schema.decodeTo(ContactImportRowNumber)
);

/** Which page of Contact CSV imports to list (ADR 0008). */
export const ContactImportQuery = Schema.Struct({
  after: Schema.optionalKey(ContactImportIdSchema),
  before: Schema.optionalKey(ContactImportIdSchema),
}).check(
  Schema.makeFilter(
    (query) => query.after === undefined || query.before === undefined,
    { message: "Ask for the page after one cursor or before it, not both." }
  )
);

/** Which page of skipped rows to list, ordered by CSV data row number ascending. */
export const ContactImportSkippedRowQuery = Schema.Struct({
  after: Schema.optionalKey(RowNumberFromString),
  before: Schema.optionalKey(RowNumberFromString),
}).check(
  Schema.makeFilter(
    (query) => query.after === undefined || query.before === undefined,
    { message: "Ask for the page after one cursor or before it, not both." }
  )
);

/**
 * Contact CSV imports for an Organization. Members upload a CSV stream (capped
 * at 10 MiB), map its columns to `email` and Organization-defined Contact
 * custom fields, and start the background import job. Progress, counts, and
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
          InsufficientScopeError,
          RateLimitedError,
          InvalidCsvFileError,
        ],
        params: organizationParams,
        payload: HttpApiSchema.StreamUint8Array({
          contentType: ["text/csv", "text/plain", "application/octet-stream"],
          maxBytes: ByteSize.bytes(MAX_CSV_IMPORT_BYTES),
        }),
        query: Schema.Struct({
          filename: Schema.optionalKey(ContactImportFilename),
        }),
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
    HttpApiEndpoint.post(
      "start",
      "/organizations/:organizationId/contact-imports/:importId/start",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientScopeError,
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
          InsufficientScopeError,
          RateLimitedError,
          ContactImportNotFoundError,
        ],
        params: importParams,
        query: ContactImportSkippedRowQuery,
        success: ContactImportSkippedRowPage,
      }
    )
  ) {}
