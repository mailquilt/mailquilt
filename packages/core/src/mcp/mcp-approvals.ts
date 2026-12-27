import { createHash, timingSafeEqual } from "node:crypto";

import type {
  Automation,
  Campaign,
  McpApprovalRequest,
  McpApprovalRequestId,
  McpApprovalNotFound,
} from "@repo/domain";
import {
  AutomationIdSchema,
  CampaignIdSchema,
  McpApprovalAlreadyDecided,
  McpApprovalExpired,
  McpApprovalTargetModified,
} from "@repo/domain";
import { DateTime, Effect } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { publishAutomation } from "../automations/automations.ts";
import { scheduleCampaign, sendCampaign } from "../campaigns/campaigns.ts";
import { recordSecurityEvent } from "../organizations/security-events.ts";
import { McpApprovals } from "./mcp-ports.ts";
import type { ApprovalCommitGuard } from "./mcp-ports.ts";

const sha256Hex = (value: string) =>
  createHash("sha256").update(value, "utf-8").digest("hex");

const constantTimeEqualDigest = (a: string, b: string) => {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");

  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }

  return timingSafeEqual(bufA, bufB);
};

/**
 * Computes a deterministic SHA-256 integrity digest over every material field
 * of a draft Campaign so an agent cannot mutate content, sender, audience, or
 * delivery settings between requesting approval and human execution.
 */
export const computeCampaignApprovalDigest = (campaign: Campaign) =>
  sha256Hex(
    JSON.stringify({
      excludedListIds: [...campaign.excludedListIds].toSorted(),
      excludedSegmentIds: [...campaign.excludedSegmentIds].toSorted(),
      format: campaign.format,
      from: {
        email: campaign.from.email,
        name: campaign.from.name,
      },
      html: campaign.html,
      listIds: [...campaign.listIds].toSorted(),
      markdown: campaign.markdown,
      preheader: campaign.preheader,
      providerConnectionId: campaign.providerConnectionId,
      replyTo: campaign.replyTo,
      sampleFirst: campaign.sampleFirst,
      segmentIds: [...campaign.segmentIds].toSorted(),
      subject: campaign.subject,
      trackClicks: campaign.trackClicks,
      trackOpens: campaign.trackOpens,
      utmConfig: campaign.utmConfig,
      warmupRamp: campaign.warmupRamp,
    })
  );

/**
 * Computes a deterministic SHA-256 integrity digest over an Automation's name,
 * provider binding, and draft step graph so an agent cannot swap in different
 * triggers or emails between requesting activation approval and human click.
 */
export const computeAutomationApprovalDigest = (automation: Automation) =>
  sha256Hex(
    JSON.stringify({
      draftDefinition: automation.draftDefinition,
      name: automation.name,
      providerConnectionId: automation.providerConnectionId,
    })
  );

const formatLocalDateTimeInZone = (instant: DateTime.Utc, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(DateTime.toDateUtc(instant));

  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";

  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
};

/** Lists all MCP approval requests in the current Organization, newest first. */
export const listMcpApprovals = Effect.gen(function* listOrgMcpApprovals() {
  const approvals = yield* McpApprovals;
  const now = yield* DateTime.now;

  return yield* approvals.list(now);
});

/**
 * Approves a pending MCP approval request as a signed-in human admin/owner and
 * executes the underlying Campaign start/schedule or Automation activation.
 * Keeps the request in `pending` during DNS checks and commits the `approved`
 * transition atomically inside the target's Postgres transaction after
 * verifying the locked row's full SHA-256 snapshot digest.
 */
export const approveMcpApproval = (
  id: McpApprovalRequestId,
  note: string | null
) =>
  Effect.gen(function* executeApprovedMcpRequest() {
    const user = yield* CurrentUser;
    const approvals = yield* McpApprovals;
    const now = yield* DateTime.now;
    const approval = yield* approvals.get(id, now);

    if (approval.status === "expired") {
      return yield* new McpApprovalExpired();
    }

    if (approval.status !== "pending") {
      return yield* new McpApprovalAlreadyDecided({
        status: approval.status,
      });
    }

    let decided: McpApprovalRequest | null = null;

    const makeGuard = <Target>(
      computeDigest: (target: Target) => string,
      expectedDigest: string
    ) => {
      const guard: ApprovalCommitGuard<
        Target,
        | McpApprovalTargetModified
        | McpApprovalNotFound
        | McpApprovalAlreadyDecided
        | McpApprovalExpired
      > = {
        claim: approvals
          .claimForApproval({
            decidedByUserId: user.id,
            id,
            note,
            now,
          })
          .pipe(
            Effect.tap((row) =>
              Effect.sync(() => {
                decided = row;
              })
            ),
            Effect.asVoid
          ),
        onTargetChanged: Effect.fail(new McpApprovalTargetModified()),
        verifyDigest: (target) =>
          constantTimeEqualDigest(computeDigest(target), expectedDigest)
            ? Effect.void
            : Effect.fail(new McpApprovalTargetModified()),
      };

      return guard;
    };

    if (approval.payload.kind === "campaign_start") {
      const campaignId = CampaignIdSchema.make(approval.targetId);

      yield* sendCampaign(
        campaignId,
        makeGuard(
          computeCampaignApprovalDigest,
          approval.payload.snapshotDigest
        )
      );
    } else if (approval.payload.kind === "campaign_schedule") {
      const campaignId = CampaignIdSchema.make(approval.targetId);

      const localDateTime = formatLocalDateTimeInZone(
        approval.payload.sendAt,
        approval.payload.timeZone
      );

      yield* scheduleCampaign(
        campaignId,
        {
          localDateTime,
          timeZone: approval.payload.timeZone,
        },
        makeGuard(
          computeCampaignApprovalDigest,
          approval.payload.snapshotDigest
        )
      );
    } else {
      const automationId = AutomationIdSchema.make(approval.targetId);

      yield* publishAutomation(
        automationId,
        makeGuard(
          computeAutomationApprovalDigest,
          approval.payload.snapshotDigest
        )
      );
    }

    if (decided === null) {
      return yield* Effect.die(
        new Error("MCP approval claim did not execute before commit")
      );
    }

    const approved: McpApprovalRequest = decided;

    yield* recordSecurityEvent(
      "mcp_approval_approved",
      `Approved MCP ${approved.actionType} request ${approved.id} from "${approved.clientName}" for ${approved.targetId}.`
    );

    return approved;
  });

/**
 * Rejects a pending MCP approval request as a signed-in human admin/owner and
 * records an `mcp_approval_rejected` security event.
 */
export const rejectMcpApproval = (
  id: McpApprovalRequestId,
  note: string | null
) =>
  Effect.gen(function* rejectPendingMcpRequest() {
    const user = yield* CurrentUser;
    const approvals = yield* McpApprovals;
    const now = yield* DateTime.now;

    const rejected = yield* approvals.reject({
      decidedByUserId: user.id,
      id,
      note,
      now,
    });

    yield* recordSecurityEvent(
      "mcp_approval_rejected",
      `Rejected MCP ${rejected.actionType} request ${rejected.id} from "${rejected.clientName}" for ${rejected.targetId}.`
    );

    return rejected;
  });
