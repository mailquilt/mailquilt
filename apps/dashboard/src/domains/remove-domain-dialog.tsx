import { Banner, DropdownMenu } from "@cloudflare/kumo";
import type { Organization, SendingDomain } from "@repo/domain";
import { useId } from "react";

import { matchApiError } from "../api-errors.ts";
import { DotsThreeIcon, PencilSimpleIcon, TrashIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useRemoveSendingDomain } from "./domains-api.ts";

const removeDomainError = (error: Error, domain: string) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t confirm that ${domain} was removed. Try again.`,
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can remove a domain.",
      SendingDomainNotFound: `${domain} no longer exists. Someone may have removed it.`,
    },
  });

/**
 * Asks before removing a Sending Domain, and removes it. Its row, or its
 * page, goes with it, so `onRemoved` says where to go next.
 */
export const RemoveDomainDialog = ({
  domain,
  finalFocus,
  onExited,
  onOpenChange,
  onRemoved,
  open,
  organization,
}: {
  domain: SendingDomain;
  finalFocus: React.RefObject<HTMLElement | null>;
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  /** Called once the domain is gone, while its row and this dialog go with it. */
  onRemoved: () => void;
  open: boolean;
  organization: Organization;
}) => {
  const remove = useRemoveSendingDomain(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  // WARNING: the removal takes this row, and this dialog with it, before mutate's own callbacks would run; mutateAsync's promise still settles.
  const removeDomain = async () => {
    if (remove.isPending) {
      return;
    }

    const gone = await remove
      .mutateAsync(domain.id)
      .then(() => true)
      .catch(() => false);

    if (gone) {
      onOpenChange(false);
      onRemoved();
      toasts.add({ title: `Removed ${domain.domain}` });
    }
  };

  return (
    <ActionDialog
      actionLabel="Remove domain"
      busy={remove.isPending}
      description={`Campaigns from addresses at ${domain.domain} can’t be sent, or start on schedule, until it’s added again. Its DNS records stay as they are.`}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Remove ${domain.domain}?`}
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          removeDomain();
        }}
      >
        {remove.isError ? (
          <Banner
            role="alert"
            title={removeDomainError(remove.error, domain.domain)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

/** A domain's ⋯ menu, with Edit domain and Remove domain: on its row in Domains and on its page. */
export const DomainMenu = ({
  bordered = false,
  domain,
  onEdit,
  onRemove,
  triggerRef,
}: {
  bordered?: boolean;
  domain: SendingDomain;
  onEdit?: () => void;
  onRemove: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => (
  <DropdownMenu>
    <DropdownMenu.Trigger
      className={`mq-press flex size-9 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint ${
        bordered ? "border border-(--mq-control-border) bg-kumo-control" : ""
      }`}
      render={
        <button
          aria-label={`More for ${domain.domain}`}
          ref={triggerRef}
          type="button"
        />
      }
    >
      <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
      {onEdit === undefined ? null : (
        <>
          <DropdownMenu.Item icon={PencilSimpleIcon} onClick={onEdit}>
            Edit domain
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
        </>
      )}
      <DropdownMenu.Item icon={TrashIcon} onClick={onRemove} variant="danger">
        Remove domain
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu>
);
