import { Select } from "@cloudflare/kumo";
import { Predicate } from "effect";
import type { AriaAttributes, ComponentProps } from "react";

type KumoSelectProps = ComponentProps<typeof Select>;

type TriggerAriaProps = Pick<
  AriaAttributes,
  "aria-describedby" | "aria-invalid"
> & {
  /** Opt in to 44px height and 16px text on phones and coarse pointers. */
  readonly touchTall?: boolean;
};

const TOUCH_TALL_CLASSES =
  "max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

type LabeledSelectWithItems = Omit<KumoSelectProps, "items"> &
  TriggerAriaProps & {
    readonly items: NonNullable<KumoSelectProps["items"]>;
  };

type LabeledSelectWithRenderValue = Omit<KumoSelectProps, "renderValue"> &
  TriggerAriaProps & {
    readonly renderValue: NonNullable<KumoSelectProps["renderValue"]>;
  };

/**
 * Props for `LabeledSelect`: requires either `items` or `renderValue` so
 * Kumo's trigger never falls back to displaying raw sentinel values or codes.
 */
export type LabeledSelectProps =
  | LabeledSelectWithItems
  | LabeledSelectWithRenderValue;

const mergeDescribedBy = (
  existing: string | undefined,
  added: string | undefined
) => {
  if (existing === undefined || existing.trim() === "") {
    return added;
  }

  if (added === undefined || added.trim() === "") {
    return existing;
  }

  return `${existing} ${added}`;
};

const LabeledSelectRoot = ({
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  className,
  render,
  touchTall = false,
  ...rest
}: LabeledSelectProps) => {
  const hasTriggerAria =
    ariaDescribedBy !== undefined || ariaInvalid !== undefined;

  const mergedClassName = [
    "min-w-0 max-w-full",
    touchTall ? TOUCH_TALL_CLASSES : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const mergedRender: KumoSelectProps["render"] = hasTriggerAria
    ? (triggerProps, state) => {
        const describedBy = mergeDescribedBy(
          triggerProps["aria-describedby"],
          ariaDescribedBy
        );

        const nextProps = { ...triggerProps };

        if (describedBy !== undefined) {
          nextProps["aria-describedby"] = describedBy;
        }

        if (ariaInvalid !== undefined) {
          nextProps["aria-invalid"] = ariaInvalid;
        }

        if (Predicate.isFunction(render)) {
          return render(nextProps, state);
        }

        return <button {...nextProps} type="button" />;
      }
    : render;

  return <Select {...rest} className={mergedClassName} render={mergedRender} />;
};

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
