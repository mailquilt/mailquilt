import { Banner, Button, Input, LayerCard, Switch } from "@cloudflare/kumo";
import { SetBillingAccountBetaInput } from "@repo/domain";
import type {
  BillingAccountId,
  BillingStatus,
  InstanceBillingAccount,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { instanceBillingErrorMessage } from "../billing/billing-errors.ts";
import {
  formatShortBillingDate,
  planDefinition,
  statusLabel,
} from "../billing/billing-plans.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import {
  CaretLeftIcon,
  CaretRightIcon,
  MagnifyingGlassIcon,
  WarningCircleIcon,
  XIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useInstanceBillingAccounts,
  useSetBillingAccountBeta,
  useSetBillingAccountHighVolumeVerification,
} from "./instance-api.ts";

type StatusFilter = "all" | "verification_requested" | BillingStatus;

const PAGE_SIZE = 10;
const DIGITS_AND_COMMAS = /^[\d,\s]+$/u;
const COMMAS_AND_SPACES = /[,\s]+/gu;

const STATUS_FILTER_ITEMS: Record<StatusFilter, string> = {
  active: "Active",
  all: "All statuses",
  beta: "Beta",
  past_due: "Past due",
  read_only: "Read-only",
  trialing: "Trial",
  verification_requested: "Verification requested",
};

const STATUS_FILTER_OPTIONS: readonly StatusFilter[] = [
  "all",
  "verification_requested",
  "trialing",
  "beta",
  "active",
  "past_due",
  "read_only",
];

const hasPendingHighVolumeVerification = (account: InstanceBillingAccount) =>
  account.highVolumeVerificationRequestedAt !== null &&
  account.highVolumeVerifiedAt === null;

const isStatusFilter = (value: unknown): value is StatusFilter =>
  typeof value === "string" && Object.hasOwn(STATUS_FILTER_ITEMS, value);

const parseOptionalBetaLimit = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "") {
    return { ok: true as const, value: null };
  }

  if (!DIGITS_AND_COMMAS.test(trimmed)) {
    return {
      error:
        "Enter a whole number between 1 and 1,000,000,000, or leave blank.",
      ok: false as const,
    };
  }

  const normalized = trimmed.replaceAll(COMMAS_AND_SPACES, "");
  const parsed = Math.trunc(Number(normalized));

  if (
    !Number.isSafeInteger(parsed) ||
    !Schema.is(SetBillingAccountBetaInput)({
      betaMonthlyLimit: parsed,
      enabled: true,
    })
  ) {
    return {
      error:
        "Enter a whole number between 1 and 1,000,000,000, or leave blank.",
      ok: false as const,
    };
  }

  return { ok: true as const, value: parsed };
};

const accountPrimaryLabel = (account: InstanceBillingAccount) =>
  account.ownerEmail ?? account.id;

const accountMetadataSummary = (account: InstanceBillingAccount) => {
  const parts: string[] = [];

  const isExpiredTrial =
    account.status === "read_only" &&
    account.providerSubscriptionId === null &&
    account.trialEndsAt !== null;

  if (account.status === "beta") {
    parts.push("Beta (comped)");
  } else if (account.status === "trialing") {
    parts.push("Trial");
  } else if (isExpiredTrial) {
    parts.push("Trial (expired)");
  } else {
    const planName = planDefinition(account.plan).name;
    const addOnParts: string[] = [];

    if (account.extraBurstBlocks > 0) {
      addOnParts.push(
        account.extraBurstBlocks === 1
          ? "+1 burst"
          : `+${formatCount(account.extraBurstBlocks)} bursts`
      );
    }

    if (account.extraVolumeBlocks > 0) {
      addOnParts.push(
        account.extraVolumeBlocks === 1
          ? "+1 block"
          : `+${formatCount(account.extraVolumeBlocks)} blocks`
      );
    }

    if (addOnParts.length > 0) {
      parts.push(`${planName} (${addOnParts.join(", ")})`);
    } else {
      parts.push(planName);
    }
  }

  parts.push(
    `${formatCount(account.organizationCount)} ${account.organizationCount === 1 ? "org" : "orgs"}`,
    `${formatCount(account.sentCount)} / ${formatCount(account.monthlyAllowance)} sent`
  );

  if (account.status === "past_due" && account.graceEndsAt !== null) {
    parts.push(`Grace ends ${formatShortBillingDate(account.graceEndsAt)}`);
  } else if (account.status === "read_only" && account.deleteAfter !== null) {
    parts.push(`Deletes ${formatShortBillingDate(account.deleteAfter)}`);
  } else if (account.status === "trialing" && account.trialEndsAt !== null) {
    parts.push(`Trial ends ${formatShortBillingDate(account.trialEndsAt)}`);
  }

  return parts.join(", ");
};

