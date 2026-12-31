import { Banner, Button, LayerCard } from "@cloudflare/kumo";
import {
  AB_TEST_RECOMMENDED_PER_VARIANT,
  assessAbTestResultConfidence,
  PlanVolumeLimitReached,
} from "@repo/domain";
import type {
  AbVariantId,
  Campaign,
  CampaignAbReport,
  CampaignAbVariantReport,
  OrganizationId,
} from "@repo/domain";
import { Array as Arr, DateTime, Order } from "effect";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { Table } from "../layout/table.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { usePickCampaignAbWinner } from "./campaigns-api.ts";

const ONE_HUNDRED = 100;
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;

const formatCtrPct = (ctr: number) => `${(ctr * ONE_HUNDRED).toFixed(1)}%`;

const formatRemainingWindow = (evaluationAt: DateTime.Utc | null) => {
  if (evaluationAt === null) {
    return null;
  }

  const diffMs = DateTime.toEpochMillis(evaluationAt) - Date.now();

  if (diffMs <= 0) {
    return "shortly";
  }

  const totalMinutes = Math.max(1, Math.ceil(diffMs / MS_PER_MINUTE));
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const minutes = totalMinutes % MINUTES_PER_HOUR;

  if (hours === 0) {
    return `in ${minutes}m`;
  }

  if (minutes === 0) {
    return `in ${hours}h`;
  }

  return `in ${hours}h ${minutes}m`;
};

const compareVariantsByCtrDesc = Order.make<CampaignAbVariantReport>(
  (left, right) => {
    if (left.verifiedHumanCtr !== right.verifiedHumanCtr) {
      return left.verifiedHumanCtr > right.verifiedHumanCtr ? -1 : 1;
    }

    if (left.humanClicked !== right.humanClicked) {
      return left.humanClicked > right.humanClicked ? -1 : 1;
    }

    return 0;
  }
);

const leadingVariantOf = (variants: readonly CampaignAbVariantReport[]) => {
  if (variants.length < 2) {
    return null;
  }

  const [first, second] = Arr.sort(variants, compareVariantsByCtrDesc);

  if (
    first === undefined ||
    second === undefined ||
    first.delivered === 0 ||
    first.verifiedHumanCtr <= second.verifiedHumanCtr
  ) {
    return null;
  }

  return {
    deltaPp: (first.verifiedHumanCtr - second.verifiedHumanCtr) * ONE_HUNDRED,
    variantId: first.variantId,
  };
};

const abSummarySubtitle = (campaign: Campaign, ab: CampaignAbReport) => {
  const totalRecipients = campaign.recipients.total;
  const testSent = ab.variants.reduce((sum, v) => sum + v.sent, 0);

  if (ab.winnerVariantId !== null) {
    const winner = ab.variants.find((v) => v.variantId === ab.winnerVariantId);

    const [runnerUp] = Arr.sort(
      ab.variants.filter((v) => v.variantId !== ab.winnerVariantId),
      compareVariantsByCtrDesc
    );

    const deltaPp =
      winner !== undefined && runnerUp !== undefined
        ? (winner.verifiedHumanCtr - runnerUp.verifiedHumanCtr) * ONE_HUNDRED
        : 0;

    const method =
      ab.winnerSelectedBy === "manual" ? "manually" : "automatically";

    const holdoutLabel = `Holdout of ${formatCount(ab.holdout.total)} ${ab.holdout.total === 1 ? "contact" : "contacts"}`;

    const deliveryClause = (() => {
      if (ab.phase === "completed") {
        return `${holdoutLabel} sent ${method}.`;
      }

      if (campaign.status === "cancelled") {
        return `${holdoutLabel} cancelled before finishing.`;
      }

      if (campaign.status === "paused" || ab.phase === "halted") {
        return `${holdoutLabel} paused until this campaign resumes.`;
      }

      return `${holdoutLabel} sending ${method}.`;
    })();

    if (deltaPp > 0.05) {
      return `Variant ${ab.winnerVariantId} won by +${deltaPp.toFixed(1)} pp verified human CTR. ${deliveryClause}`;
    }

    return `Variant ${ab.winnerVariantId} selected ${method}. ${deliveryClause}`;
  }

  if (campaign.status === "cancelled") {
    return `Testing ${ab.samplePercent}% of audience (${formatCount(testSent)} of ${formatCount(totalRecipients)} sent). Campaign cancelled before holdout was sent.`;
  }

  if (ab.phase === "halted") {
    return `Testing ${ab.samplePercent}% of audience (${formatCount(testSent)} of ${formatCount(totalRecipients)} sent). Holdout paused until this campaign resumes.`;
  }

  if (ab.winningMetric === "manual") {
    return `Testing ${ab.samplePercent}% of audience (${formatCount(testSent)} of ${formatCount(totalRecipients)} sent). Waiting for manual winner selection.`;
  }

  const remaining = formatRemainingWindow(ab.evaluationAt);

  if (remaining !== null) {
    return `Testing ${ab.samplePercent}% of audience (${formatCount(testSent)} of ${formatCount(totalRecipients)} sent). Winner chosen automatically ${remaining}.`;
  }

  const windowText = `${ab.evaluationWindowHours} ${ab.evaluationWindowHours === 1 ? "hour" : "hours"}`;

  return `Testing ${ab.samplePercent}% of audience (${formatCount(testSent)} of ${formatCount(totalRecipients)} sent). Winner chosen automatically ${windowText} after test sends complete.`;
};

