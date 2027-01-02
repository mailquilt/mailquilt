import { enAccount } from "./locales/en/account.ts";
import type { AccountMessages } from "./locales/en/account.ts";
import { enAudience } from "./locales/en/audience.ts";
import type { AudienceMessages } from "./locales/en/audience.ts";
import { enCommon } from "./locales/en/common.ts";
import type { CommonMessages } from "./locales/en/common.ts";
import { enHomeAuth } from "./locales/en/home-auth.ts";
import type { HomeAuthMessages } from "./locales/en/home-auth.ts";
import { enSending } from "./locales/en/sending.ts";
import type { SendingMessages } from "./locales/en/sending.ts";
import { enSettings } from "./locales/en/settings.ts";
import type { SettingsMessages } from "./locales/en/settings.ts";
import { enShell } from "./locales/en/shell.ts";
import type { ShellMessages } from "./locales/en/shell.ts";

/**
 * Registered dashboard i18n namespaces.
 *
 * Wave 3 feature extractions append disjoint namespaces here (such as
 * `"homeAuth"`, `"audience"`, `"sending"`, and `"settings"`) alongside their
 * lazy loaders.
 */
export const I18N_NAMESPACES = [
  "common",
  "shell",
  "account",
  "audience",
  "homeAuth",
  "sending",
  "settings",
] as const;

export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

/** Synchronous English source catalogs used as the zero-flash baseline. */
export const EN_BASE_CATALOGS = {
  account: enAccount,
  audience: enAudience,
  common: enCommon,
  homeAuth: enHomeAuth,
  sending: enSending,
  settings: enSettings,
  shell: enShell,
} as const;

export interface NamespaceMessagesMap {
  readonly account: AccountMessages;
  readonly audience: AudienceMessages;
  readonly common: CommonMessages;
  readonly homeAuth: HomeAuthMessages;
  readonly sending: SendingMessages;
  readonly settings: SettingsMessages;
  readonly shell: ShellMessages;
}

type EnNamespaceCatalogs = typeof EN_BASE_CATALOGS;

type MessageKey<N extends I18nNamespace> = keyof EnNamespaceCatalogs[N] &
  string;

type ExtractPlaceholders<Template> = Template extends string
  ? Template extends `${string}{${infer Name}}${infer Rest}`
    ? Name | ExtractPlaceholders<Rest>
    : never
  : never;

type MessageParams<N extends I18nNamespace, K extends MessageKey<N>> = [
  ExtractPlaceholders<EnNamespaceCatalogs[N][K]>,
] extends [never]
  ? undefined
  : {
      readonly [P in ExtractPlaceholders<EnNamespaceCatalogs[N][K]>]:
        | number
        | string;
    };

export type PlainMessageKey<N extends I18nNamespace> = {
  readonly [K in MessageKey<N>]: [MessageParams<N, K>] extends [undefined]
    ? K
    : never;
}[MessageKey<N>];

export type NamespaceTranslator<N extends I18nNamespace> = <
  K extends MessageKey<N>,
>(
  key: K,
  ...args: [MessageParams<N, K>] extends [undefined]
    ? []
    : [params: MessageParams<N, K>]
) => string;

const PLACEHOLDER_PATTERN = /\{(?<name>[a-zA-Z0-9_]+)\}/gu;

/** Extracts the set of unique `{placeholder}` names from a message template. */
export const extractPlaceholderNames = (template: string) => {
  const names = new Set<string>();

  for (const match of template.matchAll(PLACEHOLDER_PATTERN)) {
    const name = match.groups?.name;

    if (name !== undefined) {
      names.add(name);
    }
  }

  return names;
};

/** Substitutes `{name}` placeholders in a translated message template. */
export const interpolateMessage = (
  template: string,
  params?: Readonly<Record<string, number | string>>
) => {
  if (params === undefined) {
    return template;
  }

  return template.replaceAll(PLACEHOLDER_PATTERN, (full, name: string) => {
    if (!Object.hasOwn(params, name)) {
      return full;
    }

    return String(params[name]);
  });
};
