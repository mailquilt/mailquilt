import {
  confirmationPage,
  confirmSubscription,
  scrubLogText,
} from "@repo/core";
import { Cause, Effect, Layer } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { consentProofFromRequest } from "../client-ip.ts";
import { htmlPage, seeOther, tokenParam } from "../public-pages/responses.ts";
import {
  brokenConfirmationLinkPage,
  confirmedPage,
  confirmSubscriptionPage,
  failedConfirmationPage,
  unsubscribedConfirmationPage,
} from "./pages.ts";

const pathOf = (token: string) => `/confirm?token=${encodeURIComponent(token)}`;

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
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

  return yield* confirmSubscription(token, proof).pipe(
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
