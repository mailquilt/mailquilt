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
  resumeCampaign,
  scheduleCampaign,
  sendCampaign,
  updateCampaign,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { signedIn } from "./auth/signed-in.ts";

/** An Organization's Campaigns, for its members (ADR 0007). */
export const CampaignsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "campaigns",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listCampaigns(query).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) =>
        createCampaign(payload).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("countRecipients", ({ params, query }) =>
        countRecipients(query).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("get", ({ params }) =>
        getCampaign(params.campaignId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("report", ({ params }) =>
        getCampaignReport(params.campaignId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("update", ({ params, payload }) =>
        updateCampaign(params.campaignId, payload).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("send", ({ params }) =>
        sendCampaign(params.campaignId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("schedule", ({ params, payload }) =>
        scheduleCampaign(params.campaignId, payload).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("cancelSchedule", ({ params }) =>
        cancelCampaignSchedule(params.campaignId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("pause", ({ params }) =>
        pauseCampaign(params.campaignId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("resume", ({ params }) =>
        resumeCampaign(params.campaignId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("cancel", ({ params }) =>
        cancelCampaign(params.campaignId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
);
