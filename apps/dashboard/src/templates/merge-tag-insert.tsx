import { Button, Popover } from "@cloudflare/kumo";
import type { ContactField } from "@repo/domain";
import { useEffect, useMemo, useRef, useState } from "react";

const FALLBACK_PLACEHOLDER = "fallback";
const FALLBACK_SEGMENT_PREFIX = "default: '";
const FALLBACK_SEGMENT = `${FALLBACK_SEGMENT_PREFIX}${FALLBACK_PLACEHOLDER}'`;

const LITERAL_FALLBACK_PATTERN =
  /\|\s*default\s*:\s*(?<quote>['"])fallback\k<quote>/iu;

const sampleForContactField = (field: ContactField) => {
  if (field.type === "number") {
    return "42";
  }

  if (field.type === "date") {
    return "2026-06-01";
  }

  return field.type === "boolean" ? "true" : field.name;
};

/** Builds merge tag insertion options for `email` and Organization custom fields. */
export const buildMergeTagOptions = (
  fields: readonly ContactField[] | undefined
) => [
  {
    group: "Contact",
    label: "Email",
    name: "email",
    sample: "reader@example.com",
  },
  ...(fields ?? []).map((field) => ({
    group: "Custom fields",
    label: field.name,
    name: field.key,
    sample: sampleForContactField(field),
  })),
];

const hasLiteralFallbackPlaceholder = (value: string) =>
  LITERAL_FALLBACK_PATTERN.test(value);

/** Describes which fields still contain a literal `'fallback'` placeholder, or null if none do. */
export const literalFallbackWarning = (
  subject: string,
  body: string,
  bodyLabel: string,
  preheader = ""
) => {
  const locations: string[] = [];

  if (hasLiteralFallbackPlaceholder(subject)) {
    locations.push("subject");
  }

  if (hasLiteralFallbackPlaceholder(preheader)) {
    locations.push("preheader");
  }

  if (hasLiteralFallbackPlaceholder(body)) {
    locations.push(bodyLabel);
  }

  if (locations.length === 0) {
    return null;
  }

  if (locations.length === 1) {
    return locations[0] ?? null;
  }

  if (locations.length === 2) {
    return `${locations[0]} and ${locations[1]}`;
  }

  return `${locations.slice(0, -1).join(", ")}, and ${locations.at(-1)}`;
};

/** One merge tag offered in the insertion popover. */
export interface MergeTagOption {
  readonly group: string;
  readonly label: string;
  readonly name: string;
  readonly sample: string;
}

/** Selection offset snapshot compatible with input/textarea elements. */
export interface SelectionRangeTarget {
  readonly selectionEnd: number | null;
  readonly selectionStart: number | null;
}

/** Inserts `token` at the active selection of `element`, or appends when unfocused. */
export const insertTokenAtCursor = (
  current: string,
  token: string,
  element: SelectionRangeTarget | null,
  hasTargetFocus: boolean
) => {
  if (element === null || !hasTargetFocus) {
    return {
      nextCursor: current.length + token.length,
      value: current + token,
    };
  }

  const start = element.selectionStart ?? current.length;
  const end = element.selectionEnd ?? start;
  const value = `${current.slice(0, start)}${token}${current.slice(end)}`;

  return { nextCursor: start + token.length, value };
};

const groupMergeTags = (tags: readonly MergeTagOption[]) => {
  const groups = new Map<string, MergeTagOption[]>();

  for (const tag of tags) {
    const existing = groups.get(tag.group);

    if (existing === undefined) {
      groups.set(tag.group, [tag]);
    } else {
      existing.push(tag);
    }
  }

  return [...groups.entries()];
};

/**
 * Popover that lists `email` and Organization custom fields with both plain
 * (`{{ key }}`) and Liquid fallback (`{{ key | default: 'fallback' }}`)
 * tokens, inserting the selected token at the target input's cursor.
 */
export const MergeTagInsertPopover = ({
  compactLabel = false,
  currentValue,
  onInsert,
  tags,
  targetLabel,
  targetRef,
  triggerClassName,
}: {
  readonly compactLabel?: boolean;
  readonly currentValue: string;
  readonly onInsert: (nextValue: string) => void;
  readonly tags: readonly MergeTagOption[];
  readonly targetLabel: string;
  readonly targetRef: React.RefObject<
    HTMLInputElement | HTMLTextAreaElement | null
  >;
  readonly triggerClassName?: string;
}) => {
  const [open, setOpen] = useState(false);
  const [returnToTarget, setReturnToTarget] = useState(false);
  const hasTargetFocusRef = useRef(false);
  const selectionRafRef = useRef<number | null>(null);

  const grouped = useMemo(() => groupMergeTags(tags), [tags]);

  useEffect(() => {
    const element = targetRef.current;

    hasTargetFocusRef.current =
      element !== null && document.activeElement === element;

    if (element === null) {
      return;
    }

    const handleFocus = () => {
      hasTargetFocusRef.current = true;
    };

    element.addEventListener("focus", handleFocus);

    return () => {
      element.removeEventListener("focus", handleFocus);
    };
  }, [targetRef]);

  useEffect(
    () => () => {
      if (selectionRafRef.current !== null) {
        cancelAnimationFrame(selectionRafRef.current);
      }
    },
    []
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setReturnToTarget(false);
    }

    setOpen(nextOpen);
  };

  const handleInsert = (token: string, selectFallback = false) => {
    const element = targetRef.current;

    const { nextCursor, value } = insertTokenAtCursor(
      currentValue,
      token,
      element,
      hasTargetFocusRef.current
    );

    let selectionStart = nextCursor;
    let selectionEnd = nextCursor;

    if (selectFallback) {
      const tokenStart = nextCursor - token.length;
      const segmentOffset = token.lastIndexOf(FALLBACK_SEGMENT);

      if (segmentOffset !== -1) {
        selectionStart =
          tokenStart + segmentOffset + FALLBACK_SEGMENT_PREFIX.length;
        selectionEnd = selectionStart + FALLBACK_PLACEHOLDER.length;
      }
    }

    setReturnToTarget(true);
    onInsert(value);
    setOpen(false);

    if (selectionRafRef.current !== null) {
      cancelAnimationFrame(selectionRafRef.current);
    }

    selectionRafRef.current = requestAnimationFrame(() => {
      selectionRafRef.current = null;
      const target = targetRef.current;

      if (target !== null && target.isConnected && target.value === value) {
        target.focus({ preventScroll: true });
        target.setSelectionRange(selectionStart, selectionEnd);
      }
    });
  };

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <Popover.Trigger
        render={
          <Button
            aria-label={`Insert merge tag into ${targetLabel}`}
            className={`h-8 shrink-0 whitespace-nowrap ${triggerClassName ?? "max-sm:h-9"}`}
            size="sm"
            variant="secondary"
          >
            {compactLabel ? (
              <>
                <span aria-hidden="true" className="font-mono text-kumo-subtle">
                  {"{ }"}
                </span>
                Merge tag
              </>
            ) : (
              "Insert merge tag"
            )}
          </Button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner align="end" side="bottom" sideOffset={6}>
          <Popover.Popup
            className="max-h-[min(22rem,var(--available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-0 ease-out-strong motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100"
            finalFocus={!returnToTarget}
          >
            <div className="border-b border-kumo-hairline px-3.5 py-2.5">
              <Popover.Title className="text-base font-semibold text-kumo-strong">
                Insert merge tag
              </Popover.Title>
              <Popover.Description className="mt-0.5 text-sm leading-snug text-kumo-subtle">
                Insert a Liquid tag at your cursor. Use the fallback option when
                a contact field may be blank.
              </Popover.Description>
            </div>
            <div className="py-1">
              {grouped.map(([group, groupTags]) => (
                <div className="py-1" key={group}>
                  <p className="px-3.5 pt-1 pb-1 text-sm font-medium text-kumo-subtle">
                    {group}
                  </p>
                  {groupTags.map((tag) => {
                    const basicToken = `{{ ${tag.name} }}`;
                    const fallbackToken = `{{ ${tag.name} | default: 'fallback' }}`;

                    return (
                      <div className="px-3.5 py-1.5" key={tag.name}>
                        <p className="text-sm font-medium text-kumo-default">
                          {tag.label}
                        </p>
                        <div className="mt-1 flex flex-col items-stretch gap-1">
                          <button
                            className="mq-press mq-inline-mono cursor-pointer rounded-md bg-kumo-recessed px-2.5 py-1.5 text-left text-sm leading-snug break-all text-kumo-default ring ring-kumo-hairline hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:min-h-10 pointer-coarse:min-h-10"
                            onClick={() => handleInsert(basicToken)}
                            type="button"
                          >
                            {basicToken}
                          </button>
                          <button
                            className="mq-press mq-inline-mono cursor-pointer rounded-md bg-kumo-recessed px-2.5 py-1.5 text-left text-sm leading-snug break-all text-kumo-default ring ring-kumo-hairline hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:min-h-10 pointer-coarse:min-h-10"
                            onClick={() => handleInsert(fallbackToken, true)}
                            type="button"
                          >
                            {fallbackToken}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover>
  );
};
