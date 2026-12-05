import { confirmationPage, confirmSubscription } from "@repo/core";
import { Cause, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";

import { htmlPage, seeOther, tokenParam } from "../public-pages/responses.ts";
import {
  brokenConfirmationLinkPage,
  confirmedPage,
  confirmSubscriptionPage,
  failedConfirmationPage,
  unsubscribedConfirmationPage,
} from "./pages.ts";

const pathOf = (token: string) => `/confirm?token=${encodeURIComponent(token)}`;

const URL_CREDENTIALS_PATTERN =
  /(?<scheme>[a-z][a-z0-9+.-]*:\/\/)(?:[^/\s@]+)@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/giu;

const API_KEY_PATTERN = /\bmq_[A-Za-z0-9_-]+/gu;

const AWS_CREDENTIAL_PATTERN = /\bCredential=[^\s,/"]+/giu;

const TOKEN_QUERY_PATTERN = /(?<param>[?&]token=)[^&\s"']+/giu;

const EMAIL_ADDRESS_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;

const scrubLogText = (text: string) =>
  text
    .replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@")
    .replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]")
    .replaceAll(API_KEY_PATTERN, "[redacted]")
    .replaceAll(AWS_CREDENTIAL_PATTERN, "Credential=[redacted]")
    .replaceAll(TOKEN_QUERY_PATTERN, "$<param>[redacted]")
    .replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A confirmation link failed",
    scrubLogText(Cause.pretty(cause))
  );

const showPage = Effect.gen(function* showConfirmationPage() {
  const token = yield* tokenParam;

  return yield* confirmationPage(token).pipe(
    Effect.map((confirmation) => {
      if (confirmation.status === "subscribed") {
        return htmlPage(confirmedPage(confirmation));
      }

      if (confirmation.status === "unsubscribed") {
        return htmlPage(unsubscribedConfirmationPage(confirmation));
      }

      return htmlPage(confirmSubscriptionPage(confirmation, pathOf(token)));
    }),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(htmlPage(brokenConfirmationLinkPage(), 404))
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(htmlPage(failedConfirmationPage("load", pathOf(token)), 500))
      )
    )
  );
});

const confirm = Effect.gen(function* submitConfirmation() {
  const token = yield* tokenParam;

  return yield* confirmSubscription(token).pipe(
    Effect.as(seeOther(pathOf(token))),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(htmlPage(brokenConfirmationLinkPage(), 404))
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          htmlPage(failedConfirmationPage("confirm", pathOf(token)), 500)
        )
      )
    )
  );
});

/**
 * The double opt-in confirmation page a confirmation email links to, and the
 * post its button makes. Opening the link changes nothing, so a mail scanner
 * that opens links confirms nobody. The token in the query string is the only
 * credential (ADR 0016), expiring after 7 days.
 */
export const ConfirmRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/confirm", showPage),
  HttpRouter.add("POST", "/confirm", confirm)
);
