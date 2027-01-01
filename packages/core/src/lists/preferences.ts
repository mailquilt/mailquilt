import {
  ContactIdSchema,
  EMPTY_CONSENT_PROOF,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import type {
  ConsentProof,
  ContactId,
  ListId,
  RecipientLocale,
  SubscriptionStatus,
  TrackingPrivacyProfile,
} from "@repo/domain";
import { Context, Effect, Option, Schema } from "effect";

import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import { isOrganizationIdBillingReadOnly } from "../billing/billing.ts";
import { Unsubscribes } from "../campaigns/unsubscribe.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "../organizations/current-organization.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";
import type { PreferencesTarget } from "./preferences-link.ts";

/** One of the Lists a Contact has a Subscription to, and its status. */
export interface PreferenceList {
  readonly id: ListId;
  readonly name: string;
  readonly status: SubscriptionStatus;
}

/** What the preferences page shows a Contact who opened their link. */
export interface ContactPreferences {
  readonly clickProfilingAllowed?: boolean | null | undefined;
  readonly organizationName: string;
  readonly email: string;
  readonly openPixelAllowed?: boolean | null | undefined;
  readonly optedOut: boolean;
  /** Only the Lists the Contact has a Subscription to, whatever its status, by name. */
  readonly lists: readonly PreferenceList[];
  readonly recipientLocale?: RecipientLocale | undefined;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly trackingPrivacyProfile?: TrackingPrivacyProfile | undefined;
}

/** Outcome of unsubscribing a Contact from one List via the Preference Center. */
export type PreferenceUnsubscribeOutcome =
  | "notFound"
  | "unchanged"
  | "unsubscribed";

/**
 * Port: the Subscriptions a preferences link changes, in the Organization it
 * names. Only Lists the Contact already has a Subscription to can change, so
 * a link never reveals or joins another List.
 */
export class Preferences extends Context.Service<
  Preferences,
  {
    /** The Contact as the page shows them, or none when the Contact is gone. */
    readonly preferencesOf: (
      contactId: ContactId
    ) => Effect.Effect<
      Option.Option<ContactPreferences>,
      never,
      CurrentOrganizationTag
    >;
    /**
     * Subscribes the Contact to one of their Lists. With an Opt-out, it also
     * lifts it and unsubscribes them from every other List, in one statement,
     * so they get only what they chose, as the page showed it. Returns `false`
     * when the Contact is gone.
     */
    readonly subscribe: (
      contactId: ContactId,
      listId: ListId,
      proof?: ConsentProof,
      onSubscribed?: () => Effect.Effect<void>
    ) => Effect.Effect<boolean, never, CurrentOrganizationTag>;
    /**
     * Unsubscribes the Contact from one of their Lists. Reports `"notFound"`
     * when the Contact is gone, `"unsubscribed"` when a Subscription actually
     * transitioned to `unsubscribed`, or `"unchanged"` otherwise.
     */
    readonly unsubscribe: (
      contactId: ContactId,
      listId: ListId,
      proof?: ConsentProof
    ) => Effect.Effect<
      PreferenceUnsubscribeOutcome,
      never,
      CurrentOrganizationTag
    >;
    /** Updates the Contact's open-pixel and click-profiling consent overrides from the Preference Center. */
    readonly updateTrackingConsent?: (
      contactId: ContactId,
      allowed: boolean,
      proof?: ConsentProof
    ) => Effect.Effect<boolean, never, CurrentOrganizationTag>;
  }
>()("@repo/core/Preferences") {}

const Target = Schema.Tuple([OrganizationIdSchema, ContactIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

const decodeListId = Schema.decodeUnknownEffect(ListIdSchema);

const targetOf = (token: string) =>
  Effect.gen(function* target() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("preferences", token);

    const [organizationId, contactId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return { contactId, organizationId } satisfies PreferencesTarget;
  });

// WARNING: the link's signature is the only check here, as an unsubscribe link's is (ADR 0016): only this install can sign one, for one Contact.
const inOrganizationOf =
  (target: PreferencesTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

const foundFor = (target: PreferencesTarget) =>
  Effect.gen(function* findPreferences() {
    const preferences = yield* Preferences;

    const found = yield* preferences
      .preferencesOf(target.contactId)
      .pipe(inOrganizationOf(target));

    if (Option.isNone(found)) {
      return yield* new InvalidToken();
    }

    return found.value;
  });

/** What the preferences page shows for a link. Changes nothing. */
export const preferencesPage = (token: string) =>
  Effect.gen(function* readPreferencesPage() {
    return yield* foundFor(yield* targetOf(token));
  });

/** Subscribes the link's Contact to one of their Lists, lifting an Opt-out. */
export const subscribeToList = (
  token: string,
  list: string,
  proof: ConsentProof = EMPTY_CONSENT_PROOF
) =>
  Effect.gen(function* subscribeFromPreferences() {
    const target = yield* targetOf(token);

    if (yield* isOrganizationIdBillingReadOnly(target.organizationId)) {
      return yield* new InvalidToken();
    }

    const listId = yield* decodeListId(list).pipe(
      Effect.mapError(() => new InvalidToken())
    );

    const preferences = yield* Preferences;
    let subscribed = false;

    const found = yield* preferences
      .subscribe(target.contactId, listId, proof, () =>
        Effect.sync(() => {
          subscribed = true;
        })
      )
      .pipe(inOrganizationOf(target));

    if (!found) {
      return yield* new InvalidToken();
    }

    if (subscribed) {
      yield* emitAutomationTrigger({
        contactId: target.contactId,
        kind: "list_joined",
        listId,
      }).pipe(inOrganizationOf(target));
    }
  });

/** Unsubscribes the link's Contact from one of their Lists. */
export const unsubscribeFromList = (
  token: string,
  list: string,
  proof: ConsentProof = EMPTY_CONSENT_PROOF
) =>
  Effect.gen(function* unsubscribeListFromPreferences() {
    const target = yield* targetOf(token);

    const listId = yield* decodeListId(list).pipe(
      Effect.mapError(() => new InvalidToken())
    );

    const preferences = yield* Preferences;

    const outcome = yield* preferences
      .unsubscribe(target.contactId, listId, proof)
      .pipe(inOrganizationOf(target));

    if (outcome === "notFound") {
      return yield* new InvalidToken();
    }

    if (outcome === "unsubscribed") {
      yield* enqueueOutboundWebhookEvent("contact.unsubscribed", {
        contactId: target.contactId,
        listId,
        source: "preferences",
      }).pipe(inOrganizationOf(target));
    }
  });

/** Records an Opt-out for the link's Contact, from their preferences page. */
export const stopAllFromPreferences = (
  token: string,
  proof: ConsentProof = EMPTY_CONSENT_PROOF
) =>
  Effect.gen(function* optOutFromPreferences() {
    const target = yield* targetOf(token);
    const unsubscribes = yield* Unsubscribes;

    const result = yield* unsubscribes
      .optOut(target.contactId, undefined, { proof, source: "preferences" })
      .pipe(inOrganizationOf(target));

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
      source: "preferences",
    }).pipe(inOrganizationOf(target));
  });

/** Updates open and click tracking consent for the link's Contact from their preferences page. */
export const updateTrackingFromPreferences = (
  token: string,
  allowed: boolean,
  proof: ConsentProof = EMPTY_CONSENT_PROOF
) =>
  Effect.gen(function* updatePreferencesTracking() {
    const target = yield* targetOf(token);

    if (
      allowed &&
      (yield* isOrganizationIdBillingReadOnly(target.organizationId))
    ) {
      return yield* new InvalidToken();
    }

    const preferences = yield* Preferences;

    if (preferences.updateTrackingConsent === undefined) {
      return yield* Effect.die(
        new Error("Preferences.updateTrackingConsent is not implemented")
      );
    }

    const found = yield* preferences
      .updateTrackingConsent(target.contactId, allowed, proof)
      .pipe(inOrganizationOf(target));

    if (!found) {
      return yield* new InvalidToken();
    }
  });
