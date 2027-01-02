import { Banner } from "@cloudflare/kumo";
import { EmailAddress } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useCallback, useState } from "react";

import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CaptchaWidget } from "./captcha-widget.tsx";
import {
  useSendVerificationLink,
  verificationLinkErrorMessage,
} from "./send-verification-link.ts";

const LinkRequest = Schema.Struct({ email: EmailAddress });

/** Asks for the address and sends a fresh verification link to it. */
export const SendLinkForm = ({
  captchaProvider = "turnstile",
  onSent,
  turnstileSiteKey,
}: {
  readonly captchaProvider?: "turnstile" | "hcaptcha" | undefined;
  readonly onSent: (email: string) => void;
  readonly turnstileSiteKey?: string | null | undefined;
}) => {
  const t = useT("homeAuth");
  const send = useSendVerificationLink({ onSent });
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);

    if (token !== null) {
      setTurnstileError(null);
    }
  }, []);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    setResetSignal((count) => count + 1);
  }, []);

  const form = useForm({
    defaultValues: { email: "" },
    onSubmit: ({ value }) => {
      if (send.isPending) {
        return;
      }

      if (turnstileSiteKey && !turnstileToken) {
        setTurnstileError(t("authCaptchaRequired"));

        return;
      }

      send.mutate(
        { email: value.email, token: turnstileToken },
        {
          onError: () => {
            if (turnstileSiteKey) {
              resetTurnstile();
            }
          },
          onSuccess: () => {
            if (turnstileSiteKey) {
              resetTurnstile();
            }
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(LinkRequest) },
  });

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        listeners={{
          onChange: () => {
            if (send.isError) {
              send.reset();
            }
          },
        }}
        name="email"
      >
        {(field) => (
          <FormField
            autoComplete="email"
            field={field}
            label={t("authEmailLabel")}
            required
            type="email"
          />
        )}
      </form.Field>
      {send.isError ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={verificationLinkErrorMessage(send.error, t)}
          variant="error"
        />
      ) : null}
      <CaptchaWidget
        error={turnstileError}
        onToken={handleToken}
        provider={captchaProvider}
        resetSignal={resetSignal}
        siteKey={turnstileSiteKey}
      />
      <BusyButton
        busy={send.isPending}
        busyLabel={t("authSendingBusy")}
        className="w-full justify-center max-sm:h-11 pointer-coarse:h-11"
        type="submit"
        variant="primary"
      >
        {t("authSendVerificationLinkButton")}
      </BusyButton>
    </form>
  );
};
