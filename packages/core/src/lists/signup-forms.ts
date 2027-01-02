import type {
  AddressCheckSettings,
  AddressFlag,
  ConsentProof,
  ConsentUtm,
  ContactFieldType,
  ContactId,
  ListId,
  ListNotFound,
  OrganizationId,
  RecipientLocale,
  SignupFormChallenge,
  SignupFormEmbedAdditionalList,
  SignupFormEmbedField,
  SignupFormFieldConfig,
  SignupFormInvalidAdditionalList,
  SignupFormInvalidField,
  SignupFormSlugTaken,
  SignupFormSpamProtection,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  CaptchaFailed,
  ContactEmail,
  isValidIsoDate,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  normalizeConsentIp,
  normalizeConsentUtm,
  normalizeRecipientLocale,
  RateLimited,
  scrubConsentUserAgent,
  SignupForm,
  SignupFormCaptchaRequired,
  SignupFormCaptchaUnavailable,
  signupFormEmbedHtml,
  SignupFormSlugRequired,
  suggestEmailTypo,
} from "@repo/domain";
import type { DateTime } from "effect";
import { Context, Duration, Effect, Option, Schema } from "effect";

import { Captcha, HONEYPOT_FIELD_NAME } from "../account/captcha.ts";
import { checkContactEmail } from "../address-checks/address-checks.ts";
import { emitAutomationTrigger } from "../automations/automation-triggers.ts";
import { isOrganizationIdBillingReadOnly } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import {
  captureTelemetry,
  whenTelemetryEnabled,
} from "../observability/telemetry-port.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import { currentOrganizationPublicPagesOrigin } from "../organizations/public-pages-domain.ts";
import { enqueueOutboundWebhookEvent } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import {
  ALTCHA_CHALLENGE_RATE_LIMIT,
  ALTCHA_FIELD_NAME,
  createAltchaChallenge,
  SIGNUP_ALTCHA_SCRIPT_PATH,
  verifyAltchaPayload,
} from "../security/altcha.ts";
import type { RateLimitRule } from "../security/rate-limiter.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import {
  newConfirmationClaimId,
  SendConfirmationEmail,
  VerifySignupAddress,
} from "./list-jobs.ts";
import {
  InvalidSignupEmail,
  InvalidSignupFields,
  SignupEmailTypo,
  SignupFormNotFound,
} from "./signup-errors.ts";
import type { SignupFieldErrorKind } from "./signup-errors.ts";
import { SignupPageCache } from "./signup-page-cache.ts";

const SIGNUP_FORM_RATE_LIMIT: RateLimitRule = {
  max: 10,
  window: Duration.minutes(1),
};

const decodeEmail = Schema.decodeUnknownEffect(ContactEmail);

/** Saved signup form settings for a List in Postgres. */
export interface SavedSignupForm {
  readonly additionalListIds: readonly ListId[];
  readonly buttonLabel: string;
  readonly captureUtm: boolean;
  readonly consentText: string | null;
  readonly description: string | null;
  readonly enabled: boolean;
  readonly fields: readonly SignupFormFieldConfig[];
  readonly heading: string | null;
  readonly listId: ListId;
  readonly redirectUrl: string | null;
  readonly resolvedAdditionalLists: readonly SignupFormEmbedAdditionalList[];
  readonly resolvedFields: readonly SignupFormEmbedField[];
  readonly showTrackingOptIn: boolean;
  readonly slug: string | null;
  readonly spamProtection: SignupFormSpamProtection;
  readonly successMessage: string | null;
}

/** What a member sends when saving a List's signup form settings. */
export interface SignupFormChanges {
  readonly additionalListIds?: readonly ListId[] | undefined;
  readonly buttonLabel?: string | undefined;
  readonly captureUtm?: boolean | undefined;
  readonly consentText?: string | null | undefined;
  readonly description?: string | null | undefined;
  readonly enabled: boolean;
  readonly fields?: readonly SignupFormFieldConfig[] | undefined;
  readonly heading?: string | null | undefined;
  readonly redirectUrl?: string | null | undefined;
  readonly showTrackingOptIn?: boolean | undefined;
  readonly slug: string | null;
  readonly spamProtection?: SignupFormSpamProtection | undefined;
  readonly successMessage?: string | null | undefined;
}

