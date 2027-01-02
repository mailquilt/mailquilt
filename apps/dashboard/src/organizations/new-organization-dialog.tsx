import type { BillingAccount, Organization } from "@repo/domain";
import { useEffect, useId, useRef, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { CreateOrganizationForm } from "./create-organization-form.tsx";
import { useCreateOrganization } from "./organizations.tsx";

/**
 * Lazy-loaded dialog for creating a new Organization from the switcher menu.
 * Kept in its own chunk so `ActionDialog`, `CreateOrganizationForm`, and
 * `@tanstack/react-form` stay out of the initial dashboard preload graph.
 */
const NewOrganizationDialog = ({
  billingAccount,
  canOpenBilling,
  onCreated,
  onExited,
  onLeaveToBilling,
  onOpenChange,
  open,
  ownBillingOrg,
  switcherButton,
}: {
  readonly billingAccount: BillingAccount | null;
  readonly canOpenBilling: boolean;
  readonly onCreated: (created: Organization) => void;
  readonly onExited: () => void;
  readonly onLeaveToBilling: (targetOrgId?: string) => void;
  readonly onOpenChange: (nextOpen: boolean) => void;
  readonly open: boolean;
  readonly ownBillingOrg: Organization | null;
  readonly switcherButton: React.RefObject<HTMLButtonElement | null>;
}) => {
  const t = useT("settings");
  const tCommon = useT("common");
  const create = useCreateOrganization();
  const formId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const noFocus = useRef<HTMLElement>(null);
  const prevOpen = useRef(open);
  const [leavingToBilling, setLeavingToBilling] = useState(false);
  const [entered, setEntered] = useState(false);

  // WARNING: opening on the frame after mount lets ActionDialog play its entrance transition and fire initialFocus reliably.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));

    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const reopened = !prevOpen.current && open;

    prevOpen.current = open;

    if (reopened && !create.isPending) {
      create.reset();
    }
  }, [create, open]);

  const handleLeaveToBilling = (targetOrgId?: string) => {
    setLeavingToBilling(true);
    onLeaveToBilling(targetOrgId);
  };

  const handleSwitchToOwnBillingOrg =
    ownBillingOrg === null
      ? undefined
      : () => handleLeaveToBilling(ownBillingOrg.id);

  return (
    <ActionDialog
      actionLabel={t("orgCreateAction")}
      busy={create.isPending}
      description={t("orgNewDialogDescription")}
      dismissLabel={tCommon("cancel")}
      finalFocus={leavingToBilling ? noFocus : switcherButton}
      formId={formId}
      initialFocus={nameField}
      onExited={() => {
        setLeavingToBilling(false);
        onExited();
      }}
      onOpenChange={onOpenChange}
      open={open && entered}
      title={t("orgNewDialogTitle")}
    >
      <CreateOrganizationForm
        billingAccount={billingAccount}
        billingAction={canOpenBilling ? "open" : "switch-org"}
        create={create}
        fieldRef={nameField}
        id={formId}
        layout="dialog"
        onCreated={onCreated}
        onOpenBilling={() => handleLeaveToBilling()}
        onSwitchToOwnBillingOrg={handleSwitchToOwnBillingOrg}
        ownBillingOrgName={ownBillingOrg?.name}
      />
    </ActionDialog>
  );
};

export default NewOrganizationDialog;
