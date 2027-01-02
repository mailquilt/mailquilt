import type { SignupFieldErrorKind } from "@repo/core";
import { DEFAULT_RECIPIENT_LOCALE } from "@repo/domain";
import type { AddressFlag, RecipientLocale } from "@repo/domain";

import { interpolateText } from "./i18n-types.ts";
import type { PublicPagesCopy } from "./i18n-types.ts";
import { ASIA_AFRICA_COPY } from "./locales/asia-africa.ts";
import { EUROPE_EAST_RTL_COPY } from "./locales/europe-east-rtl.ts";
import { EUROPE_WEST_NORTH_COPY } from "./locales/europe-west-north.ts";
import { SIGNUP_V2_COPY } from "./locales/signup-v2.ts";

export { interpolateNodes, interpolateText } from "./i18n-types.ts";

export { SIGNUP_V2_COPY } from "./locales/signup-v2.ts";

export { reconfirmPageCopy } from "./locales/reconfirm.ts";

export {
  emailFrequencyLabelFor,
  preferenceRetentionCopy,
} from "./locales/preference-retention.ts";

export { trackingPrivacyCopy } from "./locales/tracking-privacy.ts";

export type { PublicPagesCopy } from "./i18n-types.ts";

export type { SignupV2Copy } from "./locales/signup-v2.ts";

/** Server-only dictionary of recipient-facing public-page copy for all 50 supported locales. */
export const PUBLIC_PAGES_COPY: Readonly<
  Record<RecipientLocale, PublicPagesCopy>
> = {
  ...EUROPE_WEST_NORTH_COPY,
  ...EUROPE_EAST_RTL_COPY,
  ...ASIA_AFRICA_COPY,
};

/** Returns the server-only public-page copy dictionary for `locale` (defaulting to `"en"`). */
export const publicPagesCopy = (
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => PUBLIC_PAGES_COPY[locale];

const MAX_HEADING_LISTS = 3;

/** Joins one or more List names using the locale's conjunction, or returns the fallback phrase when empty. */
export const formatListNames = (
  names: readonly string[],
  copy: PublicPagesCopy
) => {
  if (names.length === 0) {
    return copy.common.theseEmails;
  }

  if (names.length === 1) {
    return names[0] ?? "";
  }

  return interpolateText(copy.common.listAnd, {
    a: names.slice(0, -1).join(", "),
    b: names.at(-1) ?? "",
  });
};

/** Joins up to `MAX_HEADING_LISTS` List names for page headings, collapsing extra Lists into a localized remainder count. */
export const formatHeadingListNames = (
  names: readonly string[],
  copy: PublicPagesCopy
) => {
  if (names.length <= MAX_HEADING_LISTS) {
    return formatListNames(names, copy);
  }

  return interpolateText(copy.common.listMore, {
    count: names.length - MAX_HEADING_LISTS,
    shown: names.slice(0, MAX_HEADING_LISTS).join(", "),
  });
};

/** Returns the server-only Signup Form v2 & ALTCHA copy for `locale` (defaulting to `"en"`). */
export const signupV2Copy = (
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => SIGNUP_V2_COPY[locale];

/** Localized inline validation message for a Signup Form v2 custom field error. */
export const signupFieldErrorForLocale = (
  kind: SignupFieldErrorKind,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = signupV2Copy(locale);

  if (kind === "required") {
    return copy.fieldRequiredError;
  }

  if (kind === "invalid_number") {
    return copy.fieldInvalidNumberError;
  }

  if (kind === "invalid_date") {
    return copy.fieldInvalidDateError;
  }

  return copy.fieldTooLongError;
};

/** Localized inline signup validation error message for a blocked `AddressFlag`. */
export const signupBlockedMessageForLocale = (
  reason: AddressFlag,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const { signup } = publicPagesCopy(locale);

  if (reason === "role") {
    return signup.blockedRoleError;
  }

  if (reason === "disposable") {
    return signup.blockedDisposableError;
  }

  if (reason === "no_mx") {
    return signup.blockedNoMxError;
  }

  if (reason === "vendor-catch-all") {
    return signup.blockedCatchAllError;
  }

  if (reason === "vendor-invalid") {
    return signup.blockedInvalidError;
  }

  return signup.blockedUnknownError;
};
