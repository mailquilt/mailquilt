import { Button } from "@cloudflare/kumo";
import type { ButtonProps } from "@cloudflare/kumo";

interface BusyButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "onClick"
> {
  readonly busy: boolean;
  readonly busyLabel?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly onClick?: React.MouseEventHandler<HTMLButtonElement>;
  readonly ref?: React.Ref<HTMLButtonElement>;
  readonly size?: ButtonProps["size"];
  readonly variant?: ButtonProps["variant"];
}

/**
 * Wraps Kumo's `Button` for non-dialog actions without passing `loading` or
 * `disabled={isPending}`. Kumo's `loading` prop disables the underlying button,
 * which makes the browser drop keyboard focus to `document.body`. BusyButton
 * keeps the control focusable with `aria-busy` and suppresses clicks while a
 * request is in flight.
 */
export const BusyButton = ({
  busy,
  busyLabel,
  children,
  onClick,
  ...props
}: BusyButtonProps) => (
  <Button
    {...props}
    aria-busy={busy}
    onClick={(event) => {
      if (busy) {
        event.preventDefault();

        return;
      }

      onClick?.(event);
    }}
  >
    {busy && busyLabel !== undefined ? busyLabel : children}
  </Button>
);
