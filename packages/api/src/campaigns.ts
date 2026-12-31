import { MailquiltApi } from "@repo/contract";
import {
  cancelCampaign,
  cancelCampaignSchedule,
  countRecipients,
  createCampaign,
  createCampaignLiveReportLink,
  createCampaignProofingComment,
  createCampaignProofingLink,
  deleteCampaign,
  deleteCampaignProofingComment,
  duplicateCampaign,
  getCampaign,
  getCampaignDeliveryIssues,
  getCampaignOverview,
  getCampaignProofingStatus,
  getCampaignReport,
  listCampaigns,
  pauseCampaign,
  pickCampaignAbWinner,
  preflightCampaign,
  previewCampaign,
  requireBillingAccountWritable,
  resolveCampaignProofingComment,
  resumeCampaign,
  revokeCampaignLiveReportLink,
  revokeCampaignProofingLink,
  scheduleCampaign,
  sendCampaign,
  sendCampaignTest,
  updateCampaign,
  updateCampaignArchive,
} from "@repo/core";
import { TEST_EMAIL_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import {
  asWritableMemberOf,
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/** An Organization's Campaigns, for its members or scoped API keys (ADR 0007). */
export const CampaignsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "campaigns",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listCampaigns(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createCampaign(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("overview", ({ params }) =>
        getCampaignOverview().pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("countRecipients", ({ params, query }) =>
        countRecipients(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("get", ({ params }) =>
        getCampaign(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("report", ({ params }) =>
        getCampaignReport(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("issues", ({ params, query }) =>
        getCampaignDeliveryIssues(params.campaignId, query).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: ["contacts:read"],
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateCampaign(params.campaignId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("updateArchive", ({ params, payload }) => {
        if (payload.publishedToArchive) {
          return updateCampaignArchive(params.campaignId, payload).pipe(
            authorizeOrganizationWrite(params.organizationId, {
              role: "member",
              scope: "campaigns:write",
            })
          );
        }

        const requestedSlug = payload.archiveSlug;

        if (requestedSlug === undefined) {
          return updateCampaignArchive(params.campaignId, payload).pipe(
            authorizeOrganization(params.organizationId, {
              role: "member",
              scope: "campaigns:write",
            })
          );
        }

        return Effect.gen(function* unpublishCampaignArchive() {
          const existing = yield* getCampaign(params.campaignId);

          const nextSlug =
            requestedSlug === null ? null : requestedSlug.toLowerCase();

          if (nextSlug !== existing.archiveSlug) {
            yield* requireBillingAccountWritable;
          }

          return yield* updateCampaignArchive(params.campaignId, payload);
        }).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        );
      })
      .handle("delete", ({ params }) =>
        deleteCampaign(params.campaignId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("duplicate", ({ params }) =>
        duplicateCampaign(params.campaignId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("send", ({ params }) =>
        sendCampaign(params.campaignId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("schedule", ({ params, payload }) =>
        scheduleCampaign(params.campaignId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("cancelSchedule", ({ params }) =>
        cancelCampaignSchedule(params.campaignId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("pause", ({ params }) =>
        pauseCampaign(params.campaignId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("resume", ({ params }) =>
        resumeCampaign(params.campaignId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("cancel", ({ params }) =>
        cancelCampaign(params.campaignId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("pickAbWinner", ({ params, payload }) =>
        pickCampaignAbWinner(params.campaignId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("preview", ({ params, payload }) =>
        previewCampaign(params.campaignId, payload).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes:
              payload.contactId === undefined ? [] : ["contacts:read"],
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("preflight", ({ params, payload }) =>
        preflightCampaign(params.campaignId, payload).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("testSend", ({ params, payload }) =>
        sendCampaignTest(params.campaignId, payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: TEST_EMAIL_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("getProofing", ({ params }) =>
        getCampaignProofingStatus(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("createProofingLink", ({ params, payload }) =>
        createCampaignProofingLink(params.campaignId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("revokeProofingLink", ({ params }) =>
        revokeCampaignProofingLink(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("createLiveReportLink", ({ params, payload }) =>
        createCampaignLiveReportLink(params.campaignId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("revokeLiveReportLink", ({ params }) =>
        revokeCampaignLiveReportLink(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("createProofingComment", ({ params, payload }) =>
        createCampaignProofingComment(params.campaignId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("resolveProofingComment", ({ params, payload }) =>
        resolveCampaignProofingComment(
          params.campaignId,
          params.commentId,
          payload
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("deleteProofingComment", ({ params }) =>
        deleteCampaignProofingComment(params.campaignId, params.commentId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
);
