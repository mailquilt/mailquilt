import {
  ConfirmStepUpInput,
  StepUpConfirmed,
  StepUpStatus,
} from "@repo/domain";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import {
  InvalidPasswordError,
  PasswordNotSetError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";

/**
 * Signed-in account self-service endpoints for confirming sensitive actions
 * without leaving the current page.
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
        RateLimitedError,
      ],
      payload: ConfirmStepUpInput,
      success: StepUpConfirmed,
    })
  ) {}
