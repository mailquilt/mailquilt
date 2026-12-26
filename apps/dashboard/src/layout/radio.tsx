import { Radio as KumoRadio } from "@cloudflare/kumo";
import type { RadioGroupProps as KumoRadioGroupProps } from "@cloudflare/kumo";

type MailquiltRadioGroupProps<Value = string> = Omit<
  KumoRadioGroupProps<Value>,
  "controlPosition"
>;

/**
 * Mailquilt Radio group that always places radio indicators on the left
 * (`controlPosition="start"`), disallowing Kumo's right-side `"end"` layout.
 */
export const RadioGroup = <Value = string,>(
  props: MailquiltRadioGroupProps<Value>
) => <KumoRadio.Group {...props} controlPosition="start" />;

/**
 * Card-styled Mailquilt Radio group defaulting to `appearance="card"` with
 * left-side indicators (`controlPosition="start"`).
 */
export const CardRadioGroup = <Value = string,>({
  appearance = "card",
  ...props
}: MailquiltRadioGroupProps<Value>) => (
  <KumoRadio.Group {...props} appearance={appearance} controlPosition="start" />
);

/**
 * Mailquilt Radio compound primitive with left-side indicators enforced by
 * construction.
 */
export const Radio = {
  Group: RadioGroup,
  Item: KumoRadio.Item,
  Legend: KumoRadio.Legend,
} as const;
