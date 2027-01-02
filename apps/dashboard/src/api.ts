import { MailquiltApi } from "@repo/contract";
import type { QueryClient, Updater } from "@tanstack/react-query";
import { Effect, Layer, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";

type FetchInitWithDuplex = RequestInit & { readonly duplex?: string };

// WARNING: Chromium rejects ReadableStream fetch bodies over HTTP/1.1 with ERR_ALPN_NEGOTIATION_FAILED, and Safari/Firefox do not support them; materialize bounded upload streams to Uint8Array before handing them to fetch.
const browserFetchImpl = async (
  input: RequestInfo | URL,
  init?: RequestInit
) => {
  if (init?.body instanceof ReadableStream) {
    const buffer = await new Response(init.body).arrayBuffer();
    const { body: _body, duplex: _duplex, ...rest }: FetchInitWithDuplex = init;

    return globalThis.fetch(input, {
      ...rest,
      body: new Uint8Array(buffer),
    });
  }

  return globalThis.fetch(input, init);
};

const browserFetch: typeof globalThis.fetch = Object.assign(
  browserFetchImpl,
  globalThis.fetch
);

const BrowserFetchLayer = Layer.provide(
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, browserFetch)
);

const makeApiClient = HttpApiClient.make(MailquiltApi).pipe(
  Effect.provide(BrowserFetchLayer)
);

type ApiClient = Effect.Success<typeof makeApiClient>;

let cachedApiClient: ApiClient | undefined;

const getApiClient = () => {
  cachedApiClient ??= Effect.runSync(makeApiClient);

  return cachedApiClient;
};

/**
 * Runs one call of the typed client generated from `contract`, as a promise
 * for TanStack Query. The client has no base URL, so it calls the origin that
 * served the dashboard. A failure rejects with the endpoint's typed error, and
 * aborting the query interrupts the request.
 */
export const callApi = <A, E>(
  call: (client: ApiClient) => Effect.Effect<A, E>,
  signal?: AbortSignal
) => Effect.runPromise(call(getApiClient()), { signal });

const RETRIES = 3;

export const TERMINAL_CLIENT_ERROR_TAGS = new Set([
  "AbTestAudienceTooSmall",
  "AbTestClickTrackingRequired",
  "AccountAlreadyExists",
  "AddressBlocked",
  "AiWritingNotConfigured",
  "AiWritingUrlBlocked",
  "ApiKeyNotFound",
  "ArchiveSlugRequired",
  "ArchiveSlugTaken",
  "AutomationArchived",
  "AutomationInvalidDefinition",
  "AutomationNotActive",
  "AutomationNotDraft",
  "AutomationNotFound",
  "AutomationNotPaused",
  "AutomationNotPublishable",
  "AutomationRunNotFound",
  "AutomationVersionNotFound",
  "BadRequest",
  "BadRequestProblem",
  "BillingAccountNotFound",
  "BillingAccountReadOnly",
  "BillingPlanChangeNotAllowed",
  "CampaignAbLocaleConflict",
  "CampaignAbVariantNotFound",
  "CampaignAbWinnerAlreadySelected",
  "CampaignAudienceRequired",
  "CampaignNotAbTest",
  "CampaignNotDraft",
  "CampaignNotFound",
  "CampaignNotSending",
  "CampaignRevisionConflict",
  "CampaignSenderRequired",
  "CaptchaFailed",
  "Conflict",
  "ContactAlreadyExists",
  "ContactFieldAlreadyExists",
  "ContactFieldLimitReached",
  "ContactFieldNotFound",
  "ContactImportNotFound",
  "ContactImportNotStartable",
  "ContactNotFound",
  "ContactTagLimitReached",
  "ContentBlockLimitReached",
  "ContentBlockNotFound",
  "CredentialsRequired",
  "CrossOrganizationCloneNotAllowed",
  "DomainConnectStateInvalid",
  "DomainConnectUnavailable",
  "FailedJobNotRetryable",
  "Forbidden",
  "Gone",
  "HighVolumeVerificationRequired",
  "HttpApiPayloadTooLarge",
  "ImageNotFound",
  "IncomingWebhookMappingRequired",
  "IncomingWebhookNotFound",
  "InstanceAdminRequired",
  "InsufficientRole",
  "InsufficientScope",
  "IntegrationNotFound",
  "InvalidConsentExpiry",
  "InvalidContactFieldValue",
  "InvalidContactImportMapping",
  "InvalidCsvFile",
  "InvalidGrowthAnalyticsRange",
  "InvalidImageFile",
  "InvalidIntegrationApiKey",
  "InvalidPassword",
  "InvalidSegmentDefinition",
  "InvalidTemplateContent",
  "InvitationAlreadyExists",
  "InvitationEmailMismatch",
  "InvitationNotFound",
  "LastOwnerRequired",
  "ListInUse",
  "ListNotFound",
  "LockedRegionModificationNotAllowed",
  "McpApprovalAlreadyDecided",
  "McpApprovalExpired",
  "McpApprovalNotFound",
  "McpApprovalTargetModified",
  "McpGrantNotFound",
  "McpHumanApprovalRequired",
  "McpOAuthInvalidClient",
  "McpOAuthInvalidRequest",
  "McpOAuthInvalidScope",
  "MemberAlreadyExists",
  "MemberNotFound",
  "MethodNotAllowed",
  "NoSubscribedContacts",
  "NotAcceptable",
  "NotFound",
  "OrganizationLimitReached",
  "OrganizationNotFound",
  "OrganizationSuspended",
  "OrganizationTwoFactorRequired",
  "OrganizationTransferAlreadyPending",
  "OrganizationTransferNotEligible",
  "OrganizationTransferNotFound",
  "OrganizationTransferTargetUnavailable",
  "OutboundWebhookDeliveryNotFound",
  "OutboundWebhookDeliveryNotRetryable",
  "OutboundWebhookLimitReached",
  "OutboundWebhookNotFound",
  "OutboundWebhookUrlBlocked",
  "PasswordCompromised",
  "PasswordNotSet",
  "PlanVolumeLimitReached",
  "PostalAddressRequired",
  "ProofingCommentNotFound",
  "ProofingNotAvailable",
  "ProviderConnectionNotFound",
  "ProviderWebhookDeliveryNotFound",
  "PublicShareLinkNotFound",
  "RateLimited",
  "RecentSignInRequired",
  "RecipientSuppressed",
  "ScheduleInPast",
  "SegmentInUse",
  "SegmentNotFound",
  "SendingDomainAlreadyExists",
  "SendingDomainNameTooLong",
  "SendingDomainNotFound",
  "SendingDomainNotReady",
  "SendingDomainRequired",
  "SesSetupSessionExpired",
  "SesSetupSessionNotFound",
  "SetupClosed",
  "SignInRequired",
  "SignupFormCaptchaRequired",
  "SignupFormCaptchaUnavailable",
  "SignupFormInvalidAdditionalList",
  "SignupFormInvalidField",
  "SignupFormSlugRequired",
  "SignupFormSlugTaken",
  "SubscriptionNotFound",
  "SubscriptionNotPending",
  "SubscriptionNotSubscribed",
  "SunsetBlastRadiusConfirmationRequired",
  "SunsetTagRequired",
  "SuppressionNotFound",
  "SuppressionNotRemovable",
  "SystemMailerFromEnvironment",
  "TagAlreadyExists",
  "TagInUse",
  "TagLimitReached",
  "TagNotFound",
  "TelemetryDisabledByEnvironment",
  "TemplateNotFound",
  "TemplateRevisionConflict",
  "TemplateVariablesInvalid",
  "TemplateVersionNotFound",
  "TrackingDomainRequired",
  "TrackingDomainUnavailable",
  "PublicPagesDomainMatchesTrackingDomain",
  "PublicPagesDomainRequired",
  "PublicPagesDomainUnavailable",
  "TransactionalBodyRedacted",
  "TransactionalMessageNotFailed",
  "TransactionalMessageNotFound",
  "TransactionalMessageNotScheduled",
  "TransactionalScheduleTooFar",
  "TrialExtensionNotEligible",
  "TwoFactorEnrollmentRequired",
  "TwoFactorSignInRequired",
  "Unauthorized",
  "UnprocessableEntity",
]);

