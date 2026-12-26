import { createHash, timingSafeEqual } from "node:crypto";

import type { Automation, Campaign, McpApprovalRequestId } from "@repo/domain";
import {
  AutomationIdSchema,
  CampaignIdSchema,
  McpApprovalTargetModified,
} from "@repo/domain";
import { DateTime, Effect } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import {
  getAutomation,
  publishAutomation,
} from "../automations/automations.ts";
import {
  getCampaign,
  scheduleCampaign,
  sendCampaign,
} from "../campaigns/campaigns.ts";
import { recordSecurityEvent } from "../organizations/security-events.ts";
import { McpApprovals } from "./mcp-ports.ts";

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
 * Atomically claims the row first to prevent concurrent double-execution,
 * verifies the live target digest matches the approved snapshot (preventing
 * bait-and-switch edits), and releases the claim back to `pending` if any
 * check or domain execution fails.
 */
export const approveMcpApproval = (
  id: McpApprovalRequestId,
  note: string | null
) =>
  Effect.gen(function* executeApprovedMcpRequest() {
    const user = yield* CurrentUser;
    const approvals = yield* McpApprovals;
    const now = yield* DateTime.now;

    const claimed = yield* approvals.claimForApproval({
      decidedByUserId: user.id,
      id,
      note,
      now,
    });

    const releaseOnFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.tapError(() => approvals.releaseClaim(id)));

    if (claimed.payload.kind === "campaign_start") {
      const campaignId = CampaignIdSchema.make(claimed.targetId);
      const liveCampaign = yield* releaseOnFailure(getCampaign(campaignId));
      const liveDigest = computeCampaignApprovalDigest(liveCampaign);

      if (
        !constantTimeEqualDigest(liveDigest, claimed.payload.snapshotDigest)
      ) {
        yield* approvals.releaseClaim(id);

        return yield* new McpApprovalTargetModified();
      }

      yield* releaseOnFailure(sendCampaign(campaignId));
    } else if (claimed.payload.kind === "campaign_schedule") {
      const campaignId = CampaignIdSchema.make(claimed.targetId);
      const liveCampaign = yield* releaseOnFailure(getCampaign(campaignId));
      const liveDigest = computeCampaignApprovalDigest(liveCampaign);

      if (
        !constantTimeEqualDigest(liveDigest, claimed.payload.snapshotDigest)
      ) {
        yield* approvals.releaseClaim(id);

        return yield* new McpApprovalTargetModified();
      }

      const localDateTime = formatLocalDateTimeInZone(
        claimed.payload.sendAt,
        claimed.payload.timeZone
      );

      yield* releaseOnFailure(
        scheduleCampaign(campaignId, {
          localDateTime,
          timeZone: claimed.payload.timeZone,
        })
      );
    } else {
      const automationId = AutomationIdSchema.make(claimed.targetId);

      const liveAutomation = yield* releaseOnFailure(
        getAutomation(automationId)
      );

      const liveDigest = computeAutomationApprovalDigest(liveAutomation);

      if (
        !constantTimeEqualDigest(liveDigest, claimed.payload.snapshotDigest)
      ) {
        yield* approvals.releaseClaim(id);

        return yield* new McpApprovalTargetModified();
      }

      yield* releaseOnFailure(publishAutomation(automationId));
    }

    yield* recordSecurityEvent(
      "mcp_approval_approved",
      `Approved MCP ${claimed.actionType} request ${claimed.id} from "${claimed.clientName}" for ${claimed.targetId}.`
    );

    return claimed;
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
