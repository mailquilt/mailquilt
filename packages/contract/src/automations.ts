import {
  Automation,
  AutomationDraftSchema,
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationRunPage,
  AutomationRunStatusSchema,
  AutomationRunStep,
  AutomationSimulationRequest,
  AutomationSimulationResult,
  AutomationStepCount,
  AutomationSummary,
  AutomationTestSendRequest,
  AutomationVersionIdSchema,
  ClonedAutomationResult,
  CloneToOrganizationRequest,
  ContactSearch,
  StepIdSchema,
  TestEmailSent,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  AutomationArchivedError,
  AutomationInvalidDefinitionError,
  AutomationNotActiveError,
  AutomationNotDraftError,
  AutomationNotFoundError,
  AutomationNotPausedError,
  AutomationNotPublishableError,
  AutomationRunNotFoundError,
  AutomationVersionNotFoundError,
  BillingAccountReadOnlyError,
  ContactFieldNotFoundError,
  ContactNotFoundError,
  CrossOrganizationCloneNotAllowedError,
  DnsLookupFailedError,
  InsufficientRoleError,
  InsufficientScopeError,
  ListNotFoundError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  PostalAddressRequiredError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  SendFailedError,
  SendingDomainNotReadyError,
  SendingDomainRequiredError,
  SignInRequiredError,
  StorageUnavailableError,
  TagNotFoundError,
  TrackingDomainRequiredError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

const automationParams = {
  ...organizationParams,
  automationId: AutomationIdSchema,
};

const automationRunParams = {
  ...automationParams,
  runId: AutomationRunIdSchema,
};

const AutomationRunsQuery = Schema.Struct({
  after: Schema.optionalKey(AutomationRunIdSchema),
  before: Schema.optionalKey(AutomationRunIdSchema),
  email: Schema.optionalKey(ContactSearch),
  status: Schema.optionalKey(AutomationRunStatusSchema),
  stepId: Schema.optionalKey(StepIdSchema),
  versionId: Schema.optionalKey(AutomationVersionIdSchema),
}).check(singleCursorFilter);

const StepCountsQuery = Schema.Struct({
  versionId: Schema.optionalKey(AutomationVersionIdSchema),
});

/**
 * Core Automations (`aut_…`, `auv_…`, `aur_…`): acyclic immutable versioned
 * multi-step flows executing on Postgres and `pg-boss` (ADR 0026).
 */
export class AutomationsApi extends HttpApiGroup.make("automations")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/automations", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: Schema.Array(AutomationSummary),
    })
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/automations",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AutomationInvalidDefinitionError,
          ListNotFoundError,
          TagNotFoundError,
          ContactFieldNotFoundError,
          ProviderConnectionNotFoundError,
        ],
        params: organizationParams,
        payload: AutomationDraftSchema,
        success: Automation.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/automations/:automationId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          AutomationNotFoundError,
        ],
        params: automationParams,
        success: Automation,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/automations/:automationId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationArchivedError,
          AutomationInvalidDefinitionError,
          ListNotFoundError,
          TagNotFoundError,
          ContactFieldNotFoundError,
          ProviderConnectionNotFoundError,
        ],
        params: automationParams,
        payload: AutomationDraftSchema,
        success: Automation,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/automations/:automationId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationNotDraftError,
        ],
        params: automationParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "publish",
      "/organizations/:organizationId/automations/:automationId/publish",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationArchivedError,
          AutomationInvalidDefinitionError,
          AutomationNotPublishableError,
          PostalAddressRequiredError,
          TrackingDomainRequiredError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          ListNotFoundError,
          TagNotFoundError,
          ContactFieldNotFoundError,
          ProviderConnectionNotFoundError,
        ],
        params: automationParams,
        success: Automation,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "pause",
      "/organizations/:organizationId/automations/:automationId/pause",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationArchivedError,
          AutomationNotActiveError,
        ],
        params: automationParams,
        success: Automation,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "resume",
      "/organizations/:organizationId/automations/:automationId/resume",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationArchivedError,
          AutomationNotPausedError,
        ],
        params: automationParams,
        success: Automation,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "archive",
      "/organizations/:organizationId/automations/:automationId/archive",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          AutomationNotFoundError,
        ],
        params: automationParams,
        success: Automation,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listRuns",
      "/organizations/:organizationId/automations/:automationId/runs",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          AutomationNotFoundError,
        ],
        params: automationParams,
        query: AutomationRunsQuery,
        success: AutomationRunPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getRunSteps",
      "/organizations/:organizationId/automations/:automationId/runs/:runId/steps",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationRunNotFoundError,
        ],
        params: automationRunParams,
        success: Schema.Array(AutomationRunStep),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getStepCounts",
      "/organizations/:organizationId/automations/:automationId/step-counts",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationVersionNotFoundError,
        ],
        params: automationParams,
        query: StepCountsQuery,
        success: Schema.Array(AutomationStepCount),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "testSend",
      "/organizations/:organizationId/automations/:automationId/test-send",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          BillingAccountReadOnlyError,
          InsufficientScopeError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationInvalidDefinitionError,
          ProviderConnectionNotFoundError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          SendFailedError,
        ],
        params: automationParams,
        payload: AutomationTestSendRequest,
        success: TestEmailSent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "simulate",
      "/organizations/:organizationId/automations/:automationId/simulate",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationVersionNotFoundError,
          ContactNotFoundError,
        ],
        params: automationParams,
        payload: AutomationSimulationRequest,
        success: AutomationSimulationResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "clone",
      "/organizations/:organizationId/automations/:automationId/clone",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          CrossOrganizationCloneNotAllowedError,
          RateLimitedError,
          AutomationNotFoundError,
          AutomationInvalidDefinitionError,
          ListNotFoundError,
          TagNotFoundError,
          ContactFieldNotFoundError,
          ProviderConnectionNotFoundError,
          StorageUnavailableError,
        ],
        params: automationParams,
        payload: CloneToOrganizationRequest,
        success: ClonedAutomationResult.pipe(HttpApiSchema.status(201)),
      }
    )
  ) {}
