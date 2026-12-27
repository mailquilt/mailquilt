import {
  observeElementRect as defaultObserveElementRect,
  useVirtualizer,
} from "@tanstack/react-virtual";
import type {
  Rect,
  ScrollToOptions,
  Virtualizer,
} from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

/**
 * `rem`-aligned media queries matching Tailwind v4's `--breakpoint-sm`
 * (`40rem`), `--breakpoint-lg` (`64rem`), and `--breakpoint-xl` (`80rem`), so
 * JS branches stay synchronized with CSS visibility and layout rules when
 * browser text zoom scales `1rem` above `16px`.
 */
export const MIN_SM_QUERY = "(min-width: 40rem)";
export const MIN_LG_QUERY = "(min-width: 64rem)";
export const MIN_XL_QUERY = "(min-width: 80rem)";
export const MAX_BELOW_SM_QUERY = "(max-width: 39.999rem)";
export const MAX_BELOW_LG_QUERY = "(max-width: 63.999rem)";
export const MAX_BELOW_XL_QUERY = "(max-width: 79.999rem)";

/** Subscribes to a CSS media query for responsive virtual row sizing. */
export const useMediaQuery = (query: string, serverFallback = true) => {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);

      return () => media.removeEventListener("change", onChange);
    },
    [query]
  );

  const getSnapshot = useCallback(
    () => window.matchMedia(query).matches,
    [query]
  );

  return useSyncExternalStore(subscribe, getSnapshot, () => serverFallback);
};

const DEFAULT_FALLBACK_WIDTH = 320;
const DEFAULT_FALLBACK_HEIGHT = 480;
const DEFAULT_OVERSCAN = 6;

/** Imperative scrolling handle exposed by `VirtualList`. */
export interface VirtualListHandle {
  readonly scrollElement: () => HTMLDivElement | null;
  readonly scrollToIndex: (index: number, options?: ScrollToOptions) => void;
}

export interface VirtualListProps<T> {
  readonly "aria-label"?: string;
  readonly "aria-labelledby"?: string;
  readonly "aria-multiselectable"?: boolean;
  readonly "aria-rowcount"?: number;
  readonly className?: string;
  readonly estimateSize: number;
  readonly getItemKey?: (item: T, index: number) => string | number;
  readonly header?: React.ReactNode;
  readonly id?: string;
  readonly innerClassName?: string;
  readonly items: readonly T[];
  readonly maxHeight?: number;
  readonly measureRows?: boolean;
  readonly overscan?: number;
  readonly ref?: React.Ref<VirtualListHandle>;
  readonly renderItem: (item: T, index: number) => React.ReactNode;
  readonly role?: React.AriaRole;
  readonly scrollToIndex?: number;
  readonly tabIndex?: number;
}

/**
 * Windowed scroll list powered by `@tanstack/react-virtual`. Only rows within
 * the visible viewport plus `overscan` are mounted in the DOM, keeping 500+
 * item lists and pickers responsive. Falls back to `maxHeight` when an element
 * reports 0px height (for example in happy-dom tests), while using measured
 * layout geometry in real browsers.
 */