/** One resolved custom field rendered on a public hosted signup page. */
export interface PublicSignupFormField {
  readonly fieldKey: string;
  readonly label: string;
  readonly required: boolean;
  readonly type: ContactFieldType;
}

/** One resolved additional List checkbox rendered on a public hosted signup page. */
export interface PublicSignupFormAdditionalList {
  readonly doubleOptIn: boolean;
  readonly id: ListId;
  readonly name: string;
}

/** Public view of a published signup page, loaded by slug without a session. */
export interface PublicSignupForm {
  readonly additionalLists?:
    | readonly PublicSignupFormAdditionalList[]
    | undefined;
  readonly addressCheckSettings: AddressCheckSettings;
  readonly buttonLabel: string;
  readonly captureUtm?: boolean | undefined;
  readonly consentText?: string | null | undefined;
  readonly description: string | null;
  readonly doubleOptIn: boolean;
  readonly fields?: readonly PublicSignupFormField[] | undefined;
  readonly heading: string | null;
  readonly listId: ListId;
  readonly listName: string;
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly recipientLocale?: RecipientLocale | undefined;
  readonly redirectUrl?: string | null | undefined;
  readonly showTrackingOptIn?: boolean | undefined;
  readonly slug: string;
  readonly spamProtection?: SignupFormSpamProtection | undefined;
  readonly successMessage: string | null;
}

/** A pending Subscription created by a double opt-in signup form submission. */
export interface PendingSignupSubscription {
  readonly organizationId: OrganizationId;
  readonly listId: ListId;
  readonly contactId: ContactId;
}

/** A Contact accepted by a public signup form that needs async third-party verification. */
export interface SignupAddressVerificationJob {
  readonly contactId: ContactId;
  readonly organizationId: OrganizationId;
}

/** Result of submitting a public signup form. */
export interface SignupSubmissionResult {
  readonly doubleOptIn: boolean;
  readonly redirectUrl: string | null;
  readonly slug: string;
}

/** Post-commit Contact creation and custom-field write activity from a signup submission. */
interface SignupContactActivity {
  readonly contactId: ContactId;
  readonly created: boolean;
  readonly email: string;
  readonly listIds: readonly ListId[];
  readonly organizationId: OrganizationId;
  readonly writtenFields: readonly {
    readonly key: string;
    readonly value: TypedContactFieldValue;
  }[];
}

/** Validated custom field values & additional list selections passed to `SignupForms.subscribe`. */
export interface SignupSubscribeExtras {
  readonly customFields?:
    | Readonly<Record<string, TypedContactFieldValue>>
    | undefined;
  readonly expectedListId?: ListId | undefined;
  readonly expectedOrganizationId?: OrganizationId | undefined;
  readonly locale?: RecipientLocale | undefined;
  readonly onContactActivity?:
    | ((activity: SignupContactActivity) => Effect.Effect<void>)
    | undefined;
  readonly selectedAdditionalListIds?: readonly ListId[] | undefined;
  readonly trackingOptIn?: boolean | undefined;
}

/** Inputs to submit a public signup form. */
export interface SubmitSignupFormInput {
  readonly additionalListIds?: readonly string[] | undefined;
  readonly altchaPayload?: string | undefined;
  readonly captchaToken: string;
  readonly customFieldValues?: Readonly<Record<string, string>> | undefined;
  readonly email: string;
  readonly expectedOrganizationId?: OrganizationId | undefined;
  readonly hcaptchaToken?: string | undefined;
  readonly honeypot: string;
  readonly keepEmail?: string | undefined;
  readonly locale?: string | undefined;
  readonly remoteIp: string | null;
  readonly slug: string;
  readonly trackingOptIn?: boolean | undefined;
  readonly userAgent?: string | null | undefined;
  readonly utm?:
    | {
        readonly campaign?: string | null | undefined;
        readonly content?: string | null | undefined;
        readonly medium?: string | null | undefined;
        readonly referrer?: string | null | undefined;
        readonly source?: string | null | undefined;
        readonly term?: string | null | undefined;
      }
    | undefined;
}

/**
 * Port: manages a List's signup form settings (tenant-scoped) and handles
 * public signup page lookups and submissions (unauthenticated, scoped to
 * Lists whose signup form a member explicitly enabled).
 */
