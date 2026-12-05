import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  cancelCampaign,
  cancelCampaignSchedule,
  countRecipients,
  createCampaign,
  getCampaign,
  getCampaignReport,
  listCampaigns,
  pauseCampaign,
  previewCampaign,
  resumeCampaign,
  scheduleCampaign,
  sendCampaign,
  sendCampaignTest,
  updateCampaign,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { authorizeOrganization } from "./auth/authorize.ts";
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
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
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
      .handle("update", ({ params, payload }) =>
        updateCampaign(params.campaignId, payload).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("send", ({ params }) =>
        sendCampaign(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("schedule", ({ params, payload }) =>
        scheduleCampaign(params.campaignId, payload).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("cancelSchedule", ({ params }) =>
        cancelCampaignSchedule(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("pause", ({ params }) =>
        pauseCampaign(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("resume", ({ params }) =>
        resumeCampaign(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("cancel", ({ params }) =>
        cancelCampaign(params.campaignId).pipe(
          authorizeOrganization(params.organizationId, {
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
      .handle("testSend", ({ params, payload }) =>
        sendCampaignTest(params.campaignId, payload).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
);