const abConfidenceNote = (
  ab: CampaignAbReport,
  campaignStatus: Campaign["status"],
  confidence: ReturnType<typeof assessAbTestResultConfidence>
) => {
  if (confidence.minVariantDelivered <= 0) {
    return null;
  }

  if (confidence.level === "insufficient_data") {
    if (ab.winnerVariantId !== null && ab.winnerSelectedBy === "auto") {
      return "No verified human clicks were recorded in the test slice, so the winner fell back to tie-break order.";
    }

    return null;
  }

  if (confidence.level === "likely_noise") {
    const minDelivered = formatCount(confidence.minVariantDelivered);

    const isTerminal =
      ab.phase === "completed" || campaignStatus === "cancelled";

    const yetSuffix = isTerminal ? "" : " yet";

    const scopeLabel =
      ab.variants.length > 2 ? "across the top two variants" : "per variant";

    if (confidence.zScore === 0) {
      return `No verified human CTR difference across ${minDelivered}+ delivered ${scopeLabel}${yetSuffix}, so the result isn’t statistically conclusive.`;
    }

    if (confidence.minVariantDelivered < AB_TEST_RECOMMENDED_PER_VARIANT) {
      return `Small sample signal: the difference across ${minDelivered}+ delivered ${scopeLabel} isn’t statistically conclusive${yetSuffix}.`;
    }

    return `Close result: the difference across ${minDelivered}+ delivered ${scopeLabel} is within normal variation and isn’t statistically conclusive${yetSuffix}.`;
  }

  return null;
};

const VariantStatusCell = ({
  ab,
  isLeading,
  variant,
}: {
  readonly ab: CampaignAbReport;
  readonly isLeading: boolean;
  readonly variant: CampaignAbVariantReport;
}) => {
  if (ab.winnerVariantId !== null) {
    if (ab.winnerVariantId === variant.variantId) {
      return <SquareChip tone="strong">Winner</SquareChip>;
    }

    return <SquareChip>Test only</SquareChip>;
  }

  if (isLeading) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
        <QuiltStatusBlock tone="ink" />
        <span>Leading</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
      <QuiltStatusBlock tone="grey" />
      <span>Testing</span>
    </span>
  );
};

const HoldoutStatusCell = ({
  ab,
  campaignStatus,
}: {
  readonly ab: CampaignAbReport;
  readonly campaignStatus: Campaign["status"];
}) => {
  if (ab.winnerVariantId === null) {
    let label = "Waiting";

    if (campaignStatus === "cancelled") {
      label = "Cancelled";
    } else if (ab.phase === "halted") {
      label = "Paused";
    }

    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
        <QuiltStatusBlock tone="slot" />
        <span>{label}</span>
      </span>
    );
  }

  if (ab.phase === "completed") {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
        <QuiltStatusBlock tone="ok" />
        <span>Delivered</span>
      </span>
    );
  }

  if (campaignStatus === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
        <QuiltStatusBlock tone="slot" />
        <span>Cancelled</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-sm text-kumo-strong">
      <QuiltStatusBlock tone="ink" />
      <span>{ab.phase === "halted" ? "Paused" : "Sending"}</span>
    </span>
  );
};

