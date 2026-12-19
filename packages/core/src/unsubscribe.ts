import {
  CampaignIdSchema,
  ContactIdSchema,
  EMPTY_CONSENT_PROOF,
  OrganizationIdSchema,
} from "@repo/domain";
import type {
  CampaignId,
  ConsentProof,
  ContactId,
  OrganizationId,
} from "@repo/domain";
import { Context, Effect, Option, Schema } from "effect";

import { CurrentOrganization } from "./current-organization.ts";
import type { CurrentOrganization as CurrentOrganizationTag } from "./current-organization.ts";
import { InvalidToken } from "./invalid-token.ts";
import { preferencesPath } from "./preferences-link.ts";
import { PublicPagesUrl } from "./public-pages-url.ts";
import { SignedTokens } from "./signed-tokens.ts";

/** Whom an unsubscribe link is for: one Contact, from one Campaign, in one Organization. */
export interface UnsubscribeTarget {
  readonly organizationId: OrganizationId;
  readonly campaignId: CampaignId;
  readonly contactId: ContactId;
}

/** What the unsubscribe page shows a Contact who opened their link. */
export interface Unsubscription {
  readonly organizationName: string;
  readonly email: string;
  /** The Campaign's Lists the Contact has a Subscription to; a recipient never sees the others' names. */
  readonly listNames: readonly string[];
  /**
   * True when the Contact was matched only via a Segment (no explicit targeted
   * List subscription for this Campaign), so clicking Unsubscribe records an
   * Organization-wide Opt-out.
   */
  readonly optOutOnUnsubscribe: boolean;
  readonly subscribed: boolean;
  readonly optedOut: boolean;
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
    /** Unsubscribes the Contact from every List the Campaign targeted. */
    readonly unsubscribe: (
      campaignId: CampaignId,
      contactId: ContactId,
      options?: UnsubscribeWriteOptions
    ) => Effect.Effect<void, never, CurrentOrganizationTag>;
    /** Records the Contact's Opt-out, if they haven't one already, and attributes the unsubscribe to `campaignId` when coming from a Campaign's link. */
    readonly optOut: (
      contactId: ContactId,
      campaignId?: CampaignId,
      options?: UnsubscribeWriteOptions
    ) => Effect.Effect<void, never, CurrentOrganizationTag>;
  }
>()("@repo/core/Unsubscribes") {}

const Target = Schema.Tuple([
  OrganizationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/** The URL of a Contact's unsubscribe page, which their mail app also posts to for one-click unsubscribe. */
export const unsubscribeUrl = (target: UnsubscribeTarget) =>
  Effect.gen(function* unsubscribeLink() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicPagesUrl;

    const token = yield* tokens.sign(
      "unsubscribe",
      [target.organizationId, target.campaignId, target.contactId].join(".")
    );

    return `${origin}/unsubscribe?token=${token}`;
  });

/** The headers that let a mail app offer its own one-click unsubscribe (RFC 8058). */
export const unsubscribeHeaders = (url: string) => ({
  "List-Unsubscribe": `<${url}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

const targetOf = (token: string) =>
  Effect.gen(function* target() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("unsubscribe", token);

    const [organizationId, campaignId, contactId] = yield* decodeTarget(
      payload.split(".")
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

    const unsubscription = yield* unsubscribes
      .unsubscriptionOf(target.campaignId, target.contactId)
      .pipe(inOrganizationOf(target));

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

/** Unsubscribes the link's Contact from every List its Campaign targeted. */
export const unsubscribe = (
  token: string,
  options?: {
    readonly oneClick?: boolean;
    readonly proof?: ConsentProof;
  }
) =>
  Effect.gen(function* unsubscribeFromCampaign() {
    const target = yield* targetOf(token);
    const unsubscribes = yield* Unsubscribes;

    yield* foundFor(target);
    yield* unsubscribes
      .unsubscribe(target.campaignId, target.contactId, {
        proof: options?.proof ?? EMPTY_CONSENT_PROOF,
        source: options?.oneClick ? "one-click" : "unsubscribe-link",
      })
      .pipe(inOrganizationOf(target));
  });

/** Records an Opt-out for the link's Contact: no more Campaigns from the Organization. */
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

    yield* foundFor(target);
    yield* unsubscribes
      .optOut(target.contactId, target.campaignId, {
        proof: options?.proof ?? EMPTY_CONSENT_PROOF,
        source: options?.oneClick ? "one-click" : "unsubscribe-link",
      })
      .pipe(inOrganizationOf(target));
  });