export class SignupForms extends Context.Service<
  SignupForms,
  {
    /** Reads one List's signup form settings. */
    readonly get: (
      listId: ListId
    ) => Effect.Effect<SavedSignupForm, ListNotFound, CurrentOrganization>;
    /** Updates one List's signup form settings. */
    readonly update: (
      listId: ListId,
      changes: SignupFormChanges
    ) => Effect.Effect<
      SavedSignupForm,
      | ListNotFound
      | SignupFormSlugTaken
      | SignupFormInvalidField
      | SignupFormInvalidAdditionalList,
      CurrentOrganization
    >;
    /** Loads an enabled signup page by slug (case-insensitive), or `None` if absent/disabled. */
    readonly findPublishedBySlug: (
      slug: string
    ) => Effect.Effect<Option.Option<PublicSignupForm>>;
    /**
     * Atomically records a verified ALTCHA challenge hash so it cannot be
     * replayed before expiry. Returns `true` if newly consumed, `false` if
     * already used.
     */
    readonly consumeAltchaChallenge?: (
      challengeHash: string,
      expiresAt: DateTime.Utc
    ) => Effect.Effect<boolean>;
    /**
     * Records a public signup submission inside one transaction. Returns `None`
     * when the slug doesn't match an enabled signup form. Skips Suppressed
     * addresses, opted-out Contacts, and Contacts that already have any
     * Subscription to the List without revealing their state. Calls `onPending`
     * inside the same transaction when a new `pending` Subscription is created.
     */
    readonly subscribe: (
      slug: string,
      email: string,
      addressFlags: readonly AddressFlag[],
      onPending: (pending: PendingSignupSubscription) => Effect.Effect<void>,
      proof?: ConsentProof,
      onVerifyAddress?: (
        job: SignupAddressVerificationJob
      ) => Effect.Effect<void>,
      onSubscribed?: (
        subscribed: PendingSignupSubscription
      ) => Effect.Effect<void>,
      extras?: SignupSubscribeExtras
    ) => Effect.Effect<Option.Option<SignupSubmissionResult>>;
  }
>()("@repo/core/SignupForms") {}

type CaptchaSummary = Pick<
  typeof Captcha.Service,
  "authProvider" | "challenge" | "siteKeys"
>;

const resolveEmbedChallenge = (
  saved: SavedSignupForm,
  origin: string,
  hostedUrl: string | null,
  captcha: CaptchaSummary,
  hosted: boolean
) => {
  if (saved.spamProtection === "altcha" && hostedUrl !== null) {
    return {
      challengeUrl: `${hostedUrl}/challenge`,
      fieldName: ALTCHA_FIELD_NAME,
      kind: "altcha" as const,
      scriptUrl: `${origin}${SIGNUP_ALTCHA_SCRIPT_PATH}`,
    } satisfies SignupFormChallenge;
  }

  if (saved.spamProtection === "hcaptcha") {
    return (
      captcha.siteKeys.hcaptcha === null
        ? { kind: "unavailable", provider: "hcaptcha" }
        : { kind: "hcaptcha", siteKey: captcha.siteKeys.hcaptcha }
    ) satisfies SignupFormChallenge;
  }

  if (saved.spamProtection === "turnstile") {
    return (
      captcha.siteKeys.turnstile === null
        ? { kind: "unavailable", provider: "turnstile" }
        : { kind: "turnstile", siteKey: captcha.siteKeys.turnstile }
    ) satisfies SignupFormChallenge;
  }

  if (saved.spamProtection === "honeypot") {
    return hosted
      ? captcha.challenge
      : ({
          fieldName: HONEYPOT_FIELD_NAME,
          kind: "honeypot",
        } satisfies SignupFormChallenge);
  }

  return captcha.challenge;
};

const toDefaultCaptchaMode = (captcha: CaptchaSummary) => {
  if (captcha.challenge.kind === "turnstile") {
    return "turnstile" as const;
  }

  if (captcha.challenge.kind === "hcaptcha") {
    return "hcaptcha" as const;
  }

  return "honeypot" as const;
};