const ExceptionBadge = ({ status }: { readonly status: BillingStatus }) => {
  if (status === "beta") {
    return <SquareChip>Beta</SquareChip>;
  }

  if (status === "past_due") {
    return <SquareChip tone="danger">Past due</SquareChip>;
  }

  if (status === "read_only") {
    return <SquareChip tone="danger">Read-only</SquareChip>;
  }

  return null;
};

const RevokeHighVolumeVerificationDialog = ({
  account,
  finalFocus,
  onCompleted,
  onExited,
  onOpenChange,
  open,
}: {
  readonly account: InstanceBillingAccount | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onCompleted?: () => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) => {
  const setHighVolume = useSetBillingAccountHighVolumeVerification();
  const toasts = useConfirmationToast();
  const formId = useId();

  const label = account ? accountPrimaryLabel(account) : "";

  const isRevokingApproved =
    account !== null && account.highVolumeVerifiedAt !== null;

  const title = isRevokingApproved
    ? "Remove >10M verification?"
    : "Decline >10M verification request?";

  const actionLabel = isRevokingApproved
    ? "Remove verification"
    : "Decline request";

  const description = (() => {
    if (!account) {
      return "";
    }

    if (isRevokingApproved) {
      return `Removes >10M/month high-volume verification from ${label} and emails the billing owner. Existing sending continues within their active plan, but adding new +10M volume blocks will require re-verification.`;
    }

    return `Declines the pending >10M/month high-volume verification request for ${label} and emails the billing owner.`;
  })();

  const errorFallback = isRevokingApproved
    ? "Mailquilt couldn’t remove high-volume verification. Check your connection, then try again."
    : "Mailquilt couldn’t decline the verification request. Check your connection, then try again.";

  return (
    <ActionDialog
      actionLabel={actionLabel}
      busy={setHighVolume.isPending}
      description={description}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={title}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!account || setHighVolume.isPending) {
            return;
          }

          setHighVolume.mutate(
            {
              billingAccountId: account.id,
              verified: false,
            },
            {
              onSuccess: () => {
                onCompleted?.();
                toasts.add({
                  title: isRevokingApproved
                    ? `Removed >10M verification for ${label}`
                    : `Declined >10M verification request for ${label}`,
                });
                onOpenChange(false);
              },
            }
          );
        }}
      >
        {setHighVolume.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={instanceBillingErrorMessage(
              setHighVolume.error,
              errorFallback
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const EndBetaAccessDialog = ({
  account,
  finalFocus,
  onCompleted,
  onExited,
  onOpenChange,
  open,
}: {
  readonly account: InstanceBillingAccount | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onCompleted: () => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) => {
  const setBeta = useSetBillingAccountBeta();
  const toasts = useConfirmationToast();
  const formId = useId();

  const label = account ? accountPrimaryLabel(account) : "";

  return (
    <ActionDialog
      actionLabel="End beta access"
      busy={setBeta.isPending}
      description={
        account
          ? `Ending comped beta access for ${label} returns this billing account to standard hosted plan enforcement.`
          : ""
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="End beta access"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (!account || setBeta.isPending) {
            return;
          }

          setBeta.mutate(
            {
              betaMonthlyLimit: null,
              billingAccountId: account.id,
              enabled: false,
            },
            {
              onSuccess: () => {
                toasts.add({
                  title: `Ended beta access for ${label}`,
                });
                onOpenChange(false);
                onCompleted();
              },
            }
          );
        }}
      >
        {setBeta.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={instanceBillingErrorMessage(
              setBeta.error,
              "Mailquilt couldn’t end beta access. Check your connection, then try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const BetaLimitFormSchema = Schema.Struct({
  limit: Schema.String.check(
    Schema.makeFilter((raw) => parseOptionalBetaLimit(raw).ok, {
      message:
        "Enter a whole number between 1 and 1,000,000,000, or leave blank.",
    })
  ),
});

const InlineBetaEditor = ({
  account,
  editorId,
  onCancel,
  onRequestEndBeta,
  onSaved,
}: {
  readonly account: InstanceBillingAccount;
  readonly editorId: string;
  readonly onCancel: () => void;
  readonly onRequestEndBeta: (trigger: HTMLButtonElement) => void;
  readonly onSaved: () => void;
}) => {
  const setBeta = useSetBillingAccountBeta();
  const toasts = useConfirmationToast();
  const isBeta = account.status === "beta";

  const form = useForm({
    defaultValues: {
      limit:
        account.betaMonthlyLimit === null
          ? ""
          : formatCount(account.betaMonthlyLimit),
    },
    onSubmit: ({ value }) => {
      if (setBeta.isPending) {
        return;
      }

      const parsed = parseOptionalBetaLimit(value.limit);

      if (!parsed.ok) {
        return;
      }

      setBeta.mutate(
        {
          betaMonthlyLimit: parsed.value,
          billingAccountId: account.id,
          enabled: true,
        },
        {
          onSuccess: () => {
            toasts.add({
              title: isBeta
                ? `Saved beta limit for ${accountPrimaryLabel(account)}`
                : `Granted beta access to ${accountPrimaryLabel(account)}`,
            });
            onSaved();
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(BetaLimitFormSchema) },
  });

  return (
    <form
      className="flex flex-col gap-4 border-t border-kumo-hairline bg-kumo-elevated px-4 py-3.5"
      id={editorId}
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        listeners={{
          onChange: () => {
            if (setBeta.isError) {
              setBeta.reset();
            }
          },
        }}
        name="limit"
      >
        {(field) => (
          <FormField
            description={
              isBeta
                ? "Defaults to 1,000,000 if cleared. Applies immediately."
                : "Optional monthly send cap for comped beta access. Defaults to 1,000,000 if cleared."
            }
            field={field}
            inputMode="numeric"
            label="Beta monthly send limit"
            placeholder="2,500,000"
          />
        )}
      </form.Field>

      {setBeta.isError ? (
        <Banner
          icon={<WarningCircleIcon />}
          role="alert"
          title={instanceBillingErrorMessage(
            setBeta.error,
            "Mailquilt couldn’t save beta access. Check your connection, then try again."
          )}
          variant="error"
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {isBeta ? (
          <Button
            className="max-sm:h-9"
            onClick={(event) => onRequestEndBeta(event.currentTarget)}
            size="sm"
            type="button"
            variant="secondary-destructive"
          >
            End beta access
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="max-sm:h-9"
            onClick={onCancel}
            size="sm"
            type="button"
            variant="secondary"
          >
            Cancel
          </Button>
          <BusyButton
            busy={setBeta.isPending}
            busyLabel="Saving…"
            className="max-sm:h-9"
            size="sm"
            type="submit"
            variant="primary"
          >
            {isBeta ? "Save limit" : "Grant beta access"}
          </BusyButton>
        </div>
      </div>
    </form>
  );
};

const BillingAccountRow = ({
  account,
  isExpanded,
  manageButtonRef,
  onApproveError,
  onApproveStart,
  onCloseEditor,
  onRequestEndBeta,
  onRequestRevoke,
  onToggleExpand,
  switchRef,
}: {
  readonly account: InstanceBillingAccount;
  readonly isExpanded: boolean;
  readonly manageButtonRef: (node: HTMLButtonElement | null) => void;
  readonly onApproveError: (accountId: BillingAccountId, error: Error) => void;
  readonly onApproveStart: (accountId: BillingAccountId) => void;
  readonly onCloseEditor: () => void;
  readonly onRequestEndBeta: (trigger: HTMLElement | null) => void;
  readonly onRequestRevoke: (trigger: HTMLElement | null) => void;
  readonly onToggleExpand: () => void;
  readonly switchRef: (node: HTMLElement | null) => void;
}) => {
  const verify = useSetBillingAccountHighVolumeVerification();
  const toasts = useConfirmationToast();
  const editorId = `billing-account-editor-${account.id}`;
  const switchId = `billing-account-hv-${account.id}`;
  const label = accountPrimaryLabel(account);
  const verifyBusy = verify.isPending;

  const verifiedChecked = verifyBusy
    ? true
    : account.highVolumeVerifiedAt !== null;

  return (
    <div>
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-medium break-words text-kumo-strong">
              <Breakable value={label} />
            </span>
            <ExceptionBadge status={account.status} />
            {hasPendingHighVolumeVerification(account) ? (
              <SquareChip tone="warn">Verification requested</SquareChip>
            ) : null}
          </div>
          <span className="text-xs break-words text-kumo-subtle tabular-nums">
            <span className="mq-inline-mono">{account.id}</span>,{" "}
            {accountMetadataSummary(account)}
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 sm:justify-end">
          <div className="flex items-center gap-2">
            <label
              className="cursor-pointer text-sm text-kumo-subtle select-none"
              htmlFor={switchId}
            >
              &gt;10M verified
            </label>
            <Switch
              aria-disabled={verifyBusy || undefined}
              aria-label={`>10M verified for ${label}`}
              checked={verifiedChecked}
              className="relative after:absolute after:-inset-x-2 after:-inset-y-2.5"
              id={switchId}
              onCheckedChange={(next) => {
                if (verifyBusy) {
                  return;
                }

                if (!next) {
                  onRequestRevoke(null);

                  return;
                }

                onApproveStart(account.id);
                verify.mutate(
                  {
                    billingAccountId: account.id,
                    verified: true,
                  },
                  {
                    onError: (error) => {
                      onApproveError(account.id, error);
                    },
                    onSuccess: () => {
                      toasts.add({
                        title: `Approved >10M volume for ${label}`,
                      });
                    },
                  }
                );
              }}
              ref={switchRef}
              transitioning={verifyBusy}
            />
          </div>

          {hasPendingHighVolumeVerification(account) ? (
            <Button
              aria-label={`Decline >10M verification request for ${label}`}
              className="max-sm:h-9"
              disabled={verifyBusy}
              onClick={(event) => onRequestRevoke(event.currentTarget)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Decline
            </Button>
          ) : null}

          <Button
            aria-controls={isExpanded ? editorId : undefined}
            aria-expanded={isExpanded}
            aria-label={
              isExpanded
                ? `Close billing controls for ${label}`
                : `Manage ${label}`
            }
            className="max-sm:h-9 max-sm:px-3"
            onClick={onToggleExpand}
            ref={manageButtonRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            {isExpanded ? "Close" : "Manage"}
          </Button>
        </div>
      </div>

      {isExpanded ? (
        <InlineBetaEditor
          account={account}
          editorId={editorId}
          key={`${account.id}-${account.status}-${account.betaMonthlyLimit ?? "unlimited"}`}
          onCancel={onCloseEditor}
          onRequestEndBeta={onRequestEndBeta}
          onSaved={onCloseEditor}
        />
      ) : null}
    </div>
  );
};

/**
 * Instance Settings → Billing accounts section (hosted installs only).
 * Lists every hosted Billing Account with search, status filtering, `>10M
 * verified` toggles, and flush inline hairline beta editors.
 */
export const InstanceBillingAccountsSection = () => {
  const accountsQuery = useInstanceBillingAccounts(true);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(0);
  const [expandedId, setExpandedId] = useState<BillingAccountId | null>(null);

  const [verifyErrors, setVerifyErrors] = useState(
    () => new Map<string, Error>()
  );

  const [endBetaTarget, setEndBetaTarget] =
    useState<InstanceBillingAccount | null>(null);

  const [revokeTarget, setRevokeTarget] =
    useState<InstanceBillingAccount | null>(null);

  const endBetaDialog = useDialog();
  const revokeDialog = useDialog();
  const endBetaTriggerRef = useRef<HTMLElement | null>(null);
  const revokeTriggerRef = useRef<HTMLElement | null>(null);
  const focusSearchWhenBelowRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const manageButtonRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const switchRefs = useRef(new Map<string, HTMLElement | null>());
  const pagerRef = useRef<HTMLDivElement>(null);
  const pagerPressedRef = useRef(false);

  const accounts = accountsQuery.data ?? [];
  const normalizedQuery = search.trim().toLowerCase();

  const filtered = accounts.filter((account) => {
    if (statusFilter === "verification_requested") {
      if (!hasPendingHighVolumeVerification(account)) {
        return false;
      }
    } else if (statusFilter !== "all" && account.status !== statusFilter) {
      return false;
    }

    if (normalizedQuery === "") {
      return true;
    }

    const emailMatch =
      account.ownerEmail?.toLowerCase().includes(normalizedQuery) ?? false;

    const idMatch = account.id.toLowerCase().includes(normalizedQuery);

    const statusMatch = statusLabel(account.status)
      .toLowerCase()
      .includes(normalizedQuery);

    const verificationMatch =
      hasPendingHighVolumeVerification(account) &&
      "verification requested".includes(normalizedQuery);

    return emailMatch || idMatch || statusMatch || verificationMatch;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);

  if (page !== safePage) {
    setPage(safePage);
  }

  const atFirstPage = safePage === 0;
  const atLastPage = safePage >= totalPages - 1;
  const pageStart = safePage * PAGE_SIZE;
  const pageRows = filtered.slice(pageStart, pageStart + PAGE_SIZE);
  const rangeStart = filtered.length === 0 ? 0 : pageStart + 1;
  const rangeEnd = pageStart + pageRows.length;

  // WARNING: reaching the first or last page disables the arrow just pressed, so move focus to the opposite enabled arrow before the browser drops it to document.body.
  useEffect(() => {
    const focused = document.activeElement;

    const lostFocus =
      focused === document.body ||
      (focused instanceof HTMLButtonElement &&
        focused.disabled &&
        pagerRef.current?.contains(focused) === true);

    if (pagerPressedRef.current && (atFirstPage || atLastPage) && lostFocus) {
      pagerRef.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
    }

    pagerPressedRef.current = false;
  }, [atFirstPage, atLastPage]);

  useEffect(() => {
    if (
      focusSearchWhenBelowRef.current === null ||
      filtered.length >= focusSearchWhenBelowRef.current
    ) {
      return;
    }

    focusSearchWhenBelowRef.current = null;

    if (
      document.activeElement === null ||
      document.activeElement === document.body
    ) {
      searchInputRef.current?.focus();
    }
  }, [filtered.length]);

  const closeEditor = (accountId: BillingAccountId, restoreFocus = true) => {
    setExpandedId((current) => (current === accountId ? null : current));

    if (restoreFocus) {
      requestAnimationFrame(() => {
        const manageButton = manageButtonRefs.current.get(accountId);

        if (manageButton) {
          manageButton.focus();
        } else {
          searchInputRef.current?.focus();
        }
      });
    }
  };

  const body = (() => {
    if (loadingFirstTime(accountsQuery)) {
      return (
        <div className="flex min-h-24 items-center justify-center py-6">
          <output className="sr-only">Loading billing accounts…</output>
          <PatchLoader />
        </div>
      );
    }

    if (
      failedWithoutRealData(accountsQuery) ||
      accountsQuery.data === undefined
    ) {
      return (
        <TableRegion label="Billing accounts">
          <LoadFailed
            onRetry={() => {
              void accountsQuery.refetch();
            }}
            retrying={accountsQuery.isFetching}
            title="Billing accounts didn’t load"
          />
        </TableRegion>
      );
    }

    if (accounts.length === 0) {
      return (
        <TableRegion label="Billing accounts">
          <EmptyState
            description="No hosted billing accounts have been created on this install yet."
            title="No billing accounts"
          />
        </TableRegion>
      );
    }

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <search className="relative min-w-0 flex-1">
            <MagnifyingGlassIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
            />
            <Input
              aria-label="Search billing accounts"
              className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
              }}
              placeholder="Search by owner email or bac_ ID"
              ref={searchInputRef}
              type="search"
              value={search}
            />
            {search === "" ? null : (
              <button
                aria-label="Clear billing account search"
                className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
                onClick={() => {
                  setSearch("");
                  setPage(0);
                  searchInputRef.current?.focus();
                }}
                type="button"
              >
                <XIcon aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </search>
          <div className="w-full shrink-0 sm:w-48">
            <LabeledSelect
              aria-label="Filter by status"
              className="w-full"
              items={STATUS_FILTER_ITEMS}
              onValueChange={(next) => {
                if (isStatusFilter(next)) {
                  setStatusFilter(next);
                  setPage(0);
                }
              }}
              value={statusFilter}
            >
              {STATUS_FILTER_OPTIONS.map((option) => (
                <LabeledSelect.Option key={option} value={option}>
                  {STATUS_FILTER_ITEMS[option]}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
        </div>

        {[...verifyErrors.entries()].map(([accountId, error]) => (
          <Banner
            icon={<WarningCircleIcon />}
            key={accountId}
            role="alert"
            title={instanceBillingErrorMessage(
              error,
              "Mailquilt couldn’t update high-volume verification. Check your connection, then try again."
            )}
            variant="error"
          />
        ))}

        {filtered.length === 0 ? (
          <TableRegion bordered label="Billing accounts">
            <EmptyState
              actions={
                <Button
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                    setPage(0);
                    searchInputRef.current?.focus();
                  }}
                  type="button"
                  variant="secondary"
                >
                  Clear filters
                </Button>
              }
              description="No billing accounts match your search or status filter."
              title="No matching billing accounts"
            />
          </TableRegion>
        ) : (
          <LayerCard className="overflow-hidden">
            <div className="divide-y divide-kumo-hairline">
              {pageRows.map((account) => {
                const isExpanded = expandedId === account.id;

                return (
                  <BillingAccountRow
                    account={account}
                    isExpanded={isExpanded}
                    key={account.id}
                    manageButtonRef={(node) => {
                      manageButtonRefs.current.set(account.id, node);
                    }}
                    onApproveError={(accountId, error) => {
                      focusSearchWhenBelowRef.current = null;
                      setVerifyErrors((current) => {
                        const updated = new Map(current);
                        updated.set(accountId, error);

                        return updated;
                      });
                    }}
                    onApproveStart={(accountId) => {
                      setVerifyErrors((current) => {
                        if (!current.has(accountId)) {
                          return current;
                        }

                        const updated = new Map(current);
                        updated.delete(accountId);

                        return updated;
                      });

                      focusSearchWhenBelowRef.current =
                        statusFilter === "verification_requested" ||
                        normalizedQuery !== ""
                          ? filtered.length
                          : null;
                    }}
                    onCloseEditor={() => closeEditor(account.id, true)}
                    onRequestEndBeta={(trigger) => {
                      endBetaTriggerRef.current = trigger;
                      setEndBetaTarget(account);
                      endBetaDialog.setOpen(true);
                    }}
                    onRequestRevoke={(trigger) => {
                      revokeTriggerRef.current =
                        trigger ?? switchRefs.current.get(account.id) ?? null;
                      setRevokeTarget(account);
                      revokeDialog.setOpen(true);
                    }}
                    onToggleExpand={() => {
                      setExpandedId(isExpanded ? null : account.id);
                    }}
                    switchRef={(node) => {
                      switchRefs.current.set(account.id, node);
                    }}
                  />
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-kumo-hairline px-4 py-2.5 text-xs text-kumo-subtle">
              <span className="tabular-nums">
                {formatCount(rangeStart)}–{formatCount(rangeEnd)} of{" "}
                {formatCount(filtered.length)}{" "}
                {filtered.length === 1 ? "billing account" : "billing accounts"}
              </span>
              {totalPages > 1 ? (
                <div className="flex items-center gap-1" ref={pagerRef}>
                  <Button
                    aria-label="Previous billing accounts page"
                    className="size-7 justify-center px-0"
                    disabled={atFirstPage}
                    onClick={() => {
                      pagerPressedRef.current = true;
                      setPage((current) => Math.max(0, current - 1));
                    }}
                    size="xs"
                    type="button"
                    variant="secondary"
                  >
                    <CaretLeftIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    aria-label="Next billing accounts page"
                    className="size-7 justify-center px-0"
                    disabled={atLastPage}
                    onClick={() => {
                      pagerPressedRef.current = true;
                      setPage((current) =>
                        Math.min(totalPages - 1, current + 1)
                      );
                    }}
                    size="xs"
                    type="button"
                    variant="secondary"
                  >
                    <CaretRightIcon aria-hidden="true" className="size-3.5" />
                  </Button>
                </div>
              ) : null}
            </div>
          </LayerCard>
        )}
      </div>
    );
  })();

  return (
    <SettingsSection
      about="Hosted billing accounts on this install. Grant comped beta access, set beta send limits, or approve volume past 10M emails/month."
      title={
        accountsQuery.data ? (
          <>
            Billing accounts{" "}
            <span className="mq-tone">{formatCount(accounts.length)}</span>
          </>
        ) : (
          "Billing accounts"
        )
      }
    >
      {body}
      <RevokeHighVolumeVerificationDialog
        account={revokeTarget}
        finalFocus={revokeTriggerRef}
        key={revokeDialog.key}
        onCompleted={() => {
          if (statusFilter === "verification_requested") {
            revokeTriggerRef.current = searchInputRef.current;
          }
        }}
        onExited={() => {
          setRevokeTarget(null);
          revokeDialog.handleExited();
        }}
        onOpenChange={revokeDialog.handleOpenChange}
        open={revokeDialog.open}
      />
      <EndBetaAccessDialog
        account={endBetaTarget}
        finalFocus={endBetaTriggerRef}
        key={endBetaDialog.key}
        onCompleted={() => {
          if (endBetaTarget !== null) {
            endBetaTriggerRef.current =
              statusFilter === "beta"
                ? searchInputRef.current
                : (manageButtonRefs.current.get(endBetaTarget.id) ?? null);
            closeEditor(endBetaTarget.id, statusFilter !== "beta");
          }
        }}
        onExited={() => {
          setEndBetaTarget(null);
          endBetaDialog.handleExited();
        }}
        onOpenChange={endBetaDialog.handleOpenChange}
        open={endBetaDialog.open}
      />
    </SettingsSection>
  );
};
