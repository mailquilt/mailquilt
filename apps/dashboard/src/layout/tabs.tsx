import { Tabs as KumoTabs } from "@cloudflare/kumo";
import type { TabsProps as KumoTabsProps } from "@cloudflare/kumo";

const UNDERLINE_LIST_CLASS_NAME =
  "h-auto min-h-10 gap-3 overflow-x-auto overflow-y-hidden whitespace-nowrap pb-0";

const UNDERLINE_TAB_CLASS_NAME =
  "min-h-10 px-1.5 py-2 text-base hover:bg-transparent focus-visible:ring-inset aria-selected:hover:bg-transparent";

interface ScrollFadeState {
  readonly canScrollLeft: boolean;
  readonly canScrollRight: boolean;
}

/**
 * Mailquilt underline tabs wrapper enforcing `.mq-settings-tabs`, `min-h-10`
 * tab targets, and non-clipping `listClassName` defaults so Kumo's `h-7.5 pb-2`
 * underline track never clips tab labels.
 */
export const UnderlineTabs = ({
  containerRef,
  indicatorClassName = "mq-tabs-indicator",
  listClassName,
  scrollFade,
  tabs,
  wrapperClassName,
  ...props
}: Omit<KumoTabsProps, "variant"> & {
  readonly containerRef?: React.Ref<HTMLDivElement>;
  readonly scrollFade?: ScrollFadeState;
  readonly wrapperClassName?: string;
}) => (
  <div
    className={
      wrapperClassName === undefined
        ? "mq-settings-tabs relative isolate"
        : `mq-settings-tabs relative isolate ${wrapperClassName}`
    }
    ref={containerRef}
  >
    <KumoTabs
      {...props}
      indicatorClassName={indicatorClassName}
      listClassName={
        listClassName === undefined
          ? UNDERLINE_LIST_CLASS_NAME
          : `${UNDERLINE_LIST_CLASS_NAME} ${listClassName}`
      }
      tabs={tabs?.map((tab) => ({
        ...tab,
        className:
          tab.className === undefined
            ? UNDERLINE_TAB_CLASS_NAME
            : `${UNDERLINE_TAB_CLASS_NAME} ${tab.className}`,
      }))}
      variant="underline"
    />
    {scrollFade?.canScrollLeft ? (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 bottom-[1px] left-0 z-10 w-8 bg-linear-to-r from-kumo-base to-transparent"
        data-scroll-fade="left"
      />
    ) : null}
    {scrollFade?.canScrollRight ? (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 bottom-[1px] z-10 w-8 bg-linear-to-r from-transparent to-kumo-base"
        data-scroll-fade="right"
      />
    ) : null}
  </div>
);

/**
 * Mailquilt segmented tabs wrapper defaulting to `.mq-tabs-indicator`. Use
 * `UnderlineTabs` for underline navigation tabs.
 */
export const Tabs = ({
  indicatorClassName = "mq-tabs-indicator",
  ...props
}: Omit<KumoTabsProps, "variant">) => (
  <KumoTabs
    {...props}
    indicatorClassName={indicatorClassName}
    variant="segmented"
  />
);
