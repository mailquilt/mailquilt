import { MailquiltApi } from "@repo/contract";
import {
  addSendingDomain,
  asMemberOf,
  checkSendingDomain,
  getSendingDomain,
  listSendingDomains,
  publishSendingDomainToCloudflare,
  removeSendingDomain,
  updateSendingDomain,
} from "@repo/core";
import { CLOUDFLARE_DNS_PUSH_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/** An Organization's Sending Domains, for its members (ADR 0007). */
export const SendingDomainsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "sendingDomains",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listSendingDomains.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) =>
        addSendingDomain(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("get", ({ params }) =>
        getSendingDomain(params.sendingDomainId).pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("update", ({ params, payload }) =>
        updateSendingDomain(params.sendingDomainId, payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("check", ({ params }) =>
        checkSendingDomain(params.sendingDomainId).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("publishCloudflareDns", ({ params, payload }) =>
        publishSendingDomainToCloudflare(params.sendingDomainId, payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: CLOUDFLARE_DNS_PUSH_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("remove", ({ params }) =>
        removeSendingDomain(params.sendingDomainId).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
);
