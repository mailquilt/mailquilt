import { Button, Popover } from "@cloudflare/kumo";
import { useEffect, useMemo, useRef, useState } from "react";

/** One merge tag offered in the insertion popover. */
export interface MergeTagOption {
  readonly group: string;
  readonly label: string;
  readonly name: string;
  readonly sample: string;
}

/** Inserts `token` at the active selection of `element`, or appends when unfocused. */
export const insertTokenAtCursor = (
  current: string,
  token: string,
  element: HTMLInputElement | HTMLTextAreaElement | null,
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
  currentValue,
  onInsert,
  tags,
  targetLabel,
  targetRef,
}: {
  readonly currentValue: string;
  readonly onInsert: (nextValue: string) => void;
  readonly tags: readonly MergeTagOption[];
  readonly targetLabel: string;
  readonly targetRef: React.RefObject<
    HTMLInputElement | HTMLTextAreaElement | null
  >;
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

  const handleInsert = (token: string) => {
    const element = targetRef.current;

    const { nextCursor, value } = insertTokenAtCursor(
      currentValue,
      token,
      element,
      hasTargetFocusRef.current
    );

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
        target.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <Popover.Trigger
        render={
          <Button
            aria-label={`Insert merge tag into ${targetLabel}`}
            className="h-8 shrink-0 whitespace-nowrap max-sm:h-9"
            size="sm"
            variant="secondary"
          >
            Insert merge tag
          </Button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner align="end" side="bottom" sideOffset={6}>
          <Popover.Popup
            className="w-80 max-w-[calc(100vw-2rem)] overflow-hidden p-0 ease-out-strong motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100"
            finalFocus={!returnToTarget}
          >
            <div className="border-b border-kumo-hairline px-3 py-2.5">
              <Popover.Title className="text-sm font-semibold text-kumo-strong">
                Insert merge tag
              </Popover.Title>
              <Popover.Description className="mt-0.5 text-xs leading-snug text-kumo-subtle">
                Insert a Liquid tag at your cursor. Use the fallback option when
                a contact field may be blank.
              </Popover.Description>
            </div>
            <div className="max-h-64 overflow-y-auto py-1">
              {grouped.map(([group, groupTags]) => (
                <div className="py-1" key={group}>
                  <p className="px-3 pt-1 pb-1 text-xs font-medium text-kumo-subtle">
                    {group}
                  </p>
                  {groupTags.map((tag) => {
                    const basicToken = `{{ ${tag.name} }}`;
                    const fallbackToken = `{{ ${tag.name} | default: 'fallback' }}`;

                    return (
                      <div className="px-3 py-1.5" key={tag.name}>
                        <p className="text-xs font-medium text-kumo-default">
                          {tag.label}
                        </p>
                        <div className="mt-1 flex flex-col items-stretch gap-1">
                          <button
                            className="mq-press cursor-pointer rounded-md bg-kumo-recessed px-2 py-1 text-left font-mono text-xs leading-snug break-all text-kumo-default ring ring-kumo-hairline hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:min-h-10 pointer-coarse:min-h-10"
                            onClick={() => handleInsert(basicToken)}
                            type="button"
                          >
                            {basicToken}
                          </button>
                          <button
                            className="mq-press cursor-pointer rounded-md bg-kumo-recessed px-2 py-1 text-left font-mono text-xs leading-snug break-all text-kumo-default ring ring-kumo-hairline hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:min-h-10 pointer-coarse:min-h-10"
                            onClick={() => handleInsert(fallbackToken)}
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
