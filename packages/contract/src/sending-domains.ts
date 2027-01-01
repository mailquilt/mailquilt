import {
  CloudflareDnsApiToken,
  CloudflareDnsRecordInput,
  CloudflareDnsResult,
  DomainConnectDiscovery,
  DomainConnectStartResult,
  DomainConnectStateToken,
  NewSendingDomain,
  SendingDomain,
  SendingDomainChanges,
  SendingDomainConnectCompleteResult,
  SendingDomainIdSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  DnsLookupFailedError,
  DomainConnectStateInvalidError,
  DomainConnectUnavailableError,
  InsufficientRoleError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SendFailedError,
  SendingDomainAlreadyExistsError,
  SendingDomainNameTooLongError,
  SendingDomainNotFoundError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const sendingDomainParams = {
  ...organizationParams,
  sendingDomainId: SendingDomainIdSchema,
};

/**
 * An Organization's Sending Domains. A Campaign is sent only from an
 * address at one of them that passes DKIM and DMARC when it's sent. `check`
 * looks its DNS up now and keeps what it found; a lookup that fails, such as
 * a timeout, keeps nothing and answers `DnsLookupFailed`.
 */
export class SendingDomainsApi extends HttpApiGroup.make("sendingDomains")
  .add(
    HttpApiEndpoint.get(
      "list",
      "/organizations/:organizationId/sending-domains",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(SendingDomain),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/sending-domains",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendingDomainAlreadyExistsError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: NewSendingDomain,
        success: SendingDomain.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/sending-domains/:sendingDomainId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          SendingDomainNotFoundError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        success: SendingDomain,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/sending-domains/:sendingDomainId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendingDomainNameTooLongError,
          SendingDomainNotFoundError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        payload: SendingDomainChanges,
        success: SendingDomain,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "check",
      "/organizations/:organizationId/sending-domains/:sendingDomainId/check",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendingDomainNotFoundError,
          DnsLookupFailedError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        success: SendingDomain,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "publishCloudflareDns",
      "/organizations/:organizationId/sending-domains/:sendingDomainId/cloudflare-dns",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendingDomainNotFoundError,
          SendFailedError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        payload: Schema.Struct({
          apiToken: CloudflareDnsApiToken,
          dmarcPolicy: Schema.optionalKey(
            Schema.Literals(["none", "quarantine"])
          ),
          mode: Schema.Literals(["preview", "apply"]),
          records: Schema.optionalKey(
            Schema.Array(CloudflareDnsRecordInput).check(
              Schema.isMaxLength(12, { message: "Send at most 12 records." })
            )
          ),
        }),
        success: CloudflareDnsResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getDomainConnect",
      "/organizations/:organizationId/sending-domains/:sendingDomainId/domain-connect",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          SendingDomainNotFoundError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        success: DomainConnectDiscovery,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "startDomainConnect",
      "/organizations/:organizationId/sending-domains/:sendingDomainId/domain-connect/start",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendingDomainNotFoundError,
          DomainConnectUnavailableError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        payload: Schema.Struct({
          dmarcPolicy: Schema.optionalKey(
            Schema.Literals(["none", "quarantine"])
          ),
        }),
        success: DomainConnectStartResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "completeDomainConnect",
      "/organizations/:organizationId/sending-domains/:sendingDomainId/domain-connect/complete",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendingDomainNotFoundError,
          DomainConnectStateInvalidError,
          DnsLookupFailedError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        payload: Schema.Struct({
          state: DomainConnectStateToken,
        }),
        success: SendingDomainConnectCompleteResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/sending-domains/:sendingDomainId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          SendingDomainNotFoundError,
          RateLimitedError,
        ],
        params: sendingDomainParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
