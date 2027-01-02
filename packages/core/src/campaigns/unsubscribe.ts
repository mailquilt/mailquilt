import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  EMPTY_CONSENT_PROOF,
  formatMarketingListId,
  OrganizationIdSchema,
  StepIdSchema,
} from "@repo/domain";
import type {
  AutomationRunId,
  CampaignId,
  ConsentProof,
  ContactId,
  OrganizationId,
  RecipientLocale,
  StepId,
} from "@repo/domain";
import type { DateTime } from "effect";
import { Context, Effect, Option, Schema } from "effect";

import { PublicPagesUrl } from "../instance/instance-config.ts";
import { preferencesPath } from "../lists/preferences-link.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "../organizations/current-organization.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";

/** Whom an unsubscribe link is for: one Contact from either a Campaign or an Automation Send Step. */
export type UnsubscribeTarget =
  | {
      readonly organizationId: OrganizationId;
      readonly campaignId: CampaignId;
      readonly contactId: ContactId;
    }
  | {
      readonly organizationId: OrganizationId;
      readonly automationRunId: AutomationRunId;
      readonly automationStepId: StepId;
      readonly contactId: ContactId;
    };

/** What the unsubscribe page shows a Contact who opened their link. */
export interface Unsubscription {
  readonly brandLogoUrl?: string | null | undefined;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly organizationName: string;
  readonly email: string;
  /** The Campaign's Lists (or Automation Trigger List) the Contact has a Subscription to; a recipient never sees the others' names. */
  readonly listNames: readonly string[];
  /**
   * True when the Campaign includes a Segment (Segment-only or hybrid
   * List+Segment) or the Automation has no List trigger, so clicking
   * Unsubscribe records an Organization-wide Opt-out (ADR 0026).
   */
  readonly optOutOnUnsubscribe: boolean;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly snoozedUntil?: DateTime.Utc | null | undefined;
  readonly subscribed: boolean;
  readonly optedOut: boolean;
  readonly recipientLocale?: RecipientLocale | undefined;
}

type UnsubscribeConsentSource =
  | "one-click"
  | "preferences"
  | "unsubscribe-link";

/** Options recorded alongside an unsubscribe or opt-out transition. */
export interface UnsubscribeWriteOptions {
  readonly proof?: ConsentProof;
  readonly source?: UnsubscribeConsentSource;
}

/** Structured outcome returned by an unsubscribe or opt-out write. */
export type UnsubscribeResult =
  | { readonly found: false }
  | {
      readonly action: "list-unsubscribe" | "opt-out";
      readonly changed: boolean;
      readonly email?: string;
      readonly found: true;
    };

/**
 * Port: the Subscriptions and Opt-outs an unsubscribe link acts on, in the
 * Organization it names.
 */
export class Unsubscribes extends Context.Service<
  Unsubscribes,
  {
    /** The Contact as the page shows them, or none when the Campaign or the Contact is gone. */
    readonly unsubscriptionOf: (
      campaignId: CampaignId,
      contactId: ContactId
    ) => Effect.Effect<
      Option.Option<Unsubscription>,
      never,
      CurrentOrganizationTag
    >;
    /** Unsubscribes the Contact from every List the Campaign targeted, or records an Opt-out when the Campaign includes a Segment. */
    readonly unsubscribe: (
      campaignId: CampaignId,
      contactId: ContactId,
      options?: UnsubscribeWriteOptions
    ) => Effect.Effect<UnsubscribeResult, never, CurrentOrganizationTag>;
    /** Records the Contact's Opt-out, if they haven't one already, and attributes the unsubscribe to `campaignId` when coming from a Campaign's link. */
    readonly optOut: (
      contactId: ContactId,
      campaignId?: CampaignId,
      options?: UnsubscribeWriteOptions
    ) => Effect.Effect<UnsubscribeResult, never, CurrentOrganizationTag>;
    /** The Contact as the unsubscribe page shows them for an Automation Send Step link. */
    readonly automationUnsubscriptionOf?: (
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId
    ) => Effect.Effect<
      Option.Option<Unsubscription>,
      never,
      CurrentOrganizationTag
    >;
    /** Unsubscribes the Contact from a List-triggered Automation's Trigger List, or records an Opt-out for non-List Automations (ADR 0026). */
    readonly unsubscribeFromAutomation?: (
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      options?: UnsubscribeWriteOptions
    ) => Effect.Effect<UnsubscribeResult, never, CurrentOrganizationTag>;
    /** Records an Organization-wide Opt-out attributed to an Automation delivery. */
    readonly optOutFromAutomation?: (
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      options?: UnsubscribeWriteOptions
    ) => Effect.Effect<UnsubscribeResult, never, CurrentOrganizationTag>;
  }
