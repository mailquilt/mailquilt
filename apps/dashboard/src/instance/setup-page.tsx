import { Banner, Button, Checkbox } from "@cloudflare/kumo";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useId, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import {
  PASSWORD_COMPROMISED_MESSAGE,
  UNREACHABLE_MESSAGE,
} from "../auth/auth-client.ts";
import { NewAccountForm } from "../auth/new-account-form.tsx";
import { TurnstileWidget } from "../auth/turnstile-widget.tsx";
import { WarningIcon } from "../icons/icons.tsx";
import { AuthHeading } from "../layout/auth-layout.tsx";
import { Redirect } from "../layout/redirect.tsx";
import { useMarkSetUp, useSetUpInstance } from "./instance-api.ts";
import { useInstanceStatusOfGate } from "./setup-gate.tsx";
import { TelemetryDocsLink } from "./telemetry-docs-link.tsx";

/**
 * First-run setup, for whoever reaches a fresh install first: it makes the
 * instance admin, signs them in and takes them to Instance settings to
 * choose where account emails go out. If someone else finished first, it
 * says so and offers sign-in. If the sign-in after setup fails, it sends
 * them to sign in themselves. Once setup has run, anyone arriving here is
 * sent to sign in.
 */
export const SetupPage = () => {
  const setUp = useSetUpInstance();
  const markSetUp = useMarkSetUp();
  const navigate = useNavigate();
  const status = useInstanceStatusOfGate();

  const [telemetryEnabled, setTelemetryEnabled] = useState(true);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const telemetryDescId = useId();

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  // WARNING: only before a try; afterwards this page leads the way itself, and a redirect here would cut in front of it.
  if (status.setUp && setUp.isIdle) {
    return <Redirect replace to="/sign-in" />;
  }

  const taken = isApiErrorTag(setUp.error, "SetupClosed");

  const problem =
    setUp.isError && !taken
      ? matchApiError(setUp.error, {
          fallback: UNREACHABLE_MESSAGE,
          overrides: {
            PasswordCompromised: PASSWORD_COMPROMISED_MESSAGE,
          },
        })
      : null;

  const goToSignIn = async ({ justSetUp }: { justSetUp: boolean }) => {
    await markSetUp();
    await navigate({ replace: true, state: { justSetUp }, to: "/sign-in" });
  };

  return (
    <>
      <AuthHeading description="You’re the first one here. The account you make now runs this Mailquilt: its settings, the server its own emails go through, and who can sign up.">
        Set up this Mailquilt
      </AuthHeading>
      {taken ? (
        <div className="flex flex-col gap-5">
          <Banner
            description="If it was you in another tab, sign in. Otherwise, ask the person who deployed this Mailquilt."
            icon={<WarningIcon />}
            role="alert"
            title="Someone else just finished setup."
            variant="alert"
          />
          <Button
            className="w-full justify-center max-sm:h-11"
            onClick={() => goToSignIn({ justSetUp: false })}
            variant="primary"
          >
            Sign in
          </Button>
        </div>
      ) : (
        <>
          <NewAccountForm
            afterFields={
              <>
                {status.hosted ? null : (
                  <div className="flex flex-col gap-1.5 pt-1">
                    <Checkbox
                      aria-describedby={telemetryDescId}
                      checked={telemetryEnabled}
                      label="Send anonymous usage telemetry"
                      onCheckedChange={setTelemetryEnabled}
                    />
                    <p className="pl-6 text-sm leading-5 text-pretty text-kumo-subtle">
                      <span id={telemetryDescId}>
                        Server-side counts, feature usage, and provider types—no
                        emails, domains, or message content. Change anytime in
                        Instance settings.
                      </span>{" "}
                      <TelemetryDocsLink />
                    </p>
                  </div>
                )}
                <TurnstileWidget
                  error={turnstileError}
                  onToken={handleToken}
                  resetSignal={resetSignal}
                  siteKey={status.turnstileSiteKey}
                />
              </>
            }
            busy={setUp.isPending}
            busyLabel="Creating admin account…"
            onSubmit={(account) => {
              if (status.turnstileSiteKey && !turnstileToken) {
                setTurnstileError(
                  "Complete the verification challenge and try again."
                );

                return;
              }

              setUp.mutate(
                {
                  ...account,
                  telemetryEnabled: status.hosted
                    ? undefined
                    : telemetryEnabled,
                  turnstileToken,
                },
                {
                  onError: () => {
                    if (status.turnstileSiteKey) {
                      setResetSignal((count) => count + 1);
                    }
                  },
                  onSuccess: async (outcome) => {
                    if (outcome === "set up") {
                      return goToSignIn({ justSetUp: true });
                    }

                    await markSetUp();
                    await navigate({
                      state: { justSetUp: true },
                      to: "/instance",
                    });
                  },
                }
              );
            }}
            problem={problem}
            submitLabel="Create admin account"
          />
          <p className="mt-5 text-base text-pretty text-kumo-subtle">
            Whoever finishes setup first becomes the admin, so finish it now.
          </p>
        </>
      )}
    </>
  );
};
