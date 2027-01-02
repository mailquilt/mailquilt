import { Banner } from "@cloudflare/kumo";
import {
  DASHBOARD_UI_LOCALE_INFO,
  DASHBOARD_UI_LOCALES,
  normalizeDashboardUiLocale,
} from "@repo/domain";
import type { DashboardUiLocale } from "@repo/domain";
import { useMutation } from "@tanstack/react-query";
import { Predicate } from "effect";
import { useId, useMemo, useState } from "react";

import { callApi } from "../api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { useI18n, useT } from "../i18n/i18n-context.tsx";
import { getCachedLocaleNamespace } from "../i18n/loader.ts";
import { EN_BASE_CATALOGS } from "../i18n/namespaces.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { authClient } from "./auth-client.ts";

const BROWSER_DEFAULT_VALUE = "browser" as const;

type LanguageSelectValue = DashboardUiLocale | typeof BROWSER_DEFAULT_VALUE;

const formatLocaleOptionLabel = (code: DashboardUiLocale) => {
  const info = DASHBOARD_UI_LOCALE_INFO[code];

  return info.nativeName === info.englishName
    ? info.nativeName
    : `${info.nativeName} (${info.englishName})`;
};

const syncSessionUiLocale = (uiLocale: DashboardUiLocale | null) => {
  const sessionAtom = authClient.$store.atoms.session;

  if (!sessionAtom) {
    return;
  }

  const current = sessionAtom.value;

  if (current === undefined || current.data === null) {
    return;
  }

  sessionAtom.set({
    ...current,
    data: {
      ...current.data,
      user: {
        ...current.data.user,
        uiLocale,
      },
    },
  });
};

type ParsedSelectValue =
  | { readonly kind: "invalid" }
  | { readonly kind: "valid"; readonly locale: DashboardUiLocale | null };

const parseSelectValue = (value: string | null) => {
  if (value === BROWSER_DEFAULT_VALUE) {
    return { kind: "valid", locale: null } satisfies ParsedSelectValue;
  }

  if (Predicate.isString(value)) {
    const normalized = normalizeDashboardUiLocale(value);

    if (normalized !== null) {
      return { kind: "valid", locale: normalized } satisfies ParsedSelectValue;
    }
  }

  return { kind: "invalid" } satisfies ParsedSelectValue;
};

/**
 * Personal dashboard interface language selector rendered on `/account`.
 * Persists `users.ui_locale` via `PUT /api/account/ui-locale` without
 * affecting Organization recipient email or public-page locales.
 */
export const InterfaceLanguageSection = () => {
  const account = useAccount();
  const { browserLocale, setUserLocale, userLocale } = useI18n();
  const t = useT("account");
  const toasts = useConfirmationToast();
  const helperId = useId();

  const [pendingLocale, setPendingLocale] = useState<
    DashboardUiLocale | null | undefined
  >(undefined);

  const savedLocale =
    userLocale ?? normalizeDashboardUiLocale(account.uiLocale);

  const activeSelection =
    pendingLocale === undefined ? savedLocale : pendingLocale;

  const selectedValue: LanguageSelectValue =
    activeSelection === null ? BROWSER_DEFAULT_VALUE : activeSelection;

  const browserLanguageName =
    DASHBOARD_UI_LOCALE_INFO[browserLocale].nativeName;

  const browserDefaultLabel = t("languageBrowserDefault", {
    language: browserLanguageName,
  });

  const items = useMemo<Record<LanguageSelectValue, string>>(
    () => ({
      browser: browserDefaultLabel,
      de: formatLocaleOptionLabel("de"),
      en: formatLocaleOptionLabel("en"),
      es: formatLocaleOptionLabel("es"),
      fr: formatLocaleOptionLabel("fr"),
      it: formatLocaleOptionLabel("it"),
      pt: formatLocaleOptionLabel("pt"),
    }),
    [browserDefaultLabel]
  );

  const update = useMutation({
    mutationFn: async (nextLocale: DashboardUiLocale | null) => {
      const saved = await callApi((client) =>
        client.account.updateUiLocale({
          payload: { uiLocale: nextLocale },
        })
      );

      syncSessionUiLocale(saved.uiLocale);
      await setUserLocale(saved.uiLocale);

      return saved;
    },
    onSettled: () => {
      setPendingLocale(undefined);
    },
    onSuccess: (saved) => {
      const effectiveLocale = saved.uiLocale ?? browserLocale;

      const accountCatalog =
        getCachedLocaleNamespace(effectiveLocale, "account") ??
        EN_BASE_CATALOGS.account;

      toasts.add({
        title:
          saved.uiLocale === null
            ? accountCatalog.languageSavedBrowserDefaultToast
            : accountCatalog.languageSavedToast,
      });
    },
  });

  return (
    <SettingsSection
      about={t("languageSectionAbout")}
      title={t("languageSectionTitle")}
    >
      <div className="flex flex-col gap-3">
        <LabeledSelect
          aria-describedby={helperId}
          className="w-full"
          disabled={update.isPending}
          items={items}
          label={t("languageFieldLabel")}
          onValueChange={(value) => {
            if (update.isPending) {
              return;
            }

            const parsed = parseSelectValue(
              Predicate.isString(value) ? value : null
            );

            if (parsed.kind === "invalid" || parsed.locale === savedLocale) {
              return;
            }

            if (update.isError) {
              update.reset();
            }

            setPendingLocale(parsed.locale);
            update.mutate(parsed.locale);
          }}
          touchTall
          value={selectedValue}
        >
          <LabeledSelect.Option value={BROWSER_DEFAULT_VALUE}>
            {browserDefaultLabel}
          </LabeledSelect.Option>
          {DASHBOARD_UI_LOCALES.map((code) => (
            <LabeledSelect.Option key={code} value={code}>
              {items[code]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
        <p
          className="text-sm leading-5 text-pretty text-kumo-subtle"
          id={helperId}
        >
          {t("languageHelper")}
        </p>
        {update.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={t("languageSaveError")}
            variant="error"
          />
        ) : null}
      </div>
    </SettingsSection>
  );
};