const PickWinnerDialog = ({
  ab,
  campaignId,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organizationId,
}: {
  readonly ab: CampaignAbReport;
  readonly campaignId: Campaign["id"];
  readonly finalFocus: React.RefObject<HTMLButtonElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
}) => {
  const leading = leadingVariantOf(ab.variants);
  const defaultVariant = leading?.variantId ?? ab.variants[0]?.variantId ?? "A";
  const [selected, setSelected] = useState<AbVariantId>(defaultVariant);
  const formId = useId();
  const pickMutation = usePickCampaignAbWinner(organizationId, campaignId);
  const toast = useConfirmationToast();

  const errorMessage =
    pickMutation.error === null
      ? undefined
      : matchApiError(pickMutation.error, {
          fallback:
            "Couldn’t lock the winner right now. Check your connection and try again.",
          overrides: {
            CampaignAbWinnerAlreadySelected:
              "A winner has already been selected for this campaign.",
            CampaignNotSending:
              "This campaign is no longer actively sending, so a winner can’t be picked.",
            OrganizationSuspended:
              "This organization is suspended and cannot send email.",
            PlanVolumeLimitReached: (failure) =>
              failure instanceof PlanVolumeLimitReached
                ? planVolumeLimitMessage(failure)
                : "Your monthly send cap has been reached. Review Billing to upgrade or add capacity.",
          },
        });

  return (
    <ActionDialog
      actionLabel="Send winner to holdout"
      busy={pickMutation.isPending}
      description={`Choose which variant to send to the remaining ${formatCount(ab.holdout.total)} holdout ${ab.holdout.total === 1 ? "contact" : "contacts"}. Once locked, this cannot be undone.`}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Pick A/B test winner"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (pickMutation.isPending) {
            return;
          }

          pickMutation.mutate(selected, {
            onSuccess: () => {
              onOpenChange(false);
              toast.add({
                title: `Variant ${selected} locked as winner`,
              });
            },
          });
        }}
      >
        {errorMessage === undefined ? null : (
          <Banner role="alert" title={errorMessage} variant="error" />
        )}

        <CardRadioGroup
          aria-label="Winning variant"
          className="flex flex-col gap-2"
          name="abWinnerVariant"
          onValueChange={(value) => {
            if (value === "A" || value === "B" || value === "C") {
              setSelected(value);
            }
          }}
          value={selected}
        >
          {ab.variants.map((variant) => (
            <Radio.Item
              description={`${variant.subject} (${formatCtrPct(variant.verifiedHumanCtr)} verified human CTR, ${formatCount(variant.delivered)} delivered)`}
              key={variant.variantId}
              label={`Variant ${variant.variantId}`}
              value={variant.variantId}
            />
          ))}
        </CardRadioGroup>
      </form>
    </ActionDialog>
  );
};

/**
 * Campaign A/B test comparison ledger matching `.mq-isp-table` geometry on
 * desktop (7 columns) and stacked labeled cards on phones with 0px overflow.
 */
