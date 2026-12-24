import {
  OnboardingEmailPreferences,
  onboardingStalledFirstSendEmailContent,
  onboardingStalledNoOrgEmailContent,
  onboardingStalledSetupEmailContent,
  onboardingTrialEndingEmailContent,
  onboardingWelcomeEmailContent,
  UserIdSchema,
} from "@repo/domain";
import type { UserId } from "@repo/domain";
import { Cause, Context, DateTime, Effect, Option, Schema } from "effect";

import { unsubscribeHeaders } from "../campaigns/unsubscribe.ts";
import { DeploymentMode } from "../instance/deployment-mode.ts";
import { OperatorPostalAddress } from "../instance/operator-postal-address.ts";
import { PublicPagesUrl } from "../instance/public-pages-url.ts";
import { PublicUrl } from "../instance/public-url.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { InvalidToken } from "../security/invalid-token.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { CurrentUser } from "./current-user.ts";

/** One verified, opted-in recipient claimed for a hosted onboarding email. */
export interface OnboardingRecipient {
  readonly email: string;
  readonly userId: UserId;
}

/** Claimed Stalled Setup check-in email for an Organization owner or admin. */
export interface StalledSetupEmailClaim extends OnboardingRecipient {
  readonly missingDomain: boolean;
  readonly missingProvider: boolean;
  readonly organizationName: string;
}

/** Claimed Stalled First-Send email for an Organization owner or admin. */
export interface StalledFirstSendEmailClaim extends OnboardingRecipient {
  readonly organizationName: string;
}

/** Claimed Trial Ending email with remaining days rounded up for the daily sweep window. */
export interface TrialEndingEmailClaim extends OnboardingRecipient {
  readonly daysLeft: number;
  readonly emailKind: "trial_ending_day_10" | "trial_ending_day_13";
}

/**
 * Port: per-user opt-out preference and idempotent send claims for hosted
 * onboarding lifecycle emails (Welcome, Stalled Setup, Trial Ending).
 */
export class OnboardingEmails extends Context.Service<
  OnboardingEmails,
  {
    readonly getPreference: (
      userId: UserId
    ) => Effect.Effect<Option.Option<boolean>>;
    readonly setPreference: (
      userId: UserId,
      enabled: boolean,
      now: DateTime.Utc
    ) => Effect.Effect<boolean>;
    readonly claimWelcomeCandidate: (
      userId: UserId,
      now: DateTime.Utc
    ) => Effect.Effect<Option.Option<OnboardingRecipient>>;
    readonly claimDueWelcomeEmails: (
      now: DateTime.Utc
    ) => Effect.Effect<readonly OnboardingRecipient[]>;
    readonly claimDueStalledSetupEmails: (
      now: DateTime.Utc
    ) => Effect.Effect<readonly StalledSetupEmailClaim[]>;
    readonly claimDueStalledNoOrgEmails: (
      now: DateTime.Utc
    ) => Effect.Effect<readonly OnboardingRecipient[]>;
    readonly claimDueStalledFirstSendEmails: (
      now: DateTime.Utc
    ) => Effect.Effect<readonly StalledFirstSendEmailClaim[]>;
    readonly claimDueTrialEndingEmails: (
      now: DateTime.Utc
    ) => Effect.Effect<readonly TrialEndingEmailClaim[]>;
  }
>()("@repo/core/OnboardingEmails") {}

const decodeUserId = Schema.decodeUnknownEffect(UserIdSchema);

const onboardingUnsubscribeUrl = (userId: UserId) =>
  Effect.gen(function* buildOnboardingUnsubUrl() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicPagesUrl;
    const token = yield* tokens.sign("onboarding-unsubscribe", userId);

    return `${origin}/onboarding-unsubscribe?token=${encodeURIComponent(token)}`;
  });

/**
 * Verifies an `onboarding-unsubscribe` token and returns the named user ID,
 * failing with `InvalidToken` for tampered, empty, or cross-purpose tokens.
 */
export const verifyOnboardingUnsubscribeToken = (token: string) =>
  Effect.gen(function* verifyOnboardingToken() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("onboarding-unsubscribe", token);

    return yield* decodeUserId(payload).pipe(
      Effect.mapError(() => new InvalidToken())
    );
  });

