import { currentOrganizationId, McpApprovals } from "@repo/core";
import {
  McpApprovalAlreadyDecided,
  McpApprovalExpired,
  McpApprovalNotFound,
  McpApprovalPayloadSchema,
  McpApprovalRequest,
  McpApprovalStatusSchema,
  newMcpApprovalRequestId,
} from "@repo/domain";
import { and, desc, eq, gt } from "drizzle-orm";
import { DateTime, Effect, Layer, pipe, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { makeJsonbCodec } from "../helpers/jsonb-codec.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import { mcpApprovalRequests } from "../schema.ts";

const payloadCodec = makeJsonbCodec(McpApprovalPayloadSchema);
const decodeApproval = Schema.decodeUnknownEffect(McpApprovalRequest);
const decodeStatus = Schema.decodeUnknownEffect(McpApprovalStatusSchema);

interface ApprovalRow {
  readonly actionType: string;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
  readonly decidedByUserId: string | null;
  readonly decisionNote: string | null;
  readonly expiresAt: Date;
  readonly id: string;
  readonly payloadJson: unknown;
  readonly requestedByClientId: string;
  readonly requestedByClientName: string;
  readonly requestedByUserId: string | null;
  readonly status: string;
  readonly targetId: string;
}

const approvalColumns = {
  actionType: mcpApprovalRequests.actionType,
  createdAt: mcpApprovalRequests.createdAt,
  decidedAt: mcpApprovalRequests.decidedAt,
  decidedByUserId: mcpApprovalRequests.decidedByUserId,
  decisionNote: mcpApprovalRequests.decisionNote,
  expiresAt: mcpApprovalRequests.expiresAt,
  id: mcpApprovalRequests.id,
  payloadJson: mcpApprovalRequests.payloadJson,
  requestedByClientId: mcpApprovalRequests.requestedByClientId,
  requestedByClientName: mcpApprovalRequests.requestedByClientName,
  requestedByUserId: mcpApprovalRequests.requestedByUserId,
  status: mcpApprovalRequests.status,
  targetId: mcpApprovalRequests.targetId,
};

const toApprovalRequest = (row: ApprovalRow, now: DateTime.Utc) =>
  Effect.gen(function* decodeApprovalRow() {
    const payload = yield* payloadCodec
      .decode(row.payloadJson)
      .pipe(Effect.orDie);

    const storedStatus = yield* decodeStatus(row.status).pipe(Effect.orDie);
    const expiresAt = DateTime.fromDateUnsafe(row.expiresAt);

    const effectiveStatus =
      storedStatus === "pending" && !DateTime.isGreaterThan(expiresAt, now)
        ? "expired"
        : storedStatus;

    return yield* decodeApproval({
      actionType: row.actionType,
      clientId: row.requestedByClientId,
      clientName: row.requestedByClientName,
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      decidedAt:
        row.decidedAt === null ? null : DateTime.fromDateUnsafe(row.decidedAt),
      decidedByUserId: row.decidedByUserId,
      decisionNote: row.decisionNote,
      expiresAt,
      id: row.id,
      payload,
      requestedByUserId: row.requestedByUserId,
      status: effectiveStatus,
      targetId: row.targetId,
    }).pipe(Effect.orDie);
  });

/** Postgres implementation of `McpApprovals` (ADR 0044). */
export const McpApprovalsLive = Layer.effect(
  McpApprovals,
  Effect.gen(function* mcpApprovalsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;
    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const inspectFailedTransition = (
      organizationId: string,
      id: string,
      now: DateTime.Utc
    ) =>
      Effect.gen(function* diagnoseApprovalState() {
        const [existing] = yield* db
          .select({
            expiresAt: mcpApprovalRequests.expiresAt,
            status: mcpApprovalRequests.status,
          })
          .from(mcpApprovalRequests)
          .where(
            and(
              eq(mcpApprovalRequests.organizationId, organizationId),
              eq(mcpApprovalRequests.id, id)
            )
          )
          .limit(1)
          .pipe(Effect.orDie);

        if (existing === undefined) {
          return yield* new McpApprovalNotFound();
        }

        if (existing.status === "pending") {
          return yield* new McpApprovalExpired();
        }

        if (
          existing.status === "approved" ||
          existing.status === "rejected" ||
          existing.status === "expired"
        ) {
          return yield* new McpApprovalAlreadyDecided({
            status: existing.status,
          });
        }

        return yield* DateTime.isGreaterThan(
          DateTime.fromDateUnsafe(existing.expiresAt),
          now
        )
          ? new McpApprovalNotFound()
          : new McpApprovalExpired();
      });

    return {
      claimForApproval: ({ decidedByUserId, id, note, now }) =>
        db
          .transaction(() =>
            Effect.gen(function* claimApproval() {
              const organizationId = yield* currentOrganizationId;
              const nowDate = DateTime.toDateUtc(now);

              yield* requireActingRole(
                db,
                organizationId,
                decidedByUserId,
                "admin",
                "share"
              ).pipe(
                Effect.catchTags({
                  InsufficientRole: Effect.die,
                  OrganizationNotFound: () =>
                    Effect.fail(new McpApprovalNotFound()),
                })
              );

              const [claimed] = yield* db
                .update(mcpApprovalRequests)
                .set({
                  decidedAt: nowDate,
                  decidedByUserId,
                  decisionNote: note,
                  status: "approved",
                })
                .where(
                  and(
                    eq(mcpApprovalRequests.organizationId, organizationId),
                    eq(mcpApprovalRequests.id, id),
                    eq(mcpApprovalRequests.status, "pending"),
                    gt(mcpApprovalRequests.expiresAt, nowDate)
                  )
                )
                .returning(approvalColumns)
                .pipe(Effect.orDie);

              if (claimed === undefined) {
                return yield* inspectFailedTransition(organizationId, id, now);
              }

              return yield* toApprovalRequest(claimed, now);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      create: (input) =>
        Effect.gen(function* createApproval() {
          const organizationId = yield* currentOrganizationId;
          const id = yield* withRandom(newMcpApprovalRequestId);
          const now = yield* DateTime.now;

          const encodedPayload = yield* payloadCodec
            .encode(input.payload)
            .pipe(Effect.orDie);

          const [created] = yield* db
            .insert(mcpApprovalRequests)
            .values({
              actionType: input.actionType,
              createdAt: DateTime.toDateUtc(now),
              expiresAt: DateTime.toDateUtc(input.expiresAt),
              id,
              organizationId,
              payloadJson: encodedPayload,
              requestedByClientId: input.clientId,
              requestedByClientName: input.clientName,
              requestedByUserId: input.requestedByUserId,
              status: "pending",
              targetId: input.targetId,
            })
            .returning(approvalColumns)
            .pipe(Effect.orDie);

          if (created === undefined) {
            return yield* Effect.die(
              new Error("Created MCP approval request was not returned")
            );
          }

          return yield* toApprovalRequest(created, now);
        }),

      get: (id, now) =>
        Effect.gen(function* getApproval() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select(approvalColumns)
            .from(mcpApprovalRequests)
            .where(
              and(
                eq(mcpApprovalRequests.organizationId, organizationId),
                eq(mcpApprovalRequests.id, id)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new McpApprovalNotFound();
          }

          return yield* toApprovalRequest(row, now);
        }),

      list: (now) =>
        Effect.gen(function* listApprovals() {
          const organizationId = yield* currentOrganizationId;

          const rows = yield* db
            .select(approvalColumns)
            .from(mcpApprovalRequests)
            .where(eq(mcpApprovalRequests.organizationId, organizationId))
            .orderBy(
              desc(mcpApprovalRequests.createdAt),
              desc(mcpApprovalRequests.id)
            )
            .limit(100)
            .pipe(Effect.orDie);

          return yield* pipe(
            rows,
            Effect.forEach((row) => toApprovalRequest(row, now))
          );
        }),

      reject: ({ decidedByUserId, id, note, now }) =>
        db
          .transaction(() =>
            Effect.gen(function* rejectApproval() {
              const organizationId = yield* currentOrganizationId;
              const nowDate = DateTime.toDateUtc(now);

              yield* requireActingRole(
                db,
                organizationId,
                decidedByUserId,
                "admin",
                "share"
              ).pipe(
                Effect.catchTags({
                  InsufficientRole: Effect.die,
                  OrganizationNotFound: () =>
                    Effect.fail(new McpApprovalNotFound()),
                })
              );

              const [rejected] = yield* db
                .update(mcpApprovalRequests)
                .set({
                  decidedAt: nowDate,
                  decidedByUserId,
                  decisionNote: note,
                  status: "rejected",
                })
                .where(
                  and(
                    eq(mcpApprovalRequests.organizationId, organizationId),
                    eq(mcpApprovalRequests.id, id),
                    eq(mcpApprovalRequests.status, "pending"),
                    gt(mcpApprovalRequests.expiresAt, nowDate)
                  )
                )
                .returning(approvalColumns)
                .pipe(Effect.orDie);

              if (rejected === undefined) {
                return yield* inspectFailedTransition(organizationId, id, now);
              }

              return yield* toApprovalRequest(rejected, now);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
