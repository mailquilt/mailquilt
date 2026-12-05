import { Select } from "@cloudflare/kumo";
import type { ComponentProps } from "react";

type KumoSelectProps = ComponentProps<typeof Select>;

type LabeledSelectWithItems = Omit<KumoSelectProps, "items"> & {
  readonly items: NonNullable<KumoSelectProps["items"]>;
};

type LabeledSelectWithRenderValue = Omit<KumoSelectProps, "renderValue"> & {
  readonly renderValue: NonNullable<KumoSelectProps["renderValue"]>;
};

/**
 * Props for `LabeledSelect`: requires either `items` or `renderValue` so
 * Kumo's trigger never falls back to displaying raw sentinel values or codes.
 */
export type LabeledSelectProps =
  | LabeledSelectWithItems
  | LabeledSelectWithRenderValue;

const LabeledSelectRoot = (props: LabeledSelectProps) => <Select {...props} />;

/**
 * Wraps Kumo's `Select` with a compile-time requirement for `items` or
 * `renderValue`, preventing raw sentinel strings or internal codes from
 * appearing in the trigger.
 */
export const LabeledSelect = Object.assign(LabeledSelectRoot, {
  Group: Select.Group,
  GroupLabel: Select.GroupLabel,
  Option: Select.Option,
  Separator: Select.Separator,
});
