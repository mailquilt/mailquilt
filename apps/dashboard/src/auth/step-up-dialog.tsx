import { Banner } from "@cloudflare/kumo";
import {
  MAX_PASSWORD_LENGTH,
  RECENT_SIGN_IN_WINDOW_MINUTES,
} from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PatchLoader } from "../layout/empty-state.tsx";
import { useOptionalAccount } from "../layout/session-gates.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import { OrganizationsContext } from "../organizations/organizations.tsx";
import { notifySignInRequired } from "./auth-client.ts";
import { PasswordField } from "./password-field.tsx";
import {
  signOutAndReturnErrorMessage,
  STEP_UP_SESSION_REFRESH_MESSAGE,
  useConfirmStepUp,
  useSignOutAndReturn,
  useStepUpStatus,
} from "./step-up-api.ts";

const createStepUpPasswordSchema = (t: NamespaceTranslator<"homeAuth">) =>
  Schema.Struct({
    password: Schema.String.check(
      Schema.isNonEmpty({ message: t("authStepUpPasswordRequired") }),
      Schema.isMaxLength(MAX_PASSWORD_LENGTH, {
        message: t("authStepUpPasswordMaxLength", {
          max: MAX_PASSWORD_LENGTH,
        }),
      })
    ),
  });

const resolveActionLabel = ({
  confirmPending,
  hasPassword,
  isLoading,
  signOutPending,
  t,
}: {
  readonly confirmPending: boolean;
  readonly hasPassword: boolean;
  readonly isLoading: boolean;
  readonly signOutPending: boolean;
  readonly t: NamespaceTranslator<"homeAuth">;
}) => {
  if (isLoading) {
    return;
  }

  if (signOutPending) {
    return t("authStepUpSignOutBusy");
  }

  if (hasPassword) {
    return confirmPending
      ? t("authStepUpConfirmBusy")
      : t("authStepUpConfirmAction");
  }

  return t("authStepUpSignOutAction");
};

const resolvePasswordlessCopy = (
  socialProviders: readonly ("google" | "github")[],
  targetName: string,
  twoFactorEnabled: boolean,
  t: NamespaceTranslator<"homeAuth">
) => {
  if (twoFactorEnabled) {
    return t("authStepUpPasswordlessTwoFactor", { target: targetName });
  }

  if (socialProviders.length === 1 && socialProviders[0] === "google") {
    return t("authStepUpPasswordlessGoogle", { target: targetName });
  }

  if (socialProviders.length === 1 && socialProviders[0] === "github") {
    return t("authStepUpPasswordlessGitHub", { target: targetName });
  }

  return t("authStepUpPasswordlessGeneric", { target: targetName });
};

const resolveConfirmErrorMessage = (
  error: Error,
  t: NamespaceTranslator<"homeAuth">
) => {
  if (isApiErrorTag(error, "InvalidPassword")) {
    return t("authStepUpErrorInvalidPassword");
  }

  if (isApiErrorTag(error, "RateLimited")) {
    return t("authStepUpErrorRateLimited");
  }

  if (isApiErrorTag(error, "SignInRequired")) {
    return t("authStepUpErrorSignInRequired");
  }

  if (error.message === STEP_UP_SESSION_REFRESH_MESSAGE) {
    return t("authStepUpSessionRefreshError");
  }

  return t("authStepUpErrorFallback");
};

const AccountContextRow = ({
  activeOrg,
  email,
}: {
  readonly activeOrg: Organization | null;
  readonly email: string | null;
}) => {
  const t = useT("homeAuth");

  if (email === null) {
    return null;
  }

  return (
    <div className="flex items-center gap-2 text-sm text-kumo-subtle">
      {activeOrg === null ? null : (
        <OrganizationPatch
          className="size-4.5 shrink-0"
          organizationId={activeOrg.id}
        />
      )}
      <span className="min-w-0 truncate">
        <strong className="font-medium text-kumo-strong">{email}</strong>
        {activeOrg === null
          ? null
          : t("authStepUpInOrg", { organization: activeOrg.name })}
      </span>
    </div>
  );
};

const SignOutErrorAlert = ({ error }: { readonly error: Error | null }) => {
  const t = useT("homeAuth");

  return error === null ? null : (
    <Banner
      icon={<WarningCircleIcon />}
      role="alert"
      title={signOutAndReturnErrorMessage(error, t)}
      variant="error"
    />
  );
};