export const VirtualList = <T,>({
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-multiselectable": ariaMultiselectable,
  "aria-rowcount": ariaRowCount,
  className,
  estimateSize,
  getItemKey,
  header,
  id,
  innerClassName,
  items,
  maxHeight,
  measureRows = false,
  overscan = DEFAULT_OVERSCAN,
  ref,
  renderItem,
  role,
  scrollToIndex,
  tabIndex,
}: VirtualListProps<T>) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const hasHeader = header !== undefined;
  const [scrollMargin, setScrollMargin] = useState(0);
  const fallbackHeight = maxHeight ?? DEFAULT_FALLBACK_HEIGHT;

  useLayoutEffect(() => {
    if (!hasHeader) {
      setScrollMargin(0);

      return;
    }

    const updateMargin = () => {
      const next = innerRef.current?.offsetTop ?? 0;

      setScrollMargin((prev) => (prev === next ? prev : next));
    };

    updateMargin();

    const scrollEl = scrollRef.current;

    if (scrollEl === null || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(updateMargin);
    observer.observe(scrollEl);

    for (const child of scrollEl.children) {
      if (child === innerRef.current) {
        break;
      }

      observer.observe(child);
    }

    return () => observer.disconnect();
  }, [hasHeader]);

  const observeElementRect = useCallback(
    (
      instance: Virtualizer<HTMLDivElement, Element>,
      notify: (rect: Rect) => void
    ) =>
      // oxlint-disable-next-line promise/prefer-await-to-callbacks -- TanStack Virtual's observeElementRect API requires a synchronous observer listener.
      defaultObserveElementRect(instance, (rect) => {
        if (rect.height > 0) {
          notify(rect);

          return;
        }

        notify({
          height: fallbackHeight,
          width: rect.width > 0 ? rect.width : DEFAULT_FALLBACK_WIDTH,
        });
      }),
    [fallbackHeight]
  );

  // oxlint-disable-next-line react-hooks-js/incompatible-library -- @tanstack/react-virtual returns a mutable virtualizer instance that cannot be memoized by React Compiler.
  const virtualizer = useVirtualizer<HTMLDivElement, Element>({
    count: items.length,
    estimateSize: () => estimateSize,
    getItemKey:
      getItemKey === undefined
        ? undefined
        : (index) => {
            const item = items[index];

            return item === undefined ? index : getItemKey(item, index);
          },
    getScrollElement: () => scrollRef.current,
    initialRect: { height: fallbackHeight, width: DEFAULT_FALLBACK_WIDTH },
    measureElement: measureRows
      ? (element) => {
          const { height } = element.getBoundingClientRect();

          return height > 0 ? height : estimateSize;
        }
      : undefined,
    observeElementRect,
    overscan,
    scrollMargin,
  });

  useImperativeHandle(
    ref,
    () => ({
      scrollElement: () => scrollRef.current,
      scrollToIndex: (index, options) => {
        if (index >= 0 && index < items.length) {
          virtualizer.scrollToIndex(index, options);
        }
      },
    }),
    [items.length, virtualizer]
  );

  useEffect(() => {
    if (
      scrollToIndex !== undefined &&
      scrollToIndex >= 0 &&
      scrollToIndex < items.length
    ) {
      virtualizer.scrollToIndex(scrollToIndex, { align: "auto" });
    }
  }, [items.length, scrollToIndex, virtualizer]);

  const virtualItems = virtualizer.getVirtualItems();

  let innerRole: React.AriaRole | undefined;
  let rowRole: React.AriaRole | undefined;

  if (role === "table") {
    innerRole = "rowgroup";
    rowRole = "presentation";
  } else if (role === "rowgroup" || role === "listbox") {
    innerRole = "presentation";
    rowRole = "presentation";
  }

  const resolvedMaxHeight =
    maxHeight === undefined ? undefined : maxHeight + scrollMargin;

  return (
    <div
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-multiselectable={ariaMultiselectable}
      aria-rowcount={ariaRowCount}
      className={`mq-vlist overflow-y-auto overscroll-contain ${className ?? ""}`}
      id={id}
      ref={scrollRef}
      role={role}
      // SAFETY: CSS custom properties are accepted by React at runtime but omitted from React.CSSProperties.
      style={
        resolvedMaxHeight === undefined
          ? undefined
          : ({
              "--mq-vlist-max-h": `${resolvedMaxHeight}px`,
            } as React.CSSProperties)
      }
      tabIndex={tabIndex}
    >
      {header}
      <div
        className={`mq-vlist-inner relative w-full ${innerClassName ?? ""}`}
        ref={innerRef}
        role={innerRole}
        // SAFETY: CSS custom properties are accepted by React at runtime but omitted from React.CSSProperties.
        style={
          {
            "--mq-vlist-total-h": `${virtualizer.getTotalSize()}px`,
          } as React.CSSProperties
        }
      >
        {virtualItems.map((virtualRow) => {
          const item = items[virtualRow.index];

          if (item === undefined) {
            return null;
          }

          return (
            <div
              className="mq-vlist-row"
              data-index={virtualRow.index}
              key={virtualRow.key}
              ref={measureRows ? virtualizer.measureElement : undefined}
              role={rowRole}
              // SAFETY: CSS custom properties are accepted by React at runtime but omitted from React.CSSProperties.
              style={
                {
                  "--mq-vlist-y": `${virtualRow.start - virtualizer.options.scrollMargin}px`,
                } as React.CSSProperties
              }
            >
              {renderItem(item, virtualRow.index)}
            </div>
          );
        })}
      </div>
    </div>
  );
};
