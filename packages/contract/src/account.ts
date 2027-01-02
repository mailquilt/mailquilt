import {
  AccountUiLocalePreference,
  ConfirmStepUpInput,
  OnboardingEmailPreferences,
  StepUpConfirmed,
  StepUpStatus,
  UpdateAccountUiLocaleInput,
  UpdateOnboardingEmailPreferencesInput,
} from "@repo/domain";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import {
  InvalidPasswordError,
  PasswordNotSetError,
  RateLimitedError,
  SignInRequiredError,
  TwoFactorSignInRequiredError,
} from "./errors.ts";

/**
 * Signed-in account self-service endpoints for confirming sensitive actions,
 * choosing dashboard interface language, and managing hosted onboarding email
 * preferences.
 */
export class AccountApi extends HttpApiGroup.make("account")
  .add(
    HttpApiEndpoint.get("stepUpStatus", "/account/step-up", {
      error: [SignInRequiredError, RateLimitedError],
      success: StepUpStatus,
    })
  )
  .add(
    HttpApiEndpoint.post("confirmStepUp", "/account/step-up", {
      error: [
        SignInRequiredError,
        InvalidPasswordError,
        PasswordNotSetError,
        TwoFactorSignInRequiredError,
        RateLimitedError,
      ],
      payload: ConfirmStepUpInput,
      success: StepUpConfirmed,
    })
  )
  .add(
    HttpApiEndpoint.get(
      "getOnboardingEmailPreferences",
      "/account/onboarding-emails",
      {
        error: [SignInRequiredError, RateLimitedError],
        success: OnboardingEmailPreferences,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateOnboardingEmailPreferences",
      "/account/onboarding-emails",
      {
        error: [SignInRequiredError, RateLimitedError],
        payload: UpdateOnboardingEmailPreferencesInput,
        success: OnboardingEmailPreferences,
      }
    )
  )
  .add(
    HttpApiEndpoint.get("getUiLocale", "/account/ui-locale", {
      error: [SignInRequiredError, RateLimitedError],
      success: AccountUiLocalePreference,
    })
  )
  .add(
    HttpApiEndpoint.put("updateUiLocale", "/account/ui-locale", {
      error: [SignInRequiredError, RateLimitedError],
      payload: UpdateAccountUiLocaleInput,
      success: AccountUiLocalePreference,
    })
  ) {}
