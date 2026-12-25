import type {
  AddressFlag,
  AddressVerificationIntegration,
  AddressVerificationSettings,
  AddressVerificationStatus,
  AddressVerificationVendor,
  ContactId,
  InsufficientRole,
  IntegrationId,
  InvalidIntegrationApiKey,
  OrganizationNotFound,
} from "@repo/domain";
import {
  ADDRESS_VERIFICATION_CACHE_DAYS,
  DEFAULT_ADDRESS_VERIFICATION_SETTINGS,
  INTEGRATION_VERIFY_LIMIT,
  IntegrationNotFound,
  RateLimited,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option } from "effect";
import type { Redacted } from "effect";

import type { CurrentUser } from "../account/current-user.ts";
import { currentUserId } from "../account/current-user.ts";
import type { VerifySignupAddress } from "../lists/list-jobs.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { asQueuedFor } from "../queue/queue.ts";
import type { CredentialsUnreadable } from "../security/credential-cipher.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import {
  AddressVerifier,
  applyVerificationVerdict,
} from "./address-verifier.ts";

/** Address verification integration with its unsealed API key for outbound verification only. */
export interface AddressVerificationWithCredentials {
  readonly apiKey: Redacted.Redacted<string>;
  readonly enabled: boolean;
  readonly id: IntegrationId;
  readonly settings: AddressVerificationSettings;
  readonly vendor: AddressVerificationVendor;
}

/** Existing Contact metadata needed to decide whether to skip calling the vendor. */
export interface ContactVerificationState {
  readonly addressVerificationStatus: AddressVerificationStatus | null;
  readonly addressVerifiedAt: DateTime.Utc | null;
  readonly bouncedCount: number;
  readonly sentCount: number;
}

/** Contact target loaded by the async signup verification worker. */
export interface ContactVerificationTarget extends ContactVerificationState {
  readonly addressFlags: readonly AddressFlag[];
  readonly email: string;
  readonly id: ContactId;
}

/** Input to connect or replace an Organization's address verification Integration. */
export interface ConnectAddressVerificationParams {
  readonly apiKey: Redacted.Redacted<string>;
  readonly enabled?: boolean | undefined;
  readonly settings?: AddressVerificationSettings | undefined;
  readonly vendor: AddressVerificationVendor;
}

/** Input to update an existing address verification Integration. */
export interface UpdateAddressVerificationParams {
  readonly apiKey?: Redacted.Redacted<string> | undefined;
  readonly enabled?: boolean | undefined;
  readonly settings?: AddressVerificationSettings | undefined;
}

/**
 * Port: manages an Organization's third-party Integrations (sealed credentials
 * per ADR 0009, write-only in the API).
 */
export class Integrations extends Context.Service<
  Integrations,
  {
    /** Reads the Organization's address verification Integration without credentials. */
    readonly getAddressVerification: Effect.Effect<
      Option.Option<AddressVerificationIntegration>,
      never,
      CurrentOrganization
    >;
    /** Creates or replaces the Organization's address verification Integration (admin+). */
    readonly connectAddressVerification: (input: {
      readonly apiKey: Redacted.Redacted<string>;
      readonly enabled: boolean;
      readonly settings: AddressVerificationSettings;
      readonly vendor: AddressVerificationVendor;
    }) => Effect.Effect<
      AddressVerificationIntegration,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Updates an existing address verification Integration's toggle, policy, or rotated key (admin+). */
    readonly updateAddressVerification: (
      input: UpdateAddressVerificationParams & {
        readonly expectedVendor?: AddressVerificationVendor | undefined;
      }
    ) => Effect.Effect<
      AddressVerificationIntegration,
      | IntegrationNotFound
      | InvalidIntegrationApiKey
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Deletes the Organization's address verification Integration and its sealed API key (admin+). */
    readonly disconnectAddressVerification: Effect.Effect<
      void,
      IntegrationNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Opens the sealed API key for outbound verification calls only. */
    readonly withAddressVerificationCredentials: Effect.Effect<
      Option.Option<AddressVerificationWithCredentials>,
      CredentialsUnreadable,
      CurrentOrganization
    >;
    /** Reads verification cache & engagement state for a set of lowercased emails. */
    readonly loadVerificationStates: (
      lowerEmails: readonly string[]
    ) => Effect.Effect<
      ReadonlyMap<string, ContactVerificationState>,
      never,
      CurrentOrganization
    >;
    /** Loads one Contact's verification target metadata for async signup verification. */
    readonly findVerificationTarget: (
      contactId: ContactId
    ) => Effect.Effect<
      Option.Option<ContactVerificationTarget>,
      never,
      CurrentOrganization
    >;
    /**
     * Persists a verification verdict and updated address flags on a Contact,
     * guarded by matching `expectedEmail` so a concurrent email edit is never
     * stamped with a stale verdict.
     */
    readonly recordVerificationResult: (input: {
      readonly addressFlags: readonly AddressFlag[];
      readonly contactId: ContactId;
      readonly expectedEmail: string;
      readonly status: AddressVerificationStatus;
      readonly verifiedAt: DateTime.Utc;
    }) => Effect.Effect<void, never, CurrentOrganization>;
  }