const StatusErrorContent = ({
  accountRow,
  formId,
  onRetry,
  onSignOutSubmit,
  retrying,
  signOutError,
}: {
  readonly accountRow: React.ReactNode;
  readonly formId: string;
  readonly onRetry: () => void;
  readonly onSignOutSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly retrying: boolean;
  readonly signOutError: Error | null;
}) => {
  const tCommon = useT("common");
  const t = useT("homeAuth");

  return (
    <form
      className="flex flex-col gap-4"
      id={formId}
      onSubmit={onSignOutSubmit}
    >
      {accountRow}
      <Banner icon={<WarningCircleIcon />} role="alert" variant="error">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2.5">
          <p className="text-sm leading-snug">{t("authStepUpStatusError")}</p>
          <BusyButton
            busy={retrying}
            busyLabel={t("authStepUpRetryingBusy")}
            onClick={onRetry}
            size="sm"
            type="button"
            variant="secondary"
          >
            {tCommon("retry")}
          </BusyButton>
        </div>
      </Banner>
      <SignOutErrorAlert error={signOutError} />
    </form>
  );
};

const PasswordlessContent = ({
  accountRow,
  formId,
  onSignOutSubmit,
  open,
  signOutError,
  socialProviders,
  targetName,
  twoFactorEnabled,
}: {
  readonly accountRow: React.ReactNode;
  readonly formId: string;
  readonly onSignOutSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly open: boolean;
  readonly signOutError: Error | null;
  readonly socialProviders: readonly ("google" | "github")[];
  readonly targetName: string;
  readonly twoFactorEnabled: boolean;
}) => {
  const t = useT("homeAuth");
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const dialog = formRef.current?.closest<HTMLElement>(
      '[role="dialog"], [role="alertdialog"]'
    );

    const focused = document.activeElement;

    if (
      dialog &&
      (focused === null ||
        focused === document.body ||
        !dialog.contains(focused))
    ) {
      dialog.focus();
    }
  }, [open]);

  return (
    <form
      className="flex flex-col gap-4"
      id={formId}
      onSubmit={onSignOutSubmit}
      ref={formRef}
    >
      {accountRow}
      <p className="text-sm leading-relaxed text-kumo-subtle">
        {resolvePasswordlessCopy(
          socialProviders,
          targetName,
          twoFactorEnabled,
          t
        )}
      </p>
      <SignOutErrorAlert error={signOutError} />
    </form>
  );
};

const PasswordContent = ({
  accountRow,
  confirmError,
  formId,
  isBusy,
  onConfirm,
  onSignOut,
  passwordRef,
  signOutError,
}: {
  readonly accountRow: React.ReactNode;
  readonly confirmError: Error | null;
  readonly formId: string;
  readonly isBusy: boolean;
  readonly onConfirm: (password: string) => void;
  readonly onSignOut: () => void;
  readonly passwordRef: React.RefObject<HTMLInputElement | null>;
  readonly signOutError: Error | null;
}) => {
  const t = useT("homeAuth");

  const passwordSchema = useMemo(() => createStepUpPasswordSchema(t), [t]);

  const form = useForm({
    defaultValues: { password: "" },
    onSubmit: ({ value }) => {
      if (!isBusy) {
        onConfirm(value.password);
      }
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(passwordSchema) },
  });

  const visibleConfirmError =
    confirmError !== null &&
    !isApiErrorTag(confirmError, "PasswordNotSet") &&
    !isApiErrorTag(confirmError, "TwoFactorSignInRequired")
      ? resolveConfirmErrorMessage(confirmError, t)
      : null;

  return (
    <form
      className="flex flex-col gap-4"
      id={formId}
      noValidate
      onSubmit={(event) => {
        event.stopPropagation();

        return submitForm(event, form);
      }}
    >
      {accountRow}
      <form.Field name="password">
        {(field) => (
          <PasswordField
            autoComplete="current-password"
            field={field}
            label={t("authPasswordLabel")}
            labelAction={
              <button
                className="inline-flex min-h-6 cursor-pointer items-center rounded-sm text-sm font-normal text-kumo-subtle underline decoration-kumo-hairline underline-offset-4 transition-none hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-60"
                disabled={isBusy}
                onClick={onSignOut}
                type="button"
              >
                {t("authStepUpForgotLink")}
              </button>
            }
            ref={passwordRef}
          />
        )}
      </form.Field>
      {visibleConfirmError === null ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {visibleConfirmError}
        </p>
      )}
      <SignOutErrorAlert error={signOutError} />
    </form>
  );
};

