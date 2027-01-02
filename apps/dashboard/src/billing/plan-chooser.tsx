import { PlanSchema, planSupportsExtraOrganizations } from "@repo/domain";
import type { BillingInterval, Plan } from "@repo/domain";
import { Schema } from "effect";
import { useId } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import {
  formatPlanPrice,
  PLAN_DEFINITIONS,
  planDescription,
} from "./billing-plans.ts";

const INTERVAL_OPTIONS = [
  { id: "monthly", labelKey: "billingIntervalMonthly" },
  { id: "annual", labelKey: "billingIntervalAnnual" },
] as const satisfies readonly {
  readonly id: BillingInterval;
  readonly labelKey: "billingIntervalAnnual" | "billingIntervalMonthly";
}[];

const BillingIntervalToggle = ({
  disabled = false,
  onChange,
  value,
}: {
  readonly disabled?: boolean;
  readonly onChange: (next: BillingInterval) => void;
  readonly value: BillingInterval;
}) => {
  const groupName = useId();
  const t = useT("settings");

  return (
    <fieldset
      className="m-0 inline-flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-kumo-hairline bg-kumo-recessed p-0.5"
      disabled={disabled}
    >
      <legend className="sr-only">{t("billingIntervalLegend")}</legend>
      {INTERVAL_OPTIONS.map((option) => {
        const selected = value === option.id;

        return (
          <label
            className={
              selected
                ? "inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md bg-kumo-base px-3 text-base font-medium text-kumo-strong shadow-xs focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus has-disabled:cursor-not-allowed max-sm:min-h-9"
                : "inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md bg-transparent px-3 text-base font-medium text-kumo-subtle focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus hover:text-kumo-strong has-disabled:cursor-not-allowed has-disabled:hover:text-kumo-subtle max-sm:min-h-9"
            }
            key={option.id}
          >
            <input
              checked={selected}
              className="sr-only"
              name={groupName}
              onChange={() => {
                if (!selected) {
                  onChange(option.id);
                }
              }}
              type="radio"
              value={option.id}
            />
            {t(option.labelKey)}
          </label>
        );
      })}
    </fieldset>
  );
};

/**
 * Hosted Plan picker combining the Monthly/Annual cadence toggle with Kumo's
 * card `Radio.Group` for Starter, Pro, Agency, and Scale.
 */
export const PlanChooser = ({
  disabled = false,
  interval,
  legend = "Choose a plan",
  onIntervalChange,
  onPlanChange,
  organizationCount = 1,
  plan,
}: {
  readonly disabled?: boolean;
  readonly interval: BillingInterval;
  readonly legend?: string;
  readonly onIntervalChange: (interval: BillingInterval) => void;
  readonly onPlanChange: (plan: Plan) => void;
  readonly organizationCount?: number;
  readonly plan: Plan;
}) => (
  <div className="flex flex-col gap-4">
    <BillingIntervalToggle
      disabled={disabled}
      onChange={onIntervalChange}
      value={interval}
    />
    <CardRadioGroup
      disabled={disabled}
      onValueChange={(next) => {
        onPlanChange(Schema.decodeUnknownSync(PlanSchema)(next));
      }}
      value={plan}
    >
      <Radio.Legend className="sr-only">{legend}</Radio.Legend>
      {PLAN_DEFINITIONS.map((def) => {
        const price = formatPlanPrice(def.id, interval);

        const tooManyOrgs =
          !planSupportsExtraOrganizations(def.id) &&
          organizationCount > def.includedOrganizations;

        const baseDescription = planDescription(def.id, interval);

        const description = tooManyOrgs
          ? `${baseDescription}. Requires ${def.includedOrganizations} ${def.includedOrganizations === 1 ? "organization" : "organizations"} (this billing account currently has ${organizationCount}).`
          : baseDescription;

        return (
          <Radio.Item
            description={description}
            disabled={disabled || tooManyOrgs}
            key={def.id}
            label={
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-base">
                <span className="font-medium text-kumo-strong">{def.name}</span>
                <span className="font-medium text-kumo-strong tabular-nums">
                  {price}
                </span>
              </span>
            }
            value={def.id}
          />
        );
      })}
    </CardRadioGroup>
  </div>
);