/** Opts the user named by a valid `onboarding-unsubscribe` token out idempotently. */
export const optOutOnboardingEmails = (token: string) =>
  Effect.gen(function* optOutOnboarding() {
    const userId = yield* verifyOnboardingUnsubscribeToken(token);
    const onboardingEmails = yield* OnboardingEmails;
    const previous = yield* onboardingEmails.getPreference(userId);
    const now = yield* DateTime.now;
    const updated = yield* onboardingEmails.setPreference(userId, false, now);

    if (!updated) {
      return yield* new InvalidToken();
    }

    if (Option.getOrElse(previous, () => true)) {
      yield* captureTelemetry({
        event: "onboarding_email_unsubscribed",
        properties: { source: "one_click_link" },
        userId,
      });
    }
  });

/** Reads the signed-in user's onboarding lifecycle email preference. */
export const getMyOnboardingEmailPreferences = Effect.gen(
  function* readMyOnboardingPrefs() {
    const user = yield* CurrentUser;
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return new OnboardingEmailPreferences({ enabled: false, hosted: false });
    }

    const onboardingEmails = yield* OnboardingEmails;
    const preference = yield* onboardingEmails.getPreference(user.id);
    const enabled = Option.getOrElse(preference, () => true);

    return new OnboardingEmailPreferences({ enabled, hosted: true });
  }
);

/** Updates the signed-in user's onboarding lifecycle email preference. */
export const updateMyOnboardingEmailPreferences = (enabled: boolean) =>
  Effect.gen(function* writeMyOnboardingPrefs() {
    const user = yield* CurrentUser;
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return new OnboardingEmailPreferences({ enabled: false, hosted: false });
    }

    const onboardingEmails = yield* OnboardingEmails;
    const now = yield* DateTime.now;
    const previous = yield* onboardingEmails.getPreference(user.id);

    yield* onboardingEmails.setPreference(user.id, enabled, now);

    if (!enabled && !Option.contains(previous, false)) {
      yield* captureTelemetry({
        event: "onboarding_email_unsubscribed",
        properties: { source: "account_settings" },
        userId: user.id,
      });
    }

    return new OnboardingEmailPreferences({ enabled, hosted: true });
  });

const resolvePostalAddress = Effect.serviceOption(OperatorPostalAddress).pipe(
  Effect.map((service) =>
    Option.isSome(service) ? Option.getOrNull(service.value.address) : null
  )
);

const resolveAppOrigin = Effect.serviceOption(PublicUrl).pipe(
  Effect.map((publicUrl) =>
    Option.isSome(publicUrl) ? publicUrl.value.origin : null
  )
);

const sendLifecycleMessage = (input: {
  readonly rendered: {
    readonly html: string;
    readonly subject: string;
    readonly text: string;
  };
  readonly to: string;
  readonly unsubscribeUrl: string;
}) =>
  Effect.gen(function* sendLifecycle() {
    const mailer = yield* SystemMailer;

    yield* mailer.send({
      headers: unsubscribeHeaders(input.unsubscribeUrl),
      html: input.rendered.html,
      subject: input.rendered.subject,
      text: input.rendered.text,
      to: input.to,
    });
  });

/**
 * Claims and sends the hosted Welcome email for a verified user if they are
 * eligible and haven't opted out. Safe to call from auth hooks and daily
 * maintenance alike; idempotent per user and fail-open on unexpected errors.
 */
export const sendWelcomeOnboardingEmail = (userId: UserId) =>
  Effect.gen(function* sendWelcome() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return false;
    }

    const onboardingEmails = yield* OnboardingEmails;
    const now = yield* DateTime.now;

    const claimed = yield* onboardingEmails.claimWelcomeCandidate(userId, now);

    if (Option.isNone(claimed)) {
      return false;
    }

    const appOrigin = yield* resolveAppOrigin;
    const postalAddress = yield* resolvePostalAddress;

    const unsubscribeUrl = yield* onboardingUnsubscribeUrl(
      claimed.value.userId
    );

    const rendered = onboardingWelcomeEmailContent({
      appOrigin,
      postalAddress,
      unsubscribeUrl,
    });

    yield* sendLifecycleMessage({
      rendered,
      to: claimed.value.email,
      unsubscribeUrl,
    });

    yield* captureTelemetry({
      event: "onboarding_email_sent",
      properties: { email_kind: "welcome" },
      userId: claimed.value.userId,
    });

    return true;
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning("Failed to send hosted welcome onboarding email", {
        reason: scrubLogText(Cause.pretty(cause)),
      }).pipe(Effect.as(false))
    )
  );

/**
 * Daily hosted onboarding lifecycle email sweep. Completely inert when
 * `MAILQUILT_HOSTED=false`.
 *
 * 1. Welcome catch-up for recently created verified users.
 * 2. Stalled Setup (24–48h after organization creation if provider or sending
 *    domain isn't ready) strictly to organization owners and admins.
 * 3. Trial Ending (3–5 days left and 1–2 days left for the daily sweep) for
 *    active `trialing` Billing Accounts with at least one non-suspended Organization.
 */
