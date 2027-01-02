import { DropdownMenu } from "@cloudflare/kumo";
import { useSyncExternalStore } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import type { PlainMessageKey } from "../i18n/namespaces.ts";
import { MonitorIcon, MoonIcon, SunIcon } from "../icons/icons.tsx";
import {
  DEFAULT_THEME_PREFERENCE,
  readThemePreference,
  saveThemePreference,
  subscribeToThemePreference,
} from "./theme.ts";
import type { ThemePreference } from "./theme.ts";

const prerenderedPreference = () => DEFAULT_THEME_PREFERENCE;

type ShellKey = PlainMessageKey<"shell">;

const OPTIONS = [
  {
    icon: SunIcon,
    labelKey: "appearanceLight",
    shortKey: "appearanceLight",
    value: "light",
  },
  {
    icon: MoonIcon,
    labelKey: "appearanceDark",
    shortKey: "appearanceDark",
    value: "dark",
  },
  {
    icon: MonitorIcon,
    labelKey: "appearanceSystem",
    shortKey: "appearanceSystemShort",
    value: "system",
  },
] as const satisfies readonly {
  icon: typeof SunIcon;
  labelKey: ShellKey;
  shortKey: ShellKey;
  value: ThemePreference;
}[];

const MENU_PADDING = 6;

const GAP_BETWEEN_MENUS = 8;

/**
 * One "Appearance" row showing the current choice, which opens a submenu:
 * light, dark or the device's setting, remembered in this browser. Lives
 * inside a `DropdownMenu`. With `opensAbove`, for a narrow screen with no
 * room beside the menu, the submenu sits directly above it, edge to edge.
 */
export const ThemePicker = ({
  opensAbove = false,
}: {
  opensAbove?: boolean;
}) => {
  const tShell = useT("shell");

  const preference = useSyncExternalStore(
    subscribeToThemePreference,
    readThemePreference,
    prerenderedPreference
  );

  const current =
    OPTIONS.find((option) => option.value === preference) ?? OPTIONS[2];

  const currentLabel = tShell(current.labelKey);
  const currentShort = tShell(current.shortKey);

  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger
        aria-label={tShell("appearanceAria", { label: currentLabel })}
        icon={current.icon}
      >
        <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
          {tShell("appearanceLabel")}{" "}
          <span className="text-kumo-subtle">{currentShort}</span>
        </span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.SubContent
        {...(opensAbove
          ? {
              align: "start",
              alignOffset: -MENU_PADDING,
              className: "w-menu-from-row rounded-xl",
              side: "top",
              sideOffset: MENU_PADDING + GAP_BETWEEN_MENUS,
            }
          : { className: "w-52 rounded-xl" })}
      >
        <DropdownMenu.RadioGroup value={preference}>
          {OPTIONS.map(({ icon, labelKey, value }) => (
            <DropdownMenu.RadioItem
              icon={icon}
              key={value}
              onClick={() => saveThemePreference(value)}
              value={value}
            >
              {tShell(labelKey)}
              <DropdownMenu.RadioItemIndicator />
            </DropdownMenu.RadioItem>
          ))}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.SubContent>
    </DropdownMenu.Sub>
  );
};
