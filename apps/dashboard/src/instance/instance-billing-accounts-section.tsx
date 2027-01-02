import { Banner, Button, Input, LayerCard, Switch } from "@cloudflare/kumo";
import {
  MAX_CONTACT_SEARCH_LENGTH,
  SetBillingAccountBetaInput,
} from "@repo/domain";
import type {
  BillingAccountId,
  BillingStatus,
  InstanceBillingAccount,
  InstanceBillingAccountPage,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import type { RefObject } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatCappedCount, formatCount } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { instanceBillingErrorMessage } from "../billing/billing-errors.ts";
import {
  formatShortBillingDate,
  planDefinition,
} from "../billing/billing-plans.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { useT } from "../i18n/i18n-context.tsx";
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
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import {
  useInstanceBillingAccounts,
  useSetBillingAccountBeta,
  useSetBillingAccountHighVolumeVerification,
} from "./instance-api.ts";

type StatusFilter = "all" | "verification_requested" | BillingStatus;

const SEARCH_DEBOUNCE_MS = 250;
const DIGITS_AND_COMMAS = /^[\d,\s]+$/u;
const COMMAS_AND_SPACES = /[,\s]+/gu;

const normalizeBillingSearch = (raw: string) => {
  const cleaned = raw.replaceAll("\0", "").trim();

  if (cleaned === "") {
    return;
  }

  return cleaned.slice(0, MAX_CONTACT_SEARCH_LENGTH);
};