const toCaptchaMode = (
  effectiveChallenge: SignupFormChallenge,
  spamProtection: SignupFormSpamProtection
) => {
  if (effectiveChallenge.kind === "altcha") {
    return "altcha" as const;
  }

  if (effectiveChallenge.kind === "hcaptcha") {
    return "hcaptcha" as const;
  }

  if (effectiveChallenge.kind === "turnstile") {
    return "turnstile" as const;
  }

  if (spamProtection === "hcaptcha") {
    return "hcaptcha" as const;
  }

  if (spamProtection === "turnstile") {
    return "turnstile" as const;
  }

  return "honeypot" as const;
};

const toSignupForm = (
  saved: SavedSignupForm,
  origin: string,
  captcha: CaptchaSummary,
  hosted: boolean
) => {
  const hostedUrl =
    saved.slug === null
      ? null
      : `${origin}/subscribe/${encodeURIComponent(saved.slug)}`;

  const effectiveChallenge = resolveEmbedChallenge(
    saved,
    origin,
    hostedUrl,
    captcha,
    hosted
  );

  const altchaChallengeUrl =
    saved.spamProtection === "altcha" && hostedUrl !== null
      ? `${hostedUrl}/challenge`
      : null;

  const defaultCaptchaMode = toDefaultCaptchaMode(captcha);

  return new SignupForm({
    additionalListIds: saved.additionalListIds,
    altchaChallengeUrl,
    availableCaptchaProviders: {
      hcaptcha: captcha.siteKeys.hcaptcha !== null,
      turnstile: captcha.siteKeys.turnstile !== null,
    },
    buttonLabel: saved.buttonLabel,
    captchaMode: toCaptchaMode(effectiveChallenge, saved.spamProtection),
    captureUtm: saved.captureUtm,
    consentText: saved.consentText,
    defaultCaptchaMode,
    description: saved.description,
    embedHtml:
      hostedUrl === null || effectiveChallenge.kind === "unavailable"
        ? null
        : signupFormEmbedHtml({
            actionUrl: hostedUrl,
            additionalLists: saved.resolvedAdditionalLists,
            buttonLabel: saved.buttonLabel,
            challenge: effectiveChallenge,
            consentText: saved.consentText,
            fields: saved.resolvedFields,
            showTrackingOptIn: saved.showTrackingOptIn,
          }),
    enabled: saved.enabled,
    fields: saved.fields,
    heading: saved.heading,
    hosted,
    hostedUrl,
    listId: saved.listId,
    redirectUrl: saved.redirectUrl,
    showTrackingOptIn: saved.showTrackingOptIn,
    slug: saved.slug,
    spamProtection: saved.spamProtection,
    successMessage: saved.successMessage,
  });
};

const readHostedFlag = Effect.serviceOption(DeploymentMode).pipe(
  Effect.map((mode) => (Option.isSome(mode) ? mode.value.hosted : false))
);

/** Reads a List's signup form settings, hosted URL and embed snippet. */
export const getSignupForm = (listId: ListId) =>
  Effect.gen(function* readSignupForm() {
    const signupForms = yield* SignupForms;
    const origin = yield* currentOrganizationPublicPagesOrigin;
    const captcha = yield* Captcha;
    const hosted = yield* readHostedFlag;
    const saved = yield* signupForms.get(listId);

    return toSignupForm(saved, origin, captcha, hosted);
  });

const validateCaptchaSelection = (
  signupForms: typeof SignupForms.Service,
  listId: ListId,
  changes: SignupFormChanges,
  captcha: CaptchaSummary,
  hosted: boolean
) =>
  Effect.gen(function* checkCaptchaSelection() {
    const shouldLoadExisting =
      changes.spamProtection === undefined || !changes.enabled;

    const existing = shouldLoadExisting
      ? yield* signupForms.get(listId).pipe(Effect.option)
      : Option.none<SavedSignupForm>();

    const effectiveSpamProtection =
      changes.spamProtection ??
      (Option.isSome(existing) ? existing.value.spamProtection : "none");

    if (hosted && effectiveSpamProtection === "honeypot") {
      return yield* new SignupFormCaptchaRequired();
    }

    const provider =
      effectiveSpamProtection === "hcaptcha" ||
      effectiveSpamProtection === "turnstile"
        ? effectiveSpamProtection
        : null;

    if (provider === null) {
      return existing;
    }

    const keepingExistingDisabled =
      !changes.enabled &&
      Option.isSome(existing) &&
      existing.value.spamProtection === provider;

    if (!keepingExistingDisabled && captcha.siteKeys[provider] === null) {
      return yield* new SignupFormCaptchaUnavailable({ provider });
    }

    return existing;
  });

