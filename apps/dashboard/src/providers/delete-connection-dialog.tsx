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
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useDeleteConnection } from "./providers-api.ts";

const deleteFailureTitle = (error: Error, name: string) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t confirm that ${name} was deleted. Try again.`,
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can delete a provider connection.",
      ProviderConnectionNotFound:
        "This connection no longer exists. Someone may have deleted it.",
      RecentSignInRequired: recentSignInMessage(
        "Deleting a provider connection"
      ),
    },
  });

const deletedDescription = (
  organization: string,
  connection: ProviderConnection
) => {
  if (connection.provider === "ses") {
    return connection.ses.authMode === "iam-role"
      ? `${organization} can’t send through it any more. This can’t be undone.`
      : `${organization} can’t send through it any more, and its saved access key is erased. This can’t be undone.`;
  }

  if (connection.provider === "mailgun") {
    return `${organization} can’t send through it any more, and its saved API key and webhook signing key are erased. This can’t be undone.`;
  }

  if (connection.provider === "postmark") {
    return `${organization} can’t send through it any more, and its saved Server API token and webhook secret are erased. This can’t be undone.`;
  }

  if (connection.provider === "sendgrid") {
    return `${organization} can’t send through it any more, and its saved API key and Event Webhook verification key are erased. This can’t be undone.`;
  }

  if (connection.provider === "lettermint") {
    return `${organization} can’t send through it any more, and its saved Lettermint API token and webhook signing secret are erased. This can’t be undone.`;
  }

  return connection.signsIn
    ? `${organization} can’t send through it any more, and its saved username and password are erased. This can’t be undone.`
    : `${organization} can’t send through it any more. This can’t be undone.`;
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
      toasts.add({ title: `Deleted ${connection.name}` });
    }
  };

  const deleteErrorBanner = (() => {
    if (!remove.isError) {
      return null;
    }

    const message = deleteFailureTitle(remove.error, connection.name);

    return isApiErrorTag(remove.error, "RecentSignInRequired") ? (
      <RecentSignInErrorBanner message={message} />
    ) : (
      <Banner role="alert" title={message} variant="error" />
    );
  })();

  return (
    <ActionDialog
      actionLabel="Delete connection"
      busy={remove.isPending}
      description={deletedDescription(organization.name, connection)}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Delete ${connection.name}?`}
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