const formatBillingAccountsPagerSummary = (input: {
  readonly shown: number;
  readonly start: number;
  readonly total: number;
  readonly totalCapped: boolean;
}) => {
  const formattedTotal = formatCappedCount(input.total, input.totalCapped);

  if (input.totalCapped && input.start >= input.total) {
    return `Showing ${formatCount(input.shown)} of ${formattedTotal} billing accounts`;
  }

  const rangeStart = input.shown === 0 ? 0 : input.start + 1;
  const rangeEnd = input.start + input.shown;

  const noun =
    input.total === 1 && !input.totalCapped
      ? "billing account"
      : "billing accounts";

  return `${formatCount(rangeStart)}–${formatCount(rangeEnd)} of ${formattedTotal} ${noun}`;
};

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
  readonly onApproveError: () => void;
  readonly onApproveStart: () => void;
  readonly onCloseEditor: () => void;
  readonly onRequestEndBeta: (trigger: HTMLElement | null) => void;
  readonly onRequestRevoke: (trigger: HTMLElement | null) => void;
  readonly onToggleExpand: () => void;
  readonly switchRef: (node: HTMLElement | null) => void;
}) => {
  const verify = useSetBillingAccountHighVolumeVerification();
  const toasts = useConfirmationToast();

  const verifyProblem = useProblemToast(
    `billing-account-verify-${account.id}`,
    account.highVolumeVerifiedAt !== null
  );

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

                verifyProblem.clear();
                onApproveStart();
                verify.mutate(
                  {
                    billingAccountId: account.id,
                    verified: true,
                  },
                  {
                    onError: (error) => {
                      onApproveError();
                      verifyProblem.show({
                        description: instanceBillingErrorMessage(
                          error,
                          "Mailquilt couldn’t update high-volume verification. Check your connection, then try again."
                        ),
                        title: `Couldn’t verify ${label}`,
                      });
                    },
                    onSuccess: () => {
                      verifyProblem.clear();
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

const cursorToParams = (cursor: PageCursor<BillingAccountId> | undefined) => {
  if (cursor === undefined) {
    return { after: undefined, before: undefined };
  }

  return "after" in cursor
    ? { after: cursor.after, before: undefined }
    : { after: undefined, before: cursor.before };
};

const BillingAccountsToolbar = ({
  onClearSearch,
  onSearchChange,
  onSearchSubmit,
  onStatusChange,
  search,
  searchInputRef,
  statusFilter,
}: {
  readonly onClearSearch: () => void;
  readonly onSearchChange: (next: string) => void;
  readonly onSearchSubmit: () => void;
  readonly onStatusChange: (next: StatusFilter) => void;
  readonly search: string;
  readonly searchInputRef: RefObject<HTMLInputElement | null>;
  readonly statusFilter: StatusFilter;
}) => (
  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
    <search className="min-w-0 flex-1">
      <form
        className="relative w-full"
        onSubmit={(event) => {
          event.preventDefault();
          onSearchSubmit();
        }}
      >
        <MagnifyingGlassIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
        />
        <Input
          aria-label="Search billing accounts"
          className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
          maxLength={MAX_CONTACT_SEARCH_LENGTH}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search by owner email or bac_ ID"
          ref={searchInputRef}
          type="search"
          value={search}
        />
        {search === "" ? null : (
          <button
            aria-label="Clear billing account search"
            className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={onClearSearch}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </form>
    </search>
    <div className="w-full shrink-0 sm:w-48">
      <LabeledSelect
        aria-label="Filter by status"
        className="w-full"
        items={STATUS_FILTER_ITEMS}
        onValueChange={(next) => {
          if (isStatusFilter(next)) {
            onStatusChange(next);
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
);

const BillingAccountsPagerFooter = ({
  loading,
  nextCursor,
  onNavigate,
  previousCursor,
  shown,
  start,
  total,
  totalCapped,
}: {
  readonly loading: boolean;
  readonly nextCursor: BillingAccountId | null;
  readonly onNavigate: (cursor: PageCursor<BillingAccountId>) => void;
  readonly previousCursor: BillingAccountId | null;
  readonly shown: number;
  readonly start: number;
  readonly total: number;
  readonly totalCapped: boolean;
}) => {
  const pagerRef = useRef<HTMLDivElement>(null);
  const pagerPressedRef = useRef(false);
  const atFirstPage = previousCursor === null;
  const atLastPage = nextCursor === null;
  const hasMultiplePages = !atFirstPage || !atLastPage;

  // WARNING: reaching the first or last page disables the arrow just pressed, so move focus to the opposite enabled arrow before the browser drops it to document.body.
  useEffect(() => {
    if (loading) {
      return;
    }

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
  }, [atFirstPage, atLastPage, loading]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-kumo-hairline px-4 py-2.5 text-xs text-kumo-subtle">
      <span className="tabular-nums">
        {formatBillingAccountsPagerSummary({
          shown,
          start,
          total,
          totalCapped,
        })}
      </span>
      {hasMultiplePages ? (
        <div className="flex items-center gap-1" ref={pagerRef}>
          <Button
            aria-label="Previous billing accounts page"
            className="size-7 justify-center px-0"
            disabled={atFirstPage || loading}
            onClick={() => {
              if (previousCursor === null || loading) {
                return;
              }

              pagerPressedRef.current = true;
              onNavigate({ before: previousCursor });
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
            disabled={atLastPage || loading}
            onClick={() => {
              if (nextCursor === null || loading) {
                return;
              }

              pagerPressedRef.current = true;
              onNavigate({ after: nextCursor });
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
  );
};

interface UnfilteredBillingSummary {
  readonly total: number;
  readonly totalCapped: boolean;
}

const shouldSyncUnfilteredSummary = (
  isFiltered: boolean,
  isPlaceholderData: boolean,
  pageData: InstanceBillingAccountPage | undefined,
  current: UnfilteredBillingSummary | null
) => {
  if (isFiltered || isPlaceholderData || pageData === undefined) {
    return false;
  }

  const totalCapped = pageData.totalCapped === true;

  return (
    current === null ||
    current.total !== pageData.total ||
    current.totalCapped !== totalCapped
  );
};

const shouldResetStaleBillingCursor = (
  isFiltered: boolean,
  isPlaceholderData: boolean,
  cursor: PageCursor<BillingAccountId> | undefined,
  pageData: InstanceBillingAccountPage | undefined
) =>
  !isFiltered &&
  !isPlaceholderData &&
  cursor !== undefined &&
  pageData !== undefined &&
  pageData.accounts.length === 0 &&
  pageData.total > 0;

/**
 * Instance Settings → Billing accounts section (hosted installs only).
 * Lists cursor-paginated hosted Billing Accounts with server-side search,
 * status filtering, `>10M verified` toggles, and flush inline hairline beta
 * editors (ADR 0008).
 */
export const InstanceBillingAccountsSection = () => {
  const t = useT("settings");

  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState<string | undefined>();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [cursor, setCursor] = useState<PageCursor<BillingAccountId>>();
  const [expandedId, setExpandedId] = useState<BillingAccountId | null>(null);

  const [unfilteredSummary, setUnfilteredSummary] =
    useState<UnfilteredBillingSummary | null>(null);

  const [endBetaTarget, setEndBetaTarget] =
    useState<InstanceBillingAccount | null>(null);

  const [revokeTarget, setRevokeTarget] =
    useState<InstanceBillingAccount | null>(null);

  useEffect(() => {
    const normalized = normalizeBillingSearch(search);

    if (normalized === appliedSearch) {
      return;
    }

    const timer = setTimeout(() => {
      setAppliedSearch(normalized);
      setCursor(undefined);
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [appliedSearch, search]);

  const { after, before } = cursorToParams(cursor);

  const accountsQuery = useInstanceBillingAccounts(true, {
    after,
    before,
    q: appliedSearch,
    status: statusFilter === "all" ? undefined : statusFilter,
  });

  const endBetaDialog = useDialog();
  const revokeDialog = useDialog();
  const endBetaTriggerRef = useRef<HTMLElement | null>(null);
  const revokeTriggerRef = useRef<HTMLElement | null>(null);
  const focusSearchWhenBelowRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const manageButtonRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const switchRefs = useRef(new Map<string, HTMLElement | null>());

  const pageData = accountsQuery.data;
  const pageRows = pageData?.accounts ?? [];
  const total = pageData?.total ?? 0;
  const totalCapped = pageData?.totalCapped === true;
  const isFiltered = appliedSearch !== undefined || statusFilter !== "all";

  if (
    shouldSyncUnfilteredSummary(
      isFiltered,
      accountsQuery.isPlaceholderData,
      pageData,
      unfilteredSummary
    ) &&
    pageData !== undefined
  ) {
    setUnfilteredSummary({ total: pageData.total, totalCapped });
  }

  if (
    shouldResetStaleBillingCursor(
      isFiltered,
      accountsQuery.isPlaceholderData,
      cursor,
      pageData
    )
  ) {
    setCursor(undefined);
  }

  useEffect(() => {
    if (
      focusSearchWhenBelowRef.current === null ||
      total >= focusSearchWhenBelowRef.current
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
  }, [total]);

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

  const resetFilters = () => {
    setSearch("");
    setAppliedSearch(undefined);
    setStatusFilter("all");
    setCursor(undefined);
    searchInputRef.current?.focus();
  };

  const toolbar = (
    <BillingAccountsToolbar
      onClearSearch={() => {
        setSearch("");
        setAppliedSearch(undefined);
        setCursor(undefined);
        searchInputRef.current?.focus();
      }}
      onSearchChange={setSearch}
      onSearchSubmit={() => {
        setAppliedSearch(normalizeBillingSearch(search));
        setCursor(undefined);
      }}
      onStatusChange={(next) => {
        setStatusFilter(next);
        setCursor(undefined);
      }}
      search={search}
      searchInputRef={searchInputRef}
      statusFilter={statusFilter}
    />
  );

  const body = (() => {
    if (loadingFirstTime(accountsQuery)) {
      return (
        <div className="flex min-h-24 items-center justify-center py-6">
          <output className="sr-only">Loading billing accounts…</output>
          <PatchLoader />
        </div>
      );
    }

    if (failedWithoutRealData(accountsQuery) || pageData === undefined) {
      const loadFailed = (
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

      if (unfilteredSummary !== null) {
        return (
          <div className="flex flex-col gap-3">
            {toolbar}
            {loadFailed}
          </div>
        );
      }

      return loadFailed;
    }

    if (!isFiltered && !accountsQuery.isPlaceholderData && total === 0) {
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
        {toolbar}

        {pageRows.length === 0 ? (
          <TableRegion bordered label="Billing accounts">
            <EmptyState
              actions={
                <Button
                  onClick={resetFilters}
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
                    onApproveError={() => {
                      focusSearchWhenBelowRef.current = null;
                    }}
                    onApproveStart={() => {
                      focusSearchWhenBelowRef.current =
                        statusFilter === "verification_requested" ||
                        appliedSearch !== undefined
                          ? total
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

            <BillingAccountsPagerFooter
              loading={accountsQuery.isPlaceholderData}
              nextCursor={pageData.next}
              onNavigate={setCursor}
              previousCursor={pageData.previous}
              shown={pageRows.length}
              start={pageData.start}
              total={total}
              totalCapped={totalCapped}
            />
          </LayerCard>
        )}
      </div>
    );
  })();

  const headerTotal =
    unfilteredSummary ??
    (pageData === undefined
      ? null
      : {
          total: pageData.total,
          totalCapped: pageData.totalCapped === true,
        });

  const revokeLeavesView =
    statusFilter === "verification_requested" || appliedSearch !== undefined;

  const endBetaLeavesView =
    statusFilter === "beta" || appliedSearch !== undefined;

  return (
    <SettingsSection
      about={t("instanceBillingAccountsAbout")}
      title={
        headerTotal === null ? (
          t("instanceBillingAccountsTitle")
        ) : (
          <>
            {t("instanceBillingAccountsTitle")}{" "}
            <span className="mq-tone">
              {formatCappedCount(headerTotal.total, headerTotal.totalCapped)}
            </span>
          </>
        )
      }
    >
      {body}
      <RevokeHighVolumeVerificationDialog
        account={revokeTarget}
        finalFocus={revokeTriggerRef}
        key={revokeDialog.key}
        onCompleted={() => {
          if (revokeLeavesView) {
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
            endBetaTriggerRef.current = endBetaLeavesView
              ? searchInputRef.current
              : (manageButtonRefs.current.get(endBetaTarget.id) ?? null);
            closeEditor(endBetaTarget.id, !endBetaLeavesView);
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