/** Saves a List's signup form settings, hosted URL and embed snippet. */
export const updateSignupForm = (listId: ListId, changes: SignupFormChanges) =>
  Effect.gen(function* saveSignupForm() {
    if (changes.enabled && changes.slug === null) {
      return yield* new SignupFormSlugRequired();
    }

    const captcha = yield* Captcha;
    const signupForms = yield* SignupForms;
    const organizationId = yield* currentOrganizationId;
    const origin = yield* currentOrganizationPublicPagesOrigin;
    const hosted = yield* readHostedFlag;

    const existingForValidation = yield* validateCaptchaSelection(
      signupForms,
      listId,
      changes,
      captcha,
      hosted
    );

    const before = yield* whenTelemetryEnabled(
      Option.isSome(existingForValidation)
        ? Effect.succeed(existingForValidation)
        : signupForms.get(listId).pipe(Effect.option)
    );

    const saved = yield* signupForms.update(listId, changes);

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);

      if (saved.slug !== null) {
        signupCache.value.invalidateSlug(saved.slug);
      }

      if (changes.slug !== null) {
        signupCache.value.invalidateSlug(changes.slug);
      }
    }

    if (
      Option.isSome(before) &&
      (Option.isNone(before.value) ||
        before.value.value.enabled !== saved.enabled)
    ) {
      yield* captureTelemetry({
        event: "signup_form_toggled",
        organizationId,
        properties: { enabled: saved.enabled },
      });
    }

    return toSignupForm(saved, origin, captcha, hosted);
  });

/** A published signup form paired with its active bot-protection challenge. */
export interface PublicSignupPage {
  readonly form: PublicSignupForm;
  readonly challenge: SignupFormChallenge;
}

const resolvePublicChallenge = (
  form: PublicSignupForm,
  captcha: CaptchaSummary,
  hosted: boolean
) => {
  if (form.spamProtection === "altcha") {
    return {
      challengeUrl: `/subscribe/${encodeURIComponent(form.slug)}/challenge`,
      fieldName: ALTCHA_FIELD_NAME,
      kind: "altcha",
    } satisfies SignupFormChallenge;
  }

  if (form.spamProtection === "hcaptcha") {
    return (
      captcha.siteKeys.hcaptcha === null
        ? { kind: "unavailable", provider: "hcaptcha" }
        : { kind: "hcaptcha", siteKey: captcha.siteKeys.hcaptcha }
    ) satisfies SignupFormChallenge;
  }

  if (form.spamProtection === "turnstile") {
    return (
      captcha.siteKeys.turnstile === null
        ? { kind: "unavailable", provider: "turnstile" }
        : { kind: "turnstile", siteKey: captcha.siteKeys.turnstile }
    ) satisfies SignupFormChallenge;
  }

  if (form.spamProtection === "honeypot") {
    return hosted
      ? captcha.challenge
      : ({
          fieldName: HONEYPOT_FIELD_NAME,
          kind: "honeypot",
        } satisfies SignupFormChallenge);
  }

  return captcha.challenge;
};

/** Loads a published signup page and its active bot-protection challenge. */
export const publicSignupPage = (slug: string) =>
  Effect.gen(function* loadPublicSignupPage() {
    const signupForms = yield* SignupForms;
    const captcha = yield* Captcha;
    const hosted = yield* readHostedFlag;
    const found = yield* signupForms.findPublishedBySlug(slug);

    if (
      Option.isNone(found) ||
      (yield* isOrganizationIdBillingReadOnly(found.value.organizationId))
    ) {
      return yield* new SignupFormNotFound();
    }

    return {
      challenge: resolvePublicChallenge(found.value, captcha, hosted),
      form: found.value,
    } satisfies PublicSignupPage;
  });

/**
 * Loads a published signup page through the bounded short-TTL `SignupPageCache`
 * (including single-flight coalescing and negative-404 caching) when mounted,
 * falling back to `publicSignupPage(slug)` otherwise.
 */