>()("@repo/core/Integrations") {}

const INTEGRATION_VERIFY_RULE = {
  max: INTEGRATION_VERIFY_LIMIT.max,
  window: Duration.minutes(INTEGRATION_VERIFY_LIMIT.minutes),
};

const enforceVerifyRateLimit = Effect.gen(function* checkVerifyRateLimit() {
  const rateLimiter = yield* RateLimiter;
  const userId = yield* currentUserId;

  const decision = yield* rateLimiter.consume(
    `integration-verify:user:${userId}`,
    INTEGRATION_VERIFY_RULE
  );

  if (!decision.allowed) {
    return yield* new RateLimited({
      retryAfterSeconds: Math.max(
        1,
        Math.ceil(Duration.toSeconds(decision.retryAfter))
      ),
    });
  }
});

/** Whether a Contact's cached verification timestamp is within the 90-day reuse window. */
export const isVerificationFresh = (
  verifiedAt: DateTime.Utc | null,
  now: DateTime.Utc
) => {
  if (verifiedAt === null) {
    return false;
  }

  const cutoff = DateTime.subtract(now, {
    days: ADDRESS_VERIFICATION_CACHE_DAYS,
  });

  return DateTime.isGreaterThanOrEqualTo(verifiedAt, cutoff);
};

/**
 * Whether a Contact qualifies as already mailed under `onlyUnmailed`
 * (`sent_count > 0` excluding bounced Contacts).
 */
export const isAlreadyMailedWithoutBounces = (
  state: Pick<ContactVerificationState, "bouncedCount" | "sentCount">
) => state.sentCount > 0 && state.bouncedCount === 0;

/** Returns the Organization's address verification Integration, or `null` when disconnected. */
export const getAddressVerificationIntegration = Effect.gen(
  function* readAddressVerification() {
    const integrations = yield* Integrations;
    const found = yield* integrations.getAddressVerification;

    return Option.getOrNull(found);
  }
);

/**
 * Validates the supplied API key against the verification vendor, seals it
 * under ADR 0009, and saves the Organization's address verification Integration.
 */
export const connectAddressVerificationIntegration = (
  input: ConnectAddressVerificationParams
) =>
  Effect.gen(function* connectAddressVerification() {
    const integrations = yield* Integrations;
    const verifier = yield* AddressVerifier;

    yield* enforceVerifyRateLimit;
    yield* verifier.validateCredentials(input.vendor, input.apiKey);

    return yield* integrations.connectAddressVerification({
      apiKey: input.apiKey,
      enabled: input.enabled ?? true,
      settings: input.settings ?? DEFAULT_ADDRESS_VERIFICATION_SETTINGS,
      vendor: input.vendor,
    });
  });

/**
 * Updates an existing address verification Integration's master toggle, policy
 * settings, or rotated API key (re-validating the new key before saving).
 */
