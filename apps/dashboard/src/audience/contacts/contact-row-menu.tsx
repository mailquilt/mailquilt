import { DropdownMenu } from "@cloudflare/kumo";
import type { Contact } from "@repo/domain";
import { useRef } from "react";

import { useT } from "../../i18n/i18n-context.tsx";
import {
  DotsThreeIcon,
  EnvelopeBlockIcon,
  EyeIcon,
  ListBulletsIcon,
  PencilSimpleIcon,
  TrashIcon,
} from "../../icons/icons.tsx";

/**
 * Row `⋯` action menu on Contacts tables (both `/contacts` and `/lists/$listId`):
 * `View contact`, `Edit contact`, `Add to list`, optional `Unsubscribe from list`,
 * and `Delete contact`.
 */
export const ContactRowMenu = ({
  canAddToList,
  contact,
  onAddToList,
  onDelete,
  onEdit,
  onUnsubscribe,
}: {
  canAddToList: boolean;
  contact: Contact;
  onAddToList: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onDelete: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onEdit: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onUnsubscribe?: (contact: Contact, trigger: HTMLButtonElement | null) => void;
}) => {
  const t = useT("audience");
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        className="mq-press inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
        ref={triggerRef}
        render={
          <button
            aria-label={t("contactRowMoreAria", { email: contact.email })}
            type="button"
          />
        }
      >
        <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" className="min-w-48 rounded-xl">
        <DropdownMenu.Item href={`/contacts/${contact.id}`} icon={EyeIcon}>
          {t("actionViewContact")}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          icon={PencilSimpleIcon}
          onClick={() => onEdit(contact, triggerRef.current)}
        >
          {t("actionEditContact")}
        </DropdownMenu.Item>
        <DropdownMenu.Item
          disabled={!canAddToList}
          icon={ListBulletsIcon}
          onClick={() => onAddToList(contact, triggerRef.current)}
        >
          {t("actionAddToList")}
        </DropdownMenu.Item>
        {onUnsubscribe === undefined ? null : (
          <DropdownMenu.Item
            icon={EnvelopeBlockIcon}
            onClick={() => onUnsubscribe(contact, triggerRef.current)}
          >
            {t("actionUnsubscribeFromList")}
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Separator />
        <DropdownMenu.Item
          icon={TrashIcon}
          onClick={() => onDelete(contact, triggerRef.current)}
          variant="danger"
        >
          {t("actionDeleteContact")}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};
