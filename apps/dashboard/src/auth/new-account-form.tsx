import { Banner } from "@cloudflare/kumo";
import {
  EmailAddress,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  NewPassword,
  PersonName,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";

import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PasswordField } from "./password-field.tsx";

export const NewAccount = Schema.Struct({
  email: EmailAddress,
  name: PersonName,
  password: NewPassword,
});

/**
 * Name, email and a new password, checked with the API's own rules: the
 * form behind sign-up and first-run setup. `problem` is shown above the
 * fields when the last try failed.
 */
export const NewAccountForm = ({
  afterFields,
  busy,
  busyLabel,
  compact = false,
  disabled = false,
  onSubmit,
  problem,
  submitLabel,
}: {
  afterFields?: React.ReactNode;
  busy: boolean;
  /** The submit button's label while waiting, such as "Creating account…". */
  busyLabel: string;
  compact?: boolean;
  disabled?: boolean;
  onSubmit: (account: typeof NewAccount.Type) => void;
  problem: string | null;
  submitLabel: string;
}) => {
  const t = useT("homeAuth");

  const form = useForm({
    defaultValues: { email: "", name: "", password: "" },
    onSubmit: ({ value }) => {
      if (!busy && !disabled) {
        onSubmit(Schema.decodeSync(NewAccount)(value));
      }
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NewAccount) },
  });

  const gapClass = compact ? "gap-3.5" : "gap-5";

  return (
    <form
      className={`flex flex-col ${gapClass}`}
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      {problem ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={problem}
          variant="error"
        />
      ) : null}
      <fieldset
        className={`m-0 flex min-w-0 flex-col border-0 p-0 ${gapClass}`}
        disabled={busy || disabled}
      >
        <form.Field name="name">
          {(field) => (
            <FormField
              autoComplete="name"
              field={field}
              label={t("authYourNameLabel")}
              required
            />
          )}
        </form.Field>
        <form.Field name="email">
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
        <form.Field name="password">
          {(field) => (
            <PasswordField
              autoComplete="new-password"
              description={t("authPasswordHint", {
                max: MAX_PASSWORD_LENGTH,
                min: MIN_PASSWORD_LENGTH,
              })}
              field={field}
            />
          )}
        </form.Field>
        {afterFields}
      </fieldset>
      <BusyButton
        aria-disabled={disabled ? true : undefined}
        busy={busy}
        busyLabel={busyLabel}
        className="mt-1 w-full justify-center max-sm:h-11 pointer-coarse:h-11"
        type="submit"
        variant="primary"
      >
        {submitLabel}
      </BusyButton>
    </form>
  );
};