export const AbTestComparisonLedger = ({
  ab,
  campaign,
  organizationId,
}: {
  readonly ab: CampaignAbReport;
  readonly campaign: Campaign;
  readonly organizationId: OrganizationId;
}) => {
  const pickDialog = useDialog();
  const pickButtonRef = useRef<HTMLButtonElement | null>(null);

  const confidenceNote = abConfidenceNote(
    ab,
    campaign.status,
    assessAbTestResultConfidence(ab.variants)
  );

  const canPickWinner =
    campaign.status === "sending" && ab.winnerVariantId === null;

  const leading =
    ab.winnerVariantId === null ? leadingVariantOf(ab.variants) : null;

  const winnerDeltaPp = (() => {
    if (ab.winnerVariantId === null) {
      return null;
    }

    const winner = ab.variants.find((v) => v.variantId === ab.winnerVariantId);

    const [runnerUp] = Arr.sort(
      ab.variants.filter((v) => v.variantId !== ab.winnerVariantId),
      compareVariantsByCtrDesc
    );

    if (winner === undefined || runnerUp === undefined) {
      return null;
    }

    const delta =
      (winner.verifiedHumanCtr - runnerUp.verifiedHumanCtr) * ONE_HUNDRED;

    return delta > 0.05 ? delta : null;
  })();

  const holdoutPct = 100 - ab.samplePercent;
  const windowText = `${ab.evaluationWindowHours}h`;

  let holdoutSubtitle = `Delivered automatically after ${windowText} test window`;

  if (ab.winnerVariantId === null) {
    holdoutSubtitle =
      campaign.status === "cancelled"
        ? `${formatCount(ab.holdout.total)} recipients left unsent`
        : `${formatCount(ab.holdout.total)} recipients waiting for winning variant`;
  } else if (campaign.status === "cancelled" && ab.phase !== "completed") {
    holdoutSubtitle = "Stopped before all holdout emails finished sending";
  } else if (ab.winnerSelectedBy === "manual") {
    holdoutSubtitle = "Delivered after manual winner selection";
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-kumo-strong">
            A/B test comparison
          </h2>
          <p className="mt-0.5 text-sm text-pretty text-kumo-subtle tabular-nums">
            {abSummarySubtitle(campaign, ab)}
          </p>
          {confidenceNote === null ? null : (
            <p className="mt-1 text-xs leading-snug text-pretty text-kumo-subtle tabular-nums">
              {confidenceNote}
            </p>
          )}
        </div>

        {canPickWinner ? (
          <Button
            className="h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
            onClick={() => pickDialog.setOpen(true)}
            ref={pickButtonRef}
            type="button"
            variant="secondary"
          >
            Pick winner now
          </Button>
        ) : null}
      </div>

      <LayerCard className="overflow-hidden">
        <Table aria-label="A/B test comparison" className="mq-isp-table">
          <Table.Header>
            <Table.Row>
              <Table.Head className="px-4 py-2.5 text-left text-xs font-medium text-kumo-subtle">
                Variant
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right text-xs font-medium whitespace-nowrap text-kumo-subtle">
                Delivered
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right text-xs font-medium whitespace-nowrap text-kumo-subtle">
                Verified human CTR
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right text-xs font-medium whitespace-nowrap text-kumo-subtle">
                Raw clicks
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right text-xs font-medium whitespace-nowrap text-kumo-subtle">
                Unsubscribes
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right text-xs font-medium whitespace-nowrap text-kumo-subtle">
                Bounces / complaints
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right text-xs font-medium whitespace-nowrap text-kumo-subtle">
                Status
              </Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {ab.variants.map((variant) => {
              const isWinner = ab.winnerVariantId === variant.variantId;
              const isLeading = leading?.variantId === variant.variantId;

              return (
                <Table.Row key={variant.variantId}>
                  <Table.Cell
                    className="px-4 py-3 text-left align-middle"
                    data-col="variant"
                  >
                    <p className="text-sm font-semibold text-kumo-strong">
                      {`Variant ${variant.variantId}`}
                    </p>
                    <p className="mt-0.5 text-xs break-words text-kumo-subtle">
                      {variant.subject}
                    </p>
                  </Table.Cell>

                  <Table.Cell
                    className="px-4 py-3 text-right align-middle text-sm font-medium whitespace-nowrap text-kumo-strong tabular-nums"
                    data-col="delivered"
                  >
                    <span
                      aria-hidden="true"
                      className="block text-xs font-normal text-kumo-subtle sm:hidden"
                    >
                      Delivered
                    </span>
                    {formatCount(variant.delivered)}
                  </Table.Cell>

                  <Table.Cell
                    className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap tabular-nums"
                    data-col="ctr"
                  >
                    <span
                      aria-hidden="true"
                      className="block text-xs text-kumo-subtle sm:hidden"
                    >
                      Verified human CTR
                    </span>
                    <span className="font-semibold text-kumo-strong">
                      {formatCtrPct(variant.verifiedHumanCtr)}
                    </span>
                    {isWinner && winnerDeltaPp !== null ? (
                      <span className="ml-1.5 text-xs text-kumo-subtle">
                        {`(+${winnerDeltaPp.toFixed(1)} pp)`}
                      </span>
                    ) : null}
                  </Table.Cell>

                  <Table.Cell
                    className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap text-kumo-default tabular-nums"
                    data-col="rawClicks"
                  >
                    <span
                      aria-hidden="true"
                      className="block text-xs text-kumo-subtle sm:hidden"
                    >
                      Raw clicks
                    </span>
                    {formatCount(variant.rawClicked)}
                  </Table.Cell>

                  <Table.Cell
                    className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap text-kumo-default tabular-nums"
                    data-col="unsubscribes"
                  >
                    <span
                      aria-hidden="true"
                      className="block text-xs text-kumo-subtle sm:hidden"
                    >
                      Unsubscribes
                    </span>
                    {formatCount(variant.unsubscribed)}
                  </Table.Cell>

                  <Table.Cell
                    className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap text-kumo-default tabular-nums"
                    data-col="bounces"
                  >
                    <span
                      aria-hidden="true"
                      className="block text-xs text-kumo-subtle sm:hidden"
                    >
                      Bounces / complaints
                    </span>
                    {`${formatCount(variant.bounced)} / ${formatCount(variant.complained)}`}
                  </Table.Cell>

                  <Table.Cell
                    className="px-4 py-3 text-right align-middle whitespace-nowrap"
                    data-col="status"
                  >
                    <span
                      aria-hidden="true"
                      className="mb-0.5 block text-xs text-kumo-subtle sm:hidden"
                    >
                      Status
                    </span>
                    <VariantStatusCell
                      ab={ab}
                      isLeading={isLeading}
                      variant={variant}
                    />
                  </Table.Cell>
                </Table.Row>
              );
            })}

            <Table.Row>
              <Table.Cell
                className="px-4 py-3 text-left align-middle"
                data-col="variant"
              >
                <p className="text-sm font-semibold text-kumo-strong">
                  {ab.winnerVariantId === null
                    ? `Holdout (${holdoutPct}%)`
                    : `Holdout (Variant ${ab.winnerVariantId})`}
                </p>
                <p className="mt-0.5 text-xs text-kumo-subtle tabular-nums">
                  {holdoutSubtitle}
                </p>
              </Table.Cell>

              <Table.Cell
                className="px-4 py-3 text-right align-middle text-sm font-medium whitespace-nowrap text-kumo-strong tabular-nums"
                data-col="delivered"
              >
                <span
                  aria-hidden="true"
                  className="block text-xs font-normal text-kumo-subtle sm:hidden"
                >
                  Delivered
                </span>
                {formatCount(ab.holdout.delivered)}
              </Table.Cell>

              <Table.Cell
                className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap tabular-nums"
                data-col="ctr"
              >
                <span
                  aria-hidden="true"
                  className="block text-xs text-kumo-subtle sm:hidden"
                >
                  Verified human CTR
                </span>
                {ab.winnerVariantId === null ? (
                  <span className="text-kumo-subtle">Pending</span>
                ) : (
                  <span className="font-semibold text-kumo-strong">
                    {formatCtrPct(ab.holdout.verifiedHumanCtr)}
                  </span>
                )}
              </Table.Cell>

              <Table.Cell
                className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap text-kumo-default tabular-nums"
                data-col="rawClicks"
              >
                <span
                  aria-hidden="true"
                  className="block text-xs text-kumo-subtle sm:hidden"
                >
                  Raw clicks
                </span>
                {formatCount(ab.holdout.rawClicked)}
              </Table.Cell>

              <Table.Cell
                className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap text-kumo-default tabular-nums"
                data-col="unsubscribes"
              >
                <span
                  aria-hidden="true"
                  className="block text-xs text-kumo-subtle sm:hidden"
                >
                  Unsubscribes
                </span>
                {formatCount(ab.holdout.unsubscribed)}
              </Table.Cell>

              <Table.Cell
                className="px-4 py-3 text-right align-middle text-sm whitespace-nowrap text-kumo-default tabular-nums"
                data-col="bounces"
              >
                <span
                  aria-hidden="true"
                  className="block text-xs text-kumo-subtle sm:hidden"
                >
                  Bounces / complaints
                </span>
                {`${formatCount(ab.holdout.bounced)} / ${formatCount(ab.holdout.complained)}`}
              </Table.Cell>

              <Table.Cell
                className="px-4 py-3 text-right align-middle whitespace-nowrap"
                data-col="status"
              >
                <span
                  aria-hidden="true"
                  className="mb-0.5 block text-xs text-kumo-subtle sm:hidden"
                >
                  Status
                </span>
                <HoldoutStatusCell ab={ab} campaignStatus={campaign.status} />
              </Table.Cell>
            </Table.Row>
          </Table.Body>
        </Table>
      </LayerCard>

      {canPickWinner ? (
        <PickWinnerDialog
          ab={ab}
          campaignId={campaign.id}
          finalFocus={pickButtonRef}
          key={pickDialog.key}
          onExited={pickDialog.handleExited}
          onOpenChange={pickDialog.handleOpenChange}
          open={pickDialog.open}
          organizationId={organizationId}
        />
      ) : null}
    </div>
  );
};