export const maintainOnboardingLifecycleEmails = Effect.gen(
  function* runOnboardingMaintenance() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return {
        stalledFirstSendSent: 0,
        stalledNoOrgSent: 0,
        stalledSetupSent: 0,
        trialEndingSent: 0,
        welcomeSent: 0,
      };
    }

    const onboardingEmails = yield* OnboardingEmails;
    const now = yield* DateTime.now;
    const appOrigin = yield* resolveAppOrigin;
    const postalAddress = yield* resolvePostalAddress;

    const welcomeClaims = yield* onboardingEmails.claimDueWelcomeEmails(now);

    for (const claim of welcomeClaims) {
      const unsubscribeUrl = yield* onboardingUnsubscribeUrl(claim.userId);

      const rendered = onboardingWelcomeEmailContent({
        appOrigin,
        postalAddress,
        unsubscribeUrl,
      });

      yield* sendLifecycleMessage({
        rendered,
        to: claim.email,
        unsubscribeUrl,
      });

      yield* captureTelemetry({
        event: "onboarding_email_sent",
        properties: { email_kind: "welcome" },
        userId: claim.userId,
      });
    }

    const stalledNoOrgClaims =
      yield* onboardingEmails.claimDueStalledNoOrgEmails(now);

    for (const claim of stalledNoOrgClaims) {
      const unsubscribeUrl = yield* onboardingUnsubscribeUrl(claim.userId);

      const rendered = onboardingStalledNoOrgEmailContent({
        appOrigin,
        postalAddress,
        unsubscribeUrl,
      });

      yield* sendLifecycleMessage({
        rendered,
        to: claim.email,
        unsubscribeUrl,
      });

      yield* captureTelemetry({
        event: "onboarding_email_sent",
        properties: { email_kind: "stalled_no_org" },
        userId: claim.userId,
      });
    }

    const stalledClaims =
      yield* onboardingEmails.claimDueStalledSetupEmails(now);

    for (const claim of stalledClaims) {
      const unsubscribeUrl = yield* onboardingUnsubscribeUrl(claim.userId);

      const rendered = onboardingStalledSetupEmailContent({
        appOrigin,
        missingDomain: claim.missingDomain,
        missingProvider: claim.missingProvider,
        organizationName: claim.organizationName,
        postalAddress,
        unsubscribeUrl,
      });

      yield* sendLifecycleMessage({
        rendered,
        to: claim.email,
        unsubscribeUrl,
      });

      yield* captureTelemetry({
        event: "onboarding_email_sent",
        properties: { email_kind: "stalled_setup" },
        userId: claim.userId,
      });
    }

    const stalledFirstSendClaims =
      yield* onboardingEmails.claimDueStalledFirstSendEmails(now);

    for (const claim of stalledFirstSendClaims) {
      const unsubscribeUrl = yield* onboardingUnsubscribeUrl(claim.userId);

      const rendered = onboardingStalledFirstSendEmailContent({
        appOrigin,
        organizationName: claim.organizationName,
        postalAddress,
        unsubscribeUrl,
      });

      yield* sendLifecycleMessage({
        rendered,
        to: claim.email,
        unsubscribeUrl,
      });

      yield* captureTelemetry({
        event: "onboarding_email_sent",
        properties: { email_kind: "stalled_first_send" },
        userId: claim.userId,
      });
    }

    const trialClaims = yield* onboardingEmails.claimDueTrialEndingEmails(now);

    for (const claim of trialClaims) {
      const unsubscribeUrl = yield* onboardingUnsubscribeUrl(claim.userId);

      const rendered = onboardingTrialEndingEmailContent({
        appOrigin,
        daysLeft: claim.daysLeft,
        postalAddress,
        unsubscribeUrl,
      });

      yield* sendLifecycleMessage({
        rendered,
        to: claim.email,
        unsubscribeUrl,
      });

      yield* captureTelemetry({
        event: "onboarding_email_sent",
        properties: { email_kind: claim.emailKind },
        userId: claim.userId,
      });
    }

    return {
      stalledFirstSendSent: stalledFirstSendClaims.length,
      stalledNoOrgSent: stalledNoOrgClaims.length,
      stalledSetupSent: stalledClaims.length,
      trialEndingSent: trialClaims.length,
      welcomeSent: welcomeClaims.length,
    };
  }
);