const isTerminalClientStatus = (status: number | undefined) =>
  status !== undefined && status >= 400 && status < 500 && status !== 408;

const extractHttpStatus = (error: Error) => {
  if (
    Predicate.hasProperty(error, "status") &&
    Predicate.isNumber(error.status)
  ) {
    return error.status;
  }

  if (
    Predicate.hasProperty(error, "response") &&
    Predicate.isObject(error.response) &&
    Predicate.hasProperty(error.response, "status") &&
    Predicate.isNumber(error.response.status)
  ) {
    return error.response.status;
  }

  if (
    Predicate.hasProperty(error, "reason") &&
    Predicate.isObject(error.reason) &&
    Predicate.hasProperty(error.reason, "response") &&
    Predicate.isObject(error.reason.response) &&
    Predicate.hasProperty(error.reason.response, "status") &&
    Predicate.isNumber(error.reason.response.status)
  ) {
    return error.reason.response.status;
  }
};

/**
 * Whether an error is a terminal 4xx client error (400/401/403/404/409/422/429,
 * etc.) that automatic retries cannot resolve. Network failures and 5xx errors
 * return `false` so TanStack Query can retry them.
 */
export const isTerminalClientError = (error: Error) => {
  if (
    Predicate.hasProperty(error, "_tag") &&
    Predicate.isString(error._tag) &&
    TERMINAL_CLIENT_ERROR_TAGS.has(error._tag)
  ) {
    return true;
  }

  return isTerminalClientStatus(extractHttpStatus(error));
};

/**
 * Whether a failed query is asked again: up to 3 times on network or 5xx
 * failures, but never after a terminal 4xx API error (such as `SignInRequired`,
 * `InsufficientRole`, or `*NotFound`) that another try can't change.
 */
export const retryUnlessSignedOut = (failures: number, error: Error) =>
  !isTerminalClientError(error) && failures < RETRIES;

/**
 * Whether a query is loading for the first time: waiting, and never failed.
 * A page shows its loader only then. A retry after a failure keeps the
 * failure in place, so focus stays on its Try again.
 */
export const loadingFirstTime = (query: {
  readonly isPending: boolean;
  readonly errorUpdatedAt: number;
}) => query.isPending && query.errorUpdatedAt === 0;

/**
 * Whether a query has failed without real (non-placeholder) data, including
 * while a manual retry is in flight. Keeping this true across retries keeps
 * `LoadFailed` mounted with `retrying={query.isFetching}` so focus stays on
 * Try again and `keepPreviousData` pages never flash stale rows.
 */
export const failedWithoutRealData = (query: {
  readonly data: unknown;
  readonly errorUpdatedAt: number;
  readonly isError: boolean;
  readonly isPlaceholderData: boolean;
}) =>
  (query.data === undefined || query.isPlaceholderData) &&
  (query.isError || query.errorUpdatedAt > 0);

/**
 * Cancels in-flight refetches for `queryKey` before updating its cached value,
 * so an earlier response cannot overwrite a mutation's fresher result.
 */
export const updateQueryData = async <T>(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  updater: Updater<T | undefined, T | undefined>
) => {
  await queryClient.cancelQueries({ exact: true, queryKey });
  queryClient.setQueryData<T>(queryKey, updater);
};