export const publicSignupPageCached = (slug: string, hostKey?: string) =>
  Effect.gen(function* loadCachedPublicSignupPage() {
    const cache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isNone(cache)) {
      return yield* publicSignupPage(slug);
    }

    const loaded = yield* cache.value.getOrLoad(
      slug,
      () =>
        publicSignupPage(slug).pipe(
          Effect.map(Option.some),
          Effect.catchTag("SignupFormNotFound", () =>
            Effect.succeed(Option.none<PublicSignupPage>())
          )
        ),
      hostKey
    );

    if (Option.isNone(loaded)) {
      return yield* new SignupFormNotFound();
    }

    return loaded.value;
  });

/**
 * Issues a rate-limited, short-lived ALTCHA v1 proof-of-work challenge for a
 * published signup form whose `spamProtection` is `"altcha"`.
 */
export const createPublicAltchaChallenge = (
  slug: string,
  remoteIp: string | null,
  options?: {
    readonly expectedOrganizationId?: OrganizationId | undefined;
    readonly hostKey?: string | undefined;
  }
) =>
  Effect.gen(function* issuePublicAltchaChallenge() {
    const rateLimiter = yield* RateLimiter;
    const ipKey = remoteIp?.trim() || "unknown";

    const decision = yield* rateLimiter.consume(
      `altcha-challenge:ip:${ipKey}`,
      ALTCHA_CHALLENGE_RATE_LIMIT
    );

    if (!decision.allowed) {
      return yield* new RateLimited({
        retryAfterSeconds: Math.max(
          1,
          Math.ceil(Duration.toSeconds(decision.retryAfter))
        ),
      });
    }

    const loaded = yield* publicSignupPageCached(slug, options?.hostKey);

    if (
      options?.expectedOrganizationId !== undefined &&
      loaded.form.organizationId !== options.expectedOrganizationId
    ) {
      return yield* new SignupFormNotFound();
    }

    if (loaded.form.spamProtection !== "altcha") {
      return yield* new SignupFormNotFound();
    }

    return yield* createAltchaChallenge();
  });

const parseSubmittedCustomFields = (
  configuredFields: readonly PublicSignupFormField[],
  rawValues: Readonly<Record<string, string>> | undefined
) => {
  const parsed: Record<string, TypedContactFieldValue> = {};
  const fieldErrors: Record<string, SignupFieldErrorKind> = {};

  for (const field of configuredFields) {
    const raw = rawValues?.[field.fieldKey] ?? "";

    if (field.type === "boolean") {
      const normalized = raw.trim().toLowerCase();

      if (normalized === "true" || normalized === "on" || normalized === "1") {
        parsed[field.fieldKey] = { type: "boolean", value: true };
      } else if (normalized === "false" || normalized === "0") {
        if (field.required) {
          fieldErrors[field.fieldKey] = "required";
        } else {
          parsed[field.fieldKey] = { type: "boolean", value: false };
        }
      } else if (field.required) {
        fieldErrors[field.fieldKey] = "required";
      }

      continue;
    }

    const trimmed = raw.replaceAll("\u0000", "").trim();

    if (trimmed === "") {
      if (field.required) {
        fieldErrors[field.fieldKey] = "required";
      }

      continue;
    }

    if (field.type === "text") {
      if (trimmed.length > MAX_CONTACT_FIELD_TEXT_LENGTH) {
        fieldErrors[field.fieldKey] = "too_long";
      } else {
        parsed[field.fieldKey] = { type: "text", value: trimmed };
      }

      continue;
    }

    if (field.type === "number") {
      const num = Number(trimmed);

      if (Number.isFinite(num)) {
        parsed[field.fieldKey] = { type: "number", value: num };
      } else {
        fieldErrors[field.fieldKey] = "invalid_number";
      }

      continue;
    }

    if (isValidIsoDate(trimmed)) {
      parsed[field.fieldKey] = { type: "date", value: trimmed };
    } else {
      fieldErrors[field.fieldKey] = "invalid_date";
    }
  }

  return { fieldErrors, parsed };
};

