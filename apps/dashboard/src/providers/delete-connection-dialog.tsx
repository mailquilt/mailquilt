import { Banner } from "@cloudflare/kumo";
import type { Organization, ProviderConnection } from "@repo/domain";
import { useId } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../api-errors.ts";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "../auth/recent-sign-in-notice.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useDeleteConnection } from "./providers-api.ts";

const deleteFailureTitle = (
  error: Error,
  name: string,
  t: NamespaceTranslator<"settings">
) =>
  matchApiError(error, {
    fallback: t("providersDeleteErrorFallback", { name }),
    overrides: {
      InsufficientRole: t("providersDeleteErrorRole"),
      ProviderConnectionNotFound: t("providersDeleteErrorNotFound"),
      RecentSignInRequired: recentSignInMessage(
        "Deleting a provider connection"
      ),
    },
  });

const deletedDescription = (
  organization: string,
  connection: ProviderConnection,
  t: NamespaceTranslator<"settings">
) => {
  if (connection.provider === "ses") {
    return connection.ses.authMode === "iam-role"
      ? t("providersDeleteDescNoSecret", { organization })
      : t("providersDeleteDescSesKey", { organization });
  }

  if (connection.provider === "mailgun") {
    return t("providersDeleteDescMailgun", { organization });
  }

  if (connection.provider === "postmark") {
    return t("providersDeleteDescPostmark", { organization });
  }

  if (connection.provider === "sendgrid") {
    return t("providersDeleteDescSendgrid", { organization });
  }

  if (connection.provider === "lettermint") {
    return t("providersDeleteDescLettermint", { organization });
  }

  return connection.signsIn
    ? t("providersDeleteDescSmtpAuth", { organization })
    : t("providersDeleteDescNoSecret", { organization });
};

/**
 * Asks before deleting a connection, and deletes it. Its card disappears with
 * it, so the page takes focus through `onDeleted`.
 */
export const DeleteConnectionDialog = ({
  connection,
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  connection: ProviderConnection;
  finalFocus: React.RefObject<HTMLElement | null>;
  /** Called once the connection is gone, while its card and this dialog go with it. */
  onDeleted: (name: string) => void;
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const remove = useDeleteConnection(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  // WARNING: the deletion removes this card, and this dialog with it, before mutate's own callbacks would run; mutateAsync's promise still settles.
  const deleteConnection = async () => {
    if (remove.isPending) {
      return;
    }

    const gone = await remove
      .mutateAsync(connection.id)
      .then(() => true)
      .catch(() => false);

    if (gone) {
      onOpenChange(false);
      onDeleted(connection.name);
      toasts.add({
        title: t("providersDeletedToast", { name: connection.name }),
      });
    }
  };

  const deleteErrorBanner = (() => {
    if (!remove.isError) {
      return null;
    }

    const message = deleteFailureTitle(remove.error, connection.name, t);

    return isApiErrorTag(remove.error, "RecentSignInRequired") ? (
      <RecentSignInErrorBanner message={message} />
    ) : (
      <Banner role="alert" title={message} variant="error" />
    );
  })();

  return (
    <ActionDialog
      actionLabel={t("providersDeleteAction")}
      busy={remove.isPending}
      description={deletedDescription(organization.name, connection, t)}
      destructive
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("providersDeleteTitle", { name: connection.name })}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          deleteConnection();
        }}
      >
        <RecentSignInDisclosure action="Deleting a provider connection" />
        {deleteErrorBanner}
      </form>
    </ActionDialog>
  );
};
