import { Button } from "@cloudflare/kumo";
import type { ButtonProps } from "@cloudflare/kumo";

type ButtonSize = NonNullable<ButtonProps["size"]>;

const CONTENT_GAP: Record<ButtonSize, string> = {
  base: "gap-1.5",
  lg: "gap-2",
  sm: "gap-1",
  xs: "gap-1",
};

const SPINNER_SIZE: Record<ButtonSize, string> = {
  base: "size-4",
  lg: "size-4",
  sm: "size-4",
  xs: "size-3.5",
};

const BusySpinner = ({ size = "base" }: { readonly size?: ButtonSize }) => (
  <svg
    aria-hidden="true"
    className={`${SPINNER_SIZE[size]} shrink-0 animate-spin motion-reduce:animate-none`}
    fill="none"
    focusable="false"
    viewBox="0 0 24 24"
  >
    <circle
      className="opacity-25"
      cx="12"
      cy="12"
      r="9.5"
      stroke="currentColor"
      strokeWidth="2.5"
    />
    <path
      className="opacity-95"
      d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="2.5"
    />
  </svg>
);

/**
 * Width-stable 1x1 CSS Grid overlay for busy buttons. Keeps resting content in
 * layout (`invisible` and `aria-hidden` while busy) so the button never changes
 * width, overlays a centered `currentColor` spinner (`aria-hidden="true"`), and
 * exposes `busyLabel` (or resting `children`) via `sr-only` without polluting
 * the button's accessible name with a `"Loading"` status role.
 */
export const BusyButtonContent = ({
  busy,
  busyLabel,
  children,
  size = "base",
}: {
  readonly busy: boolean;
  readonly busyLabel?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly size?: ButtonProps["size"];
}) => (
  <span className="relative inline-grid place-items-center">
    <span
      aria-hidden={busy || undefined}
      className={`col-start-1 row-start-1 inline-flex items-center justify-center ${CONTENT_GAP[size]}${busy ? " invisible" : ""}`}
    >
      {children}
    </span>
    {busy ? (
      <span className="col-start-1 row-start-1 inline-flex items-center justify-center">
        <BusySpinner size={size} />
        <span className="sr-only">{busyLabel ?? children}</span>
      </span>
    ) : null}
  </span>
);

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
 * Wraps Kumo's `Button` without passing `loading` or `disabled={isPending}`.
 * Kumo's `loading` prop disables the button (dropping keyboard focus to
 * `document.body`), shifts width when its spinner mounts, and appends
 * `"Loading"` to the accessible name. BusyButton keeps the control focusable
 * with `aria-busy`, suppresses clicks while in flight, and overlays a
 * width-stable centered spinner over the invisible resting label.
 */
export const BusyButton = ({
  busy,
  busyLabel,
  children,
  onClick,
  size,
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
    size={size}
  >
    <BusyButtonContent busy={busy} busyLabel={busyLabel} size={size}>
      {children}
    </BusyButtonContent>
  </Button>
);
