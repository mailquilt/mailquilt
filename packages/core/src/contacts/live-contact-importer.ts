import type {
  InvalidCsvFile,
  LiveImportFailed,
  LiveImportListsRequest,
  LiveImportPullRequest,
  LiveImportSource,
} from "@repo/domain";
import { LIVE_IMPORT_LISTS_LIMIT, LiveImportListsResponse } from "@repo/domain";
import { Context, Duration, Effect, Stream } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { ContactImports } from "./contact-imports.ts";

/** Normalized UTF-8 CSV payload pulled from a live remote platform API. */
export interface LiveContactPullPayload {
  readonly csvBytes: Uint8Array;
  readonly filename: string;
}

/**
 * Port: ephemeral live-API list discovery and contact pulls for Mailchimp,
 * Kit, and listmonk (ADR 0010, ADR 0023). Credentials are passed per call as
 * `Redacted` values and are never persisted or logged.
 */
export class LiveContactImporter extends Context.Service<
  LiveContactImporter,
  {
    readonly listSources: (
      input: LiveImportListsRequest
    ) => Effect.Effect<readonly LiveImportSource[], LiveImportFailed>;
    readonly pullContacts: (
      input: LiveImportPullRequest
    ) => Effect.Effect<
      LiveContactPullPayload,
      LiveImportFailed | InvalidCsvFile
    >;
  }
>()("@repo/core/LiveContactImporter") {}

const LIVE_IMPORT_LISTS_RULE = {
  max: LIVE_IMPORT_LISTS_LIMIT.max,
  window: Duration.minutes(LIVE_IMPORT_LISTS_LIMIT.minutes),
};

/**
 * Discovers selectable remote audiences, lists, forms, or tags using ephemeral
 * credentials without persisting anything to Postgres.
 */
export const listLiveImportSources = (input: LiveImportListsRequest) =>
  Effect.gen(function* discoverLiveImportSources() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `contact-import-live-lists:user:${user.id}`,
      LIVE_IMPORT_LISTS_RULE
    );

    const importer = yield* LiveContactImporter;
    const lists = yield* importer.listSources(input);

    return new LiveImportListsResponse({ lists });
  });

/**
 * Pulls contacts and consent/suppression dispositions from a live remote API
 * into Mailquilt's existing staged `contact_imports` pipeline as a normalized
 * UTF-8 CSV stream, returning a `pending_mapping` `ContactImport`.
 */
export const pullLiveContactImport = (input: LiveImportPullRequest) =>
  Effect.gen(function* stageLiveImport() {
    const importer = yield* LiveContactImporter;
    const contactImports = yield* ContactImports;

    const pulled = yield* importer.pullContacts(input);

    return yield* contactImports.createFromStream(
      pulled.filename,
      Stream.make(pulled.csvBytes),
      input.platform
    );
  });