>()("@repo/core/Unsubscribes") {}

const CampaignTarget = Schema.Tuple([
  OrganizationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
]);

const AutomationTarget = Schema.Tuple([
  OrganizationIdSchema,
  AutomationRunIdSchema,
  StepIdSchema,
  ContactIdSchema,
]);

const decodeCampaignTarget = Schema.decodeUnknownEffect(CampaignTarget);

const decodeAutomationTarget = Schema.decodeUnknownEffect(AutomationTarget);

/** The URL of a Contact's unsubscribe page, which their mail app also posts to for one-click unsubscribe. */
export const unsubscribeUrl = (
  target: UnsubscribeTarget,
  customOrigin?: string
) =>
  Effect.gen(function* unsubscribeLink() {
    const tokens = yield* SignedTokens;
    const origin = customOrigin ?? (yield* PublicPagesUrl).origin;

    const payload =
      "campaignId" in target
        ? [target.organizationId, target.campaignId, target.contactId].join(".")
        : [
            target.organizationId,
            target.automationRunId,
            target.automationStepId,
            target.contactId,
          ].join(".");

    const token = yield* tokens.sign("unsubscribe", payload);

    return `${origin}/unsubscribe?token=${token}`;
  });

/** The headers that let a mail app offer its own one-click unsubscribe (RFC 8058). */
export const unsubscribeHeaders = (url: string) => ({
  "List-Unsubscribe": `<${url}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

/** Marketing email headers combining a deterministic RFC 2919 `List-Id` with RFC 8058 one-click unsubscribe. */
export const marketingHeaders = (input: {
  readonly displayName?: string | null | undefined;
  readonly fromEmail: string;
  readonly organizationId: OrganizationId;
  readonly scopeId?: string | null | undefined;
  readonly unsubscribeUrl: string;
}) => ({
  "List-Id": formatMarketingListId(input),
  ...unsubscribeHeaders(input.unsubscribeUrl),
});

const targetOf = (token: string) =>
  Effect.gen(function* target() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("unsubscribe", token);
    const parts = payload.split(".");

    if (parts.length === 4) {
      const [organizationId, automationRunId, automationStepId, contactId] =
        yield* decodeAutomationTarget(parts).pipe(
          Effect.mapError(() => new InvalidToken())
        );

      return {
        automationRunId,
        automationStepId,
        contactId,
        organizationId,
      } satisfies UnsubscribeTarget;
    }

    const [organizationId, campaignId, contactId] = yield* decodeCampaignTarget(
      parts
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      campaignId,
      contactId,
      organizationId,
    } satisfies UnsubscribeTarget;
  });

// WARNING: the link's signature is the only check here, as a queue message's is the app's own (ADR 0007): only this install can sign one, for one Contact.
const inOrganizationOf =
  (target: UnsubscribeTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

const foundFor = (target: UnsubscribeTarget) =>
  Effect.gen(function* found() {
    const unsubscribes = yield* Unsubscribes;

    let unsubscription: Option.Option<Unsubscription>;

    if ("campaignId" in target) {
      unsubscription = yield* unsubscribes
        .unsubscriptionOf(target.campaignId, target.contactId)
        .pipe(inOrganizationOf(target));
    } else if (unsubscribes.automationUnsubscriptionOf === undefined) {
      unsubscription = Option.none<Unsubscription>();
    } else {
      unsubscription = yield* unsubscribes
        .automationUnsubscriptionOf(
          target.automationRunId,
          target.automationStepId,
          target.contactId
        )
        .pipe(inOrganizationOf(target));
    }

    if (Option.isNone(unsubscription)) {
      return yield* new InvalidToken();
    }

    return unsubscription.value;
  });

/** What the unsubscribe page shows, with the path of the Contact's preferences page. */
export interface UnsubscribePage extends Unsubscription {
  readonly preferencesPath: string;
}

/** What the unsubscribe page shows for a link. Changes nothing. */
export const unsubscribePage = (token: string) =>
  Effect.gen(function* readUnsubscribePage() {
    const target = yield* targetOf(token);
    const unsubscription = yield* foundFor(target);

    return {
      ...unsubscription,
      preferencesPath: yield* preferencesPath(target),
    } satisfies UnsubscribePage;
  });

/** Unsubscribes the link's Contact from its Campaign Lists, Trigger List, or Organization (ADR 0026). */
export const unsubscribe = (
  token: string,
  options?: {
    readonly oneClick?: boolean;
    readonly proof?: ConsentProof;
  }
) =>
  Effect.gen(function* unsubscribeFromEmail() {
    const target = yield* targetOf(token);
    const unsubscribes = yield* Unsubscribes;

    const writeOptions: UnsubscribeWriteOptions = {
      proof: options?.proof ?? EMPTY_CONSENT_PROOF,
      source: options?.oneClick ? "one-click" : "unsubscribe-link",
    };

    let result: UnsubscribeResult;

    if ("campaignId" in target) {
      result = yield* unsubscribes
        .unsubscribe(target.campaignId, target.contactId, writeOptions)
        .pipe(inOrganizationOf(target));
    } else if (unsubscribes.unsubscribeFromAutomation === undefined) {
      result = { found: false };
    } else {
      result = yield* unsubscribes
        .unsubscribeFromAutomation(
          target.automationRunId,
          target.automationStepId,
          target.contactId,
          writeOptions
        )
        .pipe(inOrganizationOf(target));
    }

    if (!result.found) {
      return yield* new InvalidToken();
    }

    if (!result.changed) {
      return;
    }

    const eventType =
      result.action === "opt-out"
        ? "contact.opted_out"
        : "contact.unsubscribed";

    if (result.action === "opt-out" && result.email !== undefined) {
      yield* enqueueProviderSuppressionSync(
        target.organizationId,
        "unsubscribe",
        [result.email]
      ).pipe(inOrganizationOf(target));
    }

    yield* enqueueOutboundWebhookEvent(eventType, {
      contactId: target.contactId,
      source: writeOptions.source ?? "unsubscribe-link",
      ...("campaignId" in target
        ? { campaignId: target.campaignId }
        : { automationRunId: target.automationRunId }),
    }).pipe(inOrganizationOf(target));
  });

/** Records an Opt-out for the link's Contact: no more marketing emails from the Organization. */
export const stopAllEmail = (
  token: string,
  options?: {
    readonly oneClick?: boolean;
    readonly proof?: ConsentProof;
  }
) =>
  Effect.gen(function* optOutOfOrganization() {
    const target = yield* targetOf(token);
    const unsubscribes = yield* Unsubscribes;

    const writeOptions: UnsubscribeWriteOptions = {
      proof: options?.proof ?? EMPTY_CONSENT_PROOF,
      source: options?.oneClick ? "one-click" : "unsubscribe-link",
    };

    let result: UnsubscribeResult;

    if ("campaignId" in target) {
      result = yield* unsubscribes
        .optOut(target.contactId, target.campaignId, writeOptions)
        .pipe(inOrganizationOf(target));
    } else if (unsubscribes.optOutFromAutomation === undefined) {
      result = { found: false };
    } else {
      result = yield* unsubscribes
        .optOutFromAutomation(
          target.automationRunId,
          target.automationStepId,
          target.contactId,
          writeOptions
        )
        .pipe(inOrganizationOf(target));
    }

    if (!result.found) {
      return yield* new InvalidToken();
    }

    if (!result.changed) {
      return;
    }

    if (result.email !== undefined) {
      yield* enqueueProviderSuppressionSync(
        target.organizationId,
        "unsubscribe",
        [result.email]
      ).pipe(inOrganizationOf(target));
    }

    yield* enqueueOutboundWebhookEvent("contact.opted_out", {
      contactId: target.contactId,
      source: writeOptions.source ?? "unsubscribe-link",
      ...("campaignId" in target
        ? { campaignId: target.campaignId }
        : { automationRunId: target.automationRunId }),
    }).pipe(inOrganizationOf(target));
  });

/**
 * Verifies an unsubscribe link token and confirms the referenced Contact and
 * Campaign or Automation still exist, returning the decoded target.
 */
export const verifyUnsubscribeTarget = (token: string) =>
  Effect.gen(function* verifyTarget() {
    const target = yield* targetOf(token);

    yield* foundFor(target);

    return target;
  });