const renderDialogBody = ({
  accountRow,
  confirmError,
  formId,
  hasPassword,
  isBusy,
  isLoading,
  isStatusError,
  onConfirm,
  onRetry,
  onSignOut,
  onSignOutSubmit,
  open,
  passwordRef,
  retrying,
  signOutError,
  socialProviders,
  t,
  targetName,
  twoFactorEnabled,
}: {
  readonly accountRow: React.ReactNode;
  readonly confirmError: Error | null;
  readonly formId: string;
  readonly hasPassword: boolean;
  readonly isBusy: boolean;
  readonly isLoading: boolean;
  readonly isStatusError: boolean;
  readonly onConfirm: (password: string) => void;
  readonly onRetry: () => void;
  readonly onSignOut: () => void;
  readonly onSignOutSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly open: boolean;
  readonly passwordRef: React.RefObject<HTMLInputElement | null>;
  readonly retrying: boolean;
  readonly signOutError: Error | null;
  readonly socialProviders: readonly ("google" | "github")[];
  readonly t: NamespaceTranslator<"homeAuth">;
  readonly targetName: string;
  readonly twoFactorEnabled: boolean;
}) => {
  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        {accountRow}
        <div className="flex min-h-12 items-center justify-center py-2">
          <output className="sr-only">{t("authStepUpCheckingMethods")}</output>
          <PatchLoader />
        </div>
      </div>
    );
  }

  if (isStatusError) {
    return (
      <StatusErrorContent
        accountRow={accountRow}
        formId={formId}
        onRetry={onRetry}
        onSignOutSubmit={onSignOutSubmit}
        retrying={retrying}
        signOutError={signOutError}
      />
    );
  }

  if (hasPassword) {
    return (
      <PasswordContent
        accountRow={accountRow}
        confirmError={confirmError}
        formId={formId}
        isBusy={isBusy}
        onConfirm={onConfirm}
        onSignOut={onSignOut}
        passwordRef={passwordRef}
        signOutError={signOutError}
      />
    );
  }

  return (
    <PasswordlessContent
      accountRow={accountRow}
      formId={formId}
      onSignOutSubmit={onSignOutSubmit}
      open={open}
      signOutError={signOutError}
      socialProviders={socialProviders}
      targetName={targetName}
      twoFactorEnabled={twoFactorEnabled}
    />
  );
};

const handleStepUpError = (
  error: Error,
  onPasswordNotSet: () => void,
  onTwoFactorRequired: () => void,
  passwordRef: React.RefObject<HTMLInputElement | null>
) => {
  if (isApiErrorTag(error, "TwoFactorSignInRequired")) {
    onTwoFactorRequired();

    return;
  }

  if (isApiErrorTag(error, "PasswordNotSet")) {
    onPasswordNotSet();

    return;
  }

  if (isApiErrorTag(error, "SignInRequired")) {
    notifySignInRequired();

    return;
  }

  if (isApiErrorTag(error, "InvalidPassword")) {
    requestAnimationFrame(() => {
      passwordRef.current?.focus();
    });
  }
};

const deriveDialogMeta = ({
  action,
  activeOrgName,
  confirmPending,
  data,
  formId,
  isError,
  isLoading,
  passwordlessForced,
  signOutPending,
  t,
  twoFactorForced,
}: {
  readonly action?: string;
  readonly activeOrgName: string | undefined;
  readonly confirmPending: boolean;
  readonly data:
    | {
        readonly hasPassword: boolean;
        readonly socialProviders: readonly ("google" | "github")[];
        readonly twoFactorEnabled: boolean;
      }
    | undefined;
  readonly formId: string;
  readonly isError: boolean;
  readonly isLoading: boolean;
  readonly passwordlessForced: boolean;
  readonly signOutPending: boolean;
  readonly t: NamespaceTranslator<"homeAuth">;
  readonly twoFactorForced: boolean;
}) => {
  const twoFactorEnabled = data?.twoFactorEnabled === true || twoFactorForced;

  const hasPassword =
    !isLoading &&
    !isError &&
    data?.hasPassword === true &&
    !passwordlessForced &&
    !twoFactorEnabled;

  return {
    actionLabel: resolveActionLabel({
      confirmPending,
      hasPassword,
      isLoading,
      signOutPending,
      t,
    }),
    description: t("authRecentSignInRequiredWithAction", {
      action: action ?? t("authStepUpDefaultAction"),
      minutes: RECENT_SIGN_IN_WINDOW_MINUTES,
    }),
    formId: isLoading ? undefined : formId,
    hasPassword,
    socialProviders: data?.socialProviders ?? [],
    targetName: activeOrgName ?? t("authStepUpDefaultTarget"),
    title: hasPassword
      ? t("authStepUpConfirmPasswordTitle")
      : t("authStepUpConfirmSignInTitle"),
    twoFactorEnabled,
  };
};