const verifySignupSpamCheck = (
  form: PublicSignupForm,
  input: SubmitSignupFormInput,
  hosted: boolean
) =>
  Effect.gen(function* runSpamCheck() {
    if (form.spamProtection === "altcha") {
      if (input.honeypot.trim() !== "") {
        return yield* new CaptchaFailed();
      }

      const signupForms = yield* SignupForms;

      const consumeChallenge =
        signupForms.consumeAltchaChallenge ?? (() => Effect.succeed(false));

      const altchaPassed = yield* verifyAltchaPayload(
        input.altchaPayload ?? "",
        consumeChallenge
      );

      if (!altchaPassed) {
        return yield* new CaptchaFailed();
      }

      return;
    }

    const captcha = yield* Captcha;

    if (form.spamProtection === "hcaptcha") {
      const passed = yield* captcha.verifyProvider("hcaptcha", {
        honeypot: input.honeypot,
        remoteIp: input.remoteIp,
        token: input.hcaptchaToken ?? "",
      });

      if (!passed) {
        return yield* new CaptchaFailed();
      }

      return;
    }

    if (form.spamProtection === "turnstile") {
      const passed = yield* captcha.verifyProvider("turnstile", {
        honeypot: input.honeypot,
        remoteIp: input.remoteIp,
        token: input.captchaToken,
      });

      if (!passed) {
        return yield* new CaptchaFailed();
      }

      return;
    }

    if (form.spamProtection === "honeypot" && !hosted) {
      if (input.honeypot.trim() !== "") {
        return yield* new CaptchaFailed();
      }

      return;
    }

    const token =
      captcha.authProvider === "hcaptcha"
        ? (input.hcaptchaToken ?? "")
        : input.captchaToken;

    const passed = yield* captcha.verify({
      honeypot: input.honeypot,
      remoteIp: input.remoteIp,
      token,
    });

    if (!passed) {
      return yield* new CaptchaFailed();
    }
  });

const isTrackingOptInSelected = (
  form: PublicSignupForm,
  trackingOptIn: boolean | undefined
) => form.showTrackingOptIn === true && trackingOptIn === true;

const filterSelectedAdditionalListIds = (
  form: PublicSignupForm,
  candidates: readonly string[] | undefined
) => {
  const allowedById = new Map<string, ListId>();

  for (const item of form.additionalLists ?? []) {
    allowedById.set(item.id, item.id);
  }

  const selected: ListId[] = [];
  const seen = new Set<ListId>();

  for (const candidate of candidates ?? []) {
    const matched = allowedById.get(candidate);

    if (matched !== undefined && !seen.has(matched)) {
      seen.add(matched);
      selected.push(matched);
    }
  }

  return selected;
};

const emitSignupContactActivity = (activity: SignupContactActivity) =>
  Effect.gen(function* emitActivityForSignup() {
    if (activity.created) {
      yield* enqueueOutboundWebhookEvent("contact.created", {
        contactId: activity.contactId,
        email: activity.email,
        listIds: activity.listIds,
      });
    }

    for (const field of activity.writtenFields) {
      yield* emitAutomationTrigger({
        contactId: activity.contactId,
        fieldKey: field.key,
        kind: "field_changed",
        value: field.value.value,
      });
    }
  }).pipe(
    Effect.provideService(CurrentOrganization, {
      id: activity.organizationId,
    })
  );

const loadWritablePublicSignupForm = (
  slug: string,
  expectedOrganizationId?: OrganizationId
) =>
  Effect.gen(function* loadForm() {
    const signupForms = yield* SignupForms;
    const found = yield* signupForms.findPublishedBySlug(slug);

    if (Option.isNone(found)) {
      return yield* new SignupFormNotFound();
    }

    if (
      expectedOrganizationId !== undefined &&
      found.value.organizationId !== expectedOrganizationId
    ) {
      return yield* new SignupFormNotFound();
    }

    if (yield* isOrganizationIdBillingReadOnly(found.value.organizationId)) {
      return yield* new SignupFormNotFound();
    }

    return found.value;
  });

/**
 * Handles a public signup form submission: enforces the 10/minute/IP rate
 * limit, verifies the slug is published, validates the email address, checks
 * common domain typos and configured custom fields before burning single-use
 * challenges, verifies the active spam check (self-hosted ALTCHA, Turnstile,
 * or honeypot), records immutable consent artifacts + optional UTMs, and
 * subscribes the Contact to the primary List and any checked additional Lists
 * while respecting double opt-in, Opt-outs and Suppressions.
 */
