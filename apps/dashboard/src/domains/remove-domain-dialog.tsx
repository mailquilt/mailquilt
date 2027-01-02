import { Banner, DropdownMenu } from "@cloudflare/kumo";
import type { Organization, SendingDomain } from "@repo/domain";
import { useId } from "react";

import { matchApiError } from "../api-errors.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { DotsThreeIcon, PencilSimpleIcon, TrashIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useRemoveSendingDomain } from "./domains-api.ts";

const removeDomainError = (
  error: Error,
  domain: string,
  t: NamespaceTranslator<"settings">
) =>
  matchApiError(error, {
    fallback: t("domainsRemoveErrorFallback", { domain }),
    overrides: {
      InsufficientRole: t("domainsRemoveErrorRole"),
      SendingDomainNotFound: t("domainsNotFoundError", { domain }),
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
  const t = useT("settings");
  const tCommon = useT("common");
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
      toasts.add({
        title: t("domainsRemovedToast", { domain: domain.domain }),
      });
    }
  };

  return (
    <ActionDialog
      actionLabel={t("domainsRemoveAction")}
      busy={remove.isPending}
      description={t("domainsRemoveDescription", { domain: domain.domain })}
      destructive
      dismissLabel={tCommon("cancel")}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("domainsRemoveTitle", { domain: domain.domain })}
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
            title={removeDomainError(remove.error, domain.domain, t)}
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
}) => {
  const t = useT("settings");

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        className={`mq-press flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint ${
          bordered ? "bg-kumo-base shadow-xs ring ring-kumo-line" : ""
        }`}
        render={
          <button
            aria-label={t("domainsMenuMoreAria", { domain: domain.domain })}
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
              {t("domainsMenuEditAction")}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
          </>
        )}
        <DropdownMenu.Item icon={TrashIcon} onClick={onRemove} variant="danger">
          {t("domainsRemoveAction")}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};
