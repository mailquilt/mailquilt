import { MailquiltApi } from "@repo/contract";
import {
  consumeRateLimit,
  countActiveContactImports,
  discardContactImport,
  estimateContactImportVerification,
  exportContactImportSkippedRows,
  getContactImport,
  listContactImports,
  listContactImportSkippedRows,
  listLiveImportSources,
  pullLiveContactImport,
  startContactImport,
  uploadContactImport,
} from "@repo/core";
import { LIVE_IMPORT_LISTS_LIMIT, RateLimited } from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { Duration, Effect, Option, Semaphore, Stream } from "effect";
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api";

import {
  asWritableMemberOf,
  authorizeOrganization,
  authorizeOrganizationWrite,
  requireListScopes,
} from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

const CONTACT_IMPORT_UPLOAD_LIMIT = {
  max: 10,
  window: Duration.minutes(10),
} as const;

const MAX_CONCURRENT_CONTACT_IMPORT_UPLOADS_PER_ORG = 2;
const MAX_ACTIVE_CONTACT_IMPORTS_PER_ORG = 5;
const UPLOAD_BUSY_RETRY_AFTER_SECONDS = 5;
const ACTIVE_IMPORTS_RETRY_AFTER_SECONDS = 60;

const CONTACT_IMPORT_UPLOAD_SEMAPHORE = Semaphore.makeUnsafe(4);
const activeUploadsByOrg = new Map<OrganizationId, number>();

const acquireOrgUploadSlot = (organizationId: OrganizationId) =>
  Effect.suspend(() => {
    const inFlight = activeUploadsByOrg.get(organizationId) ?? 0;

    if (inFlight >= MAX_CONCURRENT_CONTACT_IMPORT_UPLOADS_PER_ORG) {
      return Effect.fail(
        new RateLimited({ retryAfterSeconds: UPLOAD_BUSY_RETRY_AFTER_SECONDS })
      );
    }

    activeUploadsByOrg.set(organizationId, inFlight + 1);

    return Effect.succeed(inFlight);
  });

const releaseOrgUploadSlot = (organizationId: OrganizationId) =>
  Effect.sync(() => {
    const next = (activeUploadsByOrg.get(organizationId) ?? 1) - 1;

    if (next <= 0) {
      activeUploadsByOrg.delete(organizationId);
    } else {
      activeUploadsByOrg.set(organizationId, next);
    }
  });

const runGuardedImportStaging = <A, E extends { readonly _tag: string }, R>(
  organizationId: OrganizationId,
  stage: Effect.Effect<A, E, R>
) =>
  consumeRateLimit(
    `contact-import-upload:org:${organizationId}`,
    CONTACT_IMPORT_UPLOAD_LIMIT
  ).pipe(
    Effect.andThen(
      Effect.acquireUseRelease(
        acquireOrgUploadSlot(organizationId),
        (priorInFlight) =>
          Effect.gen(function* runGuardedImportUpload() {
            const activeCount = yield* countActiveContactImports;

            if (
              activeCount + priorInFlight >=
              MAX_ACTIVE_CONTACT_IMPORTS_PER_ORG
            ) {
              return yield* new RateLimited({
                retryAfterSeconds: ACTIVE_IMPORTS_RETRY_AFTER_SECONDS,
              });
            }

            const result =
              yield* CONTACT_IMPORT_UPLOAD_SEMAPHORE.withPermitsIfAvailable(1)(
                stage
              );

            if (Option.isNone(result)) {
              return yield* new RateLimited({
                retryAfterSeconds: UPLOAD_BUSY_RETRY_AFTER_SECONDS,
              });
            }

            return result.value;
          }),
        () => releaseOrgUploadSlot(organizationId)
      )
    ),
    Effect.tapError((failure) =>
      failure instanceof RateLimited
        ? attachRateLimitHeaders({
            limit: CONTACT_IMPORT_UPLOAD_LIMIT.max,
            remaining: 0,
            resetSeconds: failure.retryAfterSeconds,
            retryAfterSeconds: failure.retryAfterSeconds,
          })
        : Effect.void
    )
  );

/** An Organization's Contact CSV imports, for its members or scoped API keys (ADR 0007). */
export const ContactImportsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contactImports",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listContactImports(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("upload", ({ params, payload, query }) =>
        runGuardedImportStaging(
          params.organizationId,
          uploadContactImport(
            query.filename ?? null,
            Stream.orDie(payload),
            query.sourcePlatform ?? "csv"
          )
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("liveLists", ({ params, payload }) =>
        listLiveImportSources(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: LIVE_IMPORT_LISTS_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("livePull", ({ params, payload }) =>
        runGuardedImportStaging(
          params.organizationId,
          pullLiveContactImport(payload)
        ).pipe(asWritableMemberOf(params.organizationId, "member"), signedIn)
      )
      .handle("get", ({ params }) =>
        getContactImport(params.importId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("discard", ({ params }) =>
        discardContactImport(params.importId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("verificationEstimate", ({ params, query }) =>
        estimateContactImportVerification(
          params.importId,
          query.emailColumn
        ).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("start", ({ params, payload }) =>
        startContactImport(
          params.importId,
          payload.listIds ?? [],
          payload.mapping,
          payload.optOutUnsubscribed ?? false,
          payload.skipAddressVerification ?? false
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            extraScopes: requireListScopes("write", payload),
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("skippedRows", ({ params, query }) =>
        listContactImportSkippedRows(params.importId, query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("exportSkippedRows", ({ params }) =>
        exportContactImportSkippedRows(params.importId).pipe(
          Effect.map(({ body, filename }) =>
            HttpApiSchema.withHeaders({
              body,
              headers: {
                "cache-control": "no-store",
                "content-disposition": `attachment; filename="${filename}"`,
              },
            })
          ),
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
);