export const submitSignupForm = (
  input: SubmitSignupFormInput,
  hooks?: {
    readonly onPageLoaded?: (page: PublicSignupPage) => void;
  }
) =>
  Effect.gen(function* handleSignupSubmission() {
    const rateLimiter = yield* RateLimiter;
    const ipKey = input.remoteIp?.trim() || "unknown";

    const decision = yield* rateLimiter.consume(
      `signup-form:ip:${ipKey}`,
      SIGNUP_FORM_RATE_LIMIT
    );

    if (!decision.allowed) {
      return yield* new RateLimited({
        retryAfterSeconds: Math.max(
          1,
          Math.ceil(Duration.toSeconds(decision.retryAfter))
        ),
      });
    }

    const signupForms = yield* SignupForms;
    const captcha = yield* Captcha;
    const hosted = yield* readHostedFlag;

    const form = yield* loadWritablePublicSignupForm(
      input.slug,
      input.expectedOrganizationId
    );

    hooks?.onPageLoaded?.({
      challenge: resolvePublicChallenge(form, captcha, hosted),
      form,
    });

    const email = yield* decodeEmail(input.email).pipe(
      Effect.mapError(() => new InvalidSignupEmail())
    );

    const suggestion = suggestEmailTypo(email);

    const confirmedKeep =
      input.keepEmail !== undefined &&
      input.keepEmail.trim().toLowerCase() === email.toLowerCase();

    if (suggestion !== null && !confirmedKeep) {
      return yield* new SignupEmailTypo({ suggestion });
    }

    const { fieldErrors, parsed: customFields } = parseSubmittedCustomFields(
      form.fields ?? [],
      input.customFieldValues
    );

    if (Object.keys(fieldErrors).length > 0) {
      return yield* new InvalidSignupFields({ fieldErrors });
    }

    yield* verifySignupSpamCheck(form, input, hosted);

    const addressFlags = yield* checkContactEmail(
      email,
      form.addressCheckSettings,
      "signup"
    );

    const queue = yield* Queue;

    const utm: ConsentUtm | null =
      form.captureUtm !== false && input.utm !== undefined
        ? normalizeConsentUtm(input.utm)
        : null;

    const proof: ConsentProof = {
      ipAddress: normalizeConsentIp(input.remoteIp),
      userAgent: scrubConsentUserAgent(input.userAgent),
      utm,
    };

    const selectedAdditionalListIds = filterSelectedAdditionalListIds(
      form,
      input.additionalListIds
    );

    const subscribedTargets: PendingSignupSubscription[] = [];
    let contactActivity: SignupContactActivity | null = null;

    const normalizedLocale =
      input.locale === undefined
        ? undefined
        : (normalizeRecipientLocale(input.locale) ?? undefined);

    const result = yield* signupForms.subscribe(
      input.slug,
      email,
      addressFlags,
      (pending) =>
        Effect.gen(function* enqueueSignupConfirmation() {
          const claimId = yield* newConfirmationClaimId;

          yield* queue.enqueue([
            new SendConfirmationEmail({
              claimId,
              contactId: pending.contactId,
              listId: pending.listId,
              organizationId: pending.organizationId,
            }),
          ]);
        }),
      proof,
      (verification) =>
        queue.enqueue([
          new VerifySignupAddress({
            contactId: verification.contactId,
            organizationId: verification.organizationId,
          }),
        ]),
      (subscribed) =>
        Effect.sync(() => {
          subscribedTargets.push(subscribed);
        }),
      {
        customFields,
        expectedListId: form.listId,
        expectedOrganizationId: form.organizationId,
        locale: normalizedLocale,
        onContactActivity: (activity) =>
          Effect.sync(() => {
            contactActivity = activity;
          }),
        selectedAdditionalListIds,
        trackingOptIn: isTrackingOptInSelected(form, input.trackingOptIn),
      }
    );

    if (Option.isNone(result)) {
      return yield* new SignupFormNotFound();
    }

    if (contactActivity !== null) {
      yield* emitSignupContactActivity(contactActivity);
    }

    for (const target of subscribedTargets) {
      yield* emitAutomationTrigger({
        contactId: target.contactId,
        kind: "list_joined",
        listId: target.listId,
      }).pipe(
        Effect.provideService(CurrentOrganization, {
          id: target.organizationId,
        })
      );
    }

    return result.value;
  });
