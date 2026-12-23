import { CheckIcon } from "../icons/icons.tsx";

/** A dashed, stitched slot in the logo's proportions: a piece that isn't there. */
export const QuiltSlot = ({ className }: { className?: string }) => (
  <svg
    aria-hidden="true"
    className={className}
    focusable="false"
    viewBox="0 0 48 48"
  >
    <rect
      className="stroke-(--mq-logo-slot)"
      fill="none"
      height="41"
      rx="5"
      strokeDasharray="6 4.36"
      strokeWidth="3"
      width="41"
      x="3.5"
      y="3.5"
    />
  </svg>
);

export type StepState = "done" | "next" | "waiting" | "later";

const BLOCK =
  "absolute inset-0 flex items-center justify-center rounded-quilt font-display text-base font-semibold";

const SLOT =
  "absolute inset-0 rounded-quilt-slot border-2 border-dashed border-(--mq-logo-slot)";

/**
 * A setup step as a block of the logo. Done is a solid ink block with a
 * check; next is the orange envelope block, which lifts off its dashed slot
 * once (already lifted with reduced motion); a next step that isn't built
 * yet is only its slot; later is a quiet grey block. Decorative: the step's
 * text says the same in words.
 */
export const StepBlock = ({
  number,
  state,
  unlocked = false,
}: {
  number: number;
  state: StepState;
  unlocked?: boolean;
}) => {
  let mark: React.ReactNode = unlocked ? (
    <span
      className={`${BLOCK} border border-kumo-line bg-kumo-base text-kumo-strong`}
    >
      {number}
    </span>
  ) : (
    <span className={`${BLOCK} bg-kumo-tint text-kumo-subtle`}>{number}</span>
  );

  if (state === "done") {
    mark = (
      <span className={`${BLOCK} bg-(--mq-block-ink) text-kumo-inverse`}>
        <CheckIcon className="size-5" weight="bold" />
      </span>
    );
  } else if (state === "next") {
    mark = (
      <>
        <span className={SLOT} />
        <span
          className={`${BLOCK} mq-lift translate-x-1.5 -translate-y-1.5 bg-(--mq-accent) text-white`}
        >
          {number}
        </span>
      </>
    );
  } else if (state === "waiting") {
    mark = (
      <>
        <span className={SLOT} />
        <span className={`${BLOCK} text-kumo-subtle`}>{number}</span>
      </>
    );
  }

  return (
    <span aria-hidden="true" className="relative block size-10 max-sm:size-8">
      {mark}
    </span>
  );
};

/**
 * The seam joining one step's block to the next: solid ink below a done
 * step, dashed for what's to come. Decorative.
 */
export const StepSeam = ({ done = false }: { done?: boolean }) => (
  <span
    aria-hidden="true"
    className={`absolute top-10 bottom-0 left-[19px] w-0 border-l-2 max-sm:top-8 max-sm:left-[15px] ${done ? "border-solid border-(--mq-block-ink)" : "border-dashed border-kumo-fill"}`}
  />
);

export type QuiltStatusTone =
  | "accent"
  | "danger"
  | "grey"
  | "ink"
  | "ok"
  | "pale"
  | "slot"
  | "slot-danger"
  | "slot-warn"
  | "warn";

const SOLID_TONE_CLASSES: Record<
  Exclude<QuiltStatusTone, "slot" | "slot-danger" | "slot-warn">,
  string
> = {
  accent: "bg-(--mq-accent)",
  danger: "bg-kumo-danger",
  grey: "bg-(--mq-patch-grey)",
  ink: "bg-(--mq-block-ink)",
  ok: "bg-(--mq-ok)",
  pale: "bg-(--mq-patch-pale)",
  warn: "bg-(--mq-warn)",
};

const SLOT_TONE_CLASSES: Record<
  Extract<QuiltStatusTone, "slot" | "slot-danger" | "slot-warn">,
  string
> = {
  slot: "stroke-(--mq-logo-slot)",
  "slot-danger": "stroke-kumo-danger",
  "slot-warn": "stroke-(--mq-warn)",
};

/**
 * Canonical 12px quilt-block status mark used across the dashboard.
 * Solid tones represent active/settled states; dashed slots represent
 * missing, draft, pending, or blocked states. Decorative: always pair with text.
 */
export const QuiltStatusBlock = ({
  className = "",
  pulse = false,
  tone,
}: {
  readonly className?: string;
  readonly pulse?: boolean;
  readonly tone: QuiltStatusTone;
}) => {
  if (tone === "slot" || tone === "slot-danger" || tone === "slot-warn") {
    return (
      <svg
        aria-hidden="true"
        className={`size-3 shrink-0 ${pulse ? "mq-pulse" : ""} ${className}`.trim()}
        focusable="false"
        viewBox="0 0 12 12"
      >
        <rect
          className={SLOT_TONE_CLASSES[tone]}
          fill="none"
          height="10.5"
          rx="1.5"
          strokeDasharray="2.25 1.5"
          strokeWidth="1.5"
          width="10.5"
          x="0.75"
          y="0.75"
        />
      </svg>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-block size-3 shrink-0 rounded-quilt ${SOLID_TONE_CLASSES[tone]} ${pulse ? "mq-pulse" : ""} ${className}`.trim()}
    />
  );
};

export type SquareChipTone = "danger" | "default" | "strong" | "warn";

/**
 * Square-cornered 4px metadata chip in Mailquilt's quilt geometry.
 * Used for non-status labels (provider defaults, template formats, event
 * sources, field types, and exception flags) instead of rounded-full pills.
 */
export const SquareChip = ({
  children,
  className = "",
  tone = "default",
}: {
  readonly children: React.ReactNode;
  readonly className?: string;
  readonly tone?: SquareChipTone;
}) => (
  <span
    className={`mq-chip ${className}`.trim()}
    data-tone={tone === "default" ? undefined : tone}
  >
    {children}
  </span>
);
