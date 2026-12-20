import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createApiKey,
  listApiKeys,
  revokeApiKey,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * An Organization's API keys, managed only over a signed-in admin/owner
 * session (never via an API key).
 */
export const ApiKeysHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "apiKeys",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listApiKeys.pipe(asMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("create", ({ params, payload }) =>
        createApiKey(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("revoke", ({ params }) =>
        revokeApiKey(params.apiKeyId).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
);