interface StepUpReauthDialogProps {
  readonly action?: string;
  readonly finalFocus?: React.RefObject<HTMLElement | null>;
  readonly onConfirmed?: () => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}

/**
 * In-place step-up re-authentication dialog. Lets password accounts refresh
 * their recent sign-in window without leaving the page, and gives passwordless
 * / OAuth accounts (or status fetch failures) a safe sign-out-and-return path.
 */
export const StepUpReauthDialog = ({
  action,
  finalFocus,
  onConfirmed,
  onExited,
  onOpenChange,
  open,
}: StepUpReauthDialogProps) => {
  const t = useT("homeAuth");
  const formId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);
  const fallbackFocusRef = useRef<HTMLElement | null>(null);
  const toasts = useConfirmationToast();
  const account = useOptionalAccount();
  const activeOrg = useContext(OrganizationsContext)?.active ?? null;
  const [passwordlessForced, setPasswordlessForced] = useState(false);
  const [twoFactorForced, setTwoFactorForced] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);

  const resetForcedModes = () => {
    setPasswordlessForced(false);
    setTwoFactorForced(false);
  };

  if (prevOpen !== open) {
    setPrevOpen(open);

    if (open) {
      resetForcedModes();
    }
  }

  const statusQuery = useStepUpStatus(open);
  const signOut = useSignOutAndReturn();

  const confirm = useConfirmStepUp({
    onError: (error) =>
      handleStepUpError(
        error,
        () => setPasswordlessForced(true),
        () => setTwoFactorForced(true),
        passwordRef
      ),
    onSuccess: () => {
      toasts.add({
        description: t("authStepUpConfirmedDescription", {
          minutes: RECENT_SIGN_IN_WINDOW_MINUTES,
        }),
        title: t("authStepUpConfirmedTitle"),
      });
      onOpenChange(false);
      onConfirmed?.();
    },
  });

  const isLoading = loadingFirstTime(statusQuery);
  const isStatusError = failedWithoutRealData(statusQuery);
  const isBusy = confirm.isPending || signOut.isPending;

  const meta = deriveDialogMeta({
    action,
    activeOrgName: activeOrg?.name,
    confirmPending: confirm.isPending,
    data: statusQuery.data,
    formId,
    isError: isStatusError,
    isLoading,
    passwordlessForced,
    signOutPending: signOut.isPending,
    t,
    twoFactorForced,
  });

  const triggerSignOut = () => {
    if (!isBusy) {
      signOut.mutate();
    }
  };

  const handleSignOutSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    triggerSignOut();
  };

  const handleConfirm = (password: string) => {
    confirm.reset();
    signOut.reset();
    confirm.mutate(password);
  };

  const handleRetry = () => {
    if (!statusQuery.isFetching) {
      void statusQuery.refetch();
    }
  };

  return (
    <ActionDialog
      actionLabel={meta.actionLabel}
      busy={isBusy}
      description={meta.description}
      finalFocus={finalFocus ?? fallbackFocusRef}
      formId={meta.formId}
      initialFocus={meta.hasPassword ? passwordRef : undefined}
      onExited={() => {
        resetForcedModes();
        onExited?.();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title={meta.title}
    >
      {renderDialogBody({
        accountRow: (
          <AccountContextRow
            activeOrg={activeOrg}
            email={account === null ? null : account.email}
          />
        ),
        confirmError: confirm.error,
        formId,
        hasPassword: meta.hasPassword,
        isBusy,
        isLoading,
        isStatusError,
        onConfirm: handleConfirm,
        onRetry: handleRetry,
        onSignOut: triggerSignOut,
        onSignOutSubmit: handleSignOutSubmit,
        open,
        passwordRef,
        retrying: statusQuery.isFetching,
        signOutError: signOut.error,
        socialProviders: meta.socialProviders,
        t,
        targetName: meta.targetName,
        twoFactorEnabled: meta.twoFactorEnabled,
      })}
    </ActionDialog>
  );
};