export const updateAddressVerificationIntegration = (
  input: UpdateAddressVerificationParams
) =>
  Effect.gen(function* updateAddressVerification() {
    const integrations = yield* Integrations;
    const existing = yield* integrations.getAddressVerification;

    if (Option.isNone(existing)) {
      return yield* new IntegrationNotFound();
    }

    if (input.apiKey !== undefined) {
      const verifier = yield* AddressVerifier;

      yield* enforceVerifyRateLimit;
      yield* verifier.validateCredentials(existing.value.vendor, input.apiKey);

      return yield* integrations.updateAddressVerification({
        ...input,
        expectedVendor: existing.value.vendor,
      });
    }

    return yield* integrations.updateAddressVerification(input);
  });

/**
 * Disconnects the Organization's address verification Integration and deletes
 * its sealed API key, leaving existing Contact flags and timestamps intact.
 */
export const disconnectAddressVerificationIntegration = Effect.gen(
  function* disconnectAddressVerification() {
    const integrations = yield* Integrations;

    yield* integrations.disconnectAddressVerification;
  }
);

/**
 * Queue handler for `VerifySignupAddress`: verifies a newly signed-up Contact
 * asynchronously via the Organization's configured address verifier while
 * respecting the 90-day cache and `onlyUnmailed` rule. Always fails open on
 * vendor timeouts, 5xx errors, or unreadable credentials so a Contact is never
 * lost or stuck retrying.
 */
export const verifySignupAddress = (message: VerifySignupAddress) =>
  Effect.gen(function* runVerifySignupAddress() {
    const integrations = yield* Integrations;
    const verifier = yield* AddressVerifier;

    const loaded = yield* integrations.withAddressVerificationCredentials.pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.logWarning(
          "Skipped async signup address verification: integration credentials could not be unsealed"
        ).pipe(
          Effect.annotateLogs({ organizationId: message.organizationId }),
          Effect.as(Option.none<AddressVerificationWithCredentials>())
        )
      )
    );

    if (
      Option.isNone(loaded) ||
      !loaded.value.enabled ||
      !loaded.value.settings.runOnSignups
    ) {
      return;
    }

    const integration = loaded.value;

    const targetOption = yield* integrations.findVerificationTarget(
      message.contactId
    );

    if (Option.isNone(targetOption)) {
      return;
    }

    const target = targetOption.value;
    const now = yield* DateTime.now;

    if (isVerificationFresh(target.addressVerifiedAt, now)) {
      return;
    }

    if (
      integration.settings.onlyUnmailed &&
      isAlreadyMailedWithoutBounces(target)
    ) {
      return;
    }

    const verdictResult = yield* verifier
      .verify(integration.vendor, integration.apiKey, target.email)
      .pipe(
        Effect.map(Option.some),
        Effect.catchTags({
          AddressVerificationUnavailable: (error) =>
            Effect.logWarning(
              "Async signup address verification failed open after vendor error"
            ).pipe(
              Effect.annotateLogs({
                organizationId: message.organizationId,
                reason: error._tag,
                vendor: integration.vendor,
              }),
              Effect.as(Option.none())
            ),
          InvalidIntegrationApiKey: (error) =>
            Effect.logWarning(
              "Async signup address verification failed open: vendor rejected API key"
            ).pipe(
              Effect.annotateLogs({
                organizationId: message.organizationId,
                reason: error._tag,
                vendor: integration.vendor,
              }),
              Effect.as(Option.none())
            ),
        })
      );

    if (Option.isNone(verdictResult)) {
      return;
    }

    const verdict = verdictResult.value;

    const outcome = applyVerificationVerdict({
      existingFlags: target.addressFlags,
      mode: "signup",
      settings: integration.settings,
      verdict,
    });

    if (outcome.status !== "allowed") {
      return;
    }

    yield* integrations.recordVerificationResult({
      addressFlags: outcome.flags,
      contactId: target.id,
      expectedEmail: target.email,
      status: verdict,
      verifiedAt: now,
    });
  }).pipe(asQueuedFor(message));
