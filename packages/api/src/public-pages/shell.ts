import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import {
  absolutizePublicAssetUrl,
  DEFAULT_RECIPIENT_LOCALE,
  emailBreakPoints,
  grievanceOfficerHref,
  isSafeBrandLogoUrl,
  isValidPrivacyNoticeUrl,
  privacyNoticeLabelsFor,
  textDirectionOf,
} from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { Context } from "effect";
import { createElement as h } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { interpolateText, publicPagesCopy } from "./i18n.ts";

// WARNING: the dashboard's build publishes its minimal stylesheet, with Kumo and the Mailquilt theme, under this name (apps/dashboard/vite.config.ts); rename both together.
const STYLESHEET = "/public-pages.css";

/**
 * Path linked by server-rendered public pages for their stylesheet. Defaults to
 * `"/public-pages.css"` and is overridden at server boot with the content-hashed
 * immutable path `"/public-pages.<hash>.css"`.
 */
export class PublicPagesStylesheet extends Context.Reference<string>(
  "@repo/api/PublicPagesStylesheet",
  { defaultValue: () => STYLESHEET }
) {}

/**
 * Sets light or dark before the first paint, as the dashboard does
 * (`apps/dashboard/src/theme/theme.ts`): the visitor's saved choice, or else
 * their device's. Without JavaScript the page stays light.
 */
export const THEME_SCRIPT = `{const apply=()=>{let saved=null;try{saved=localStorage.getItem("mailquilt-theme")}catch{saved=null}const dark=saved==="dark"||(saved!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.mode=dark?"dark":"light"};apply();matchMedia("(prefers-color-scheme: dark)").addEventListener("change",apply)}`;

/** `THEME_SCRIPT`'s SHA-256, so the Content Security Policy allows it and nothing else. */
export const THEME_SCRIPT_HASH =
  "sha256-jKoITROcYU+fx/48QvXIt6+dWlcPqV3Jeizu5jECuFs=";

/**
 * The field every form on these pages posts. A post without it is a mail
 * app's one-click unsubscribe (RFC 8058), which gets no redirect.
 */
export const PAGE_FIELD = { name: "from", value: "page" } as const;

export type BlockKind = "full" | "empty" | "all";

const dashed = {
  fill: "none",
  stroke: "currentColor",
} as const;

/**
 * The logo's blocks: a full envelope block, the empty dashed slot, or a row
 * of three slots. `className` sizes it; the page's own is large.
 */
export const Block = ({
  className = "mq-public-block",
  kind,
}: {
  readonly className?: string;
  readonly kind: BlockKind;
}) => {
  if (kind === "full") {
    return h(
      "svg",
      {
        "aria-hidden": true,
        className,
        viewBox: "0 0 72 72",
      },
      h("rect", {
        fill: "currentColor",
        height: 64,
        rx: 6,
        width: 64,
        x: 4,
        y: 4,
      }),
      h("rect", {
        fill: "var(--color-kumo-base)",
        height: 26,
        rx: 2,
        width: 40,
        x: 16,
        y: 24,
      }),
      h("path", {
        d: "M17 25 L36 39 L55 25",
        fill: "none",
        stroke: "currentColor",
        strokeLinejoin: "round",
        strokeWidth: 3,
      })
    );
  }

  if (kind === "empty") {
    return h(
      "svg",
      {
        "aria-hidden": true,
        className,
        viewBox: "0 0 72 72",
      },
      h("rect", {
        ...dashed,
        height: 62,
        opacity: 0.6,
        rx: 6,
        strokeDasharray: "6 5",
        strokeWidth: 2.5,
        width: 62,
        x: 5,
        y: 5,
      })
    );
  }

  return h(
    "svg",
    {
      "aria-hidden": true,
      className: `${className} mq-public-block-row`,
      viewBox: "0 0 136 40",
    },
    ...[0, 48, 96].map((x) =>
      h("rect", {
        ...dashed,
        height: 34,
        key: x,
        opacity: 0.6,
        rx: 5,
        strokeDasharray: "6 5",
        strokeWidth: 2.5,
        width: 34,
        x: x + 3,
        y: 3,
      })
    )
  );
};

const PageField = () =>
  h("input", {
    name: PAGE_FIELD.name,
    type: "hidden",
    value: PAGE_FIELD.value,
  });

export const PostButton = ({
  action,
  label,
  variant,
}: {
  readonly action: string;
  readonly label: string;
  readonly variant: "primary" | "secondary";
}) =>
  h(
    "form",
    { action, method: "post" },
    h(PageField),
    h(Button, { className: "mq-public-action", type: "submit", variant }, label)
  );

/** Controls which operator-specific links, Organization privacy/grievance links, and stylesheet path appear on public pages. */
export interface PublicPageFooter {
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly hosted: boolean;
  /** Absolute `${PUBLIC_PAGES_URL}` origin used for instance-level links (`/abuse`, `/legal/*`) when rendered on a custom `public_pages_domain`. */
  readonly operatorBaseUrl?: string | undefined;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly showAbuseLink: boolean;
  readonly stylesheet?: string | undefined;
}

const renderOrgNoticeFooter = (
  footer: PublicPageFooter | undefined,
  locale: RecipientLocale
) => {
  const privacyUrl = footer?.privacyNoticeUrl?.trim();
  const grievance = footer?.grievanceOfficerContact?.trim();

  const hasPrivacy =
    privacyUrl !== undefined &&
    privacyUrl !== "" &&
    isValidPrivacyNoticeUrl(privacyUrl);

  const hasGrievance = grievance !== undefined && grievance !== "";

  if (!hasPrivacy && !hasGrievance) {
    return null;
  }

  const labels = privacyNoticeLabelsFor(locale);
  const dir = textDirectionOf(locale);
  const items: ReactNode[] = [];

  if (hasPrivacy) {
    items.push(
      h(
        "a",
        {
          href: privacyUrl,
          key: "privacy-notice",
          rel: "noopener noreferrer",
          target: "_blank",
        },
        labels.privacyNotice
      )
    );
  }

  if (hasGrievance) {
    const href = grievanceOfficerHref(grievance);

    items.push(
      href === null
        ? h(
            "span",
            { key: "grievance-officer" },
            `${labels.grievanceOfficer}: ${grievance}`
          )
        : h(
            "a",
            {
              href,
              key: "grievance-officer",
              rel: href.toLowerCase().startsWith("https://")
                ? "noopener noreferrer"
                : undefined,
              target: href.toLowerCase().startsWith("https://")
                ? "_blank"
                : undefined,
            },
            labels.grievanceOfficer
          )
    );
  }

  return h(
    "div",
    { className: "mq-public-org-notice", dir, lang: locale },
    ...items
  );
};

const resolveHeaderMark = ({
  block,
  brandLogoUrl,
  lead,
  operatorBaseUrl,
  sender,
}: {
  readonly block?: BlockKind | undefined;
  readonly brandLogoUrl?: string | null | undefined;
  readonly lead?: ReactNode;
  readonly operatorBaseUrl?: string | undefined;
  readonly sender?: string | undefined;
}) => {
  if (
    brandLogoUrl !== undefined &&
    brandLogoUrl !== null &&
    isSafeBrandLogoUrl(brandLogoUrl)
  ) {
    const resolvedLogoUrl = absolutizePublicAssetUrl(
      brandLogoUrl,
      operatorBaseUrl
    );

    if (resolvedLogoUrl !== null) {
      return h("img", {
        alt: sender ?? "",
        className: "mq-public-logo",
        src: resolvedLogoUrl,
      });
    }
  }

  return block === undefined ? lead : h(Block, { kind: block });
};

const renderPageFooter = (
  footer: PublicPageFooter | undefined,
  footerVariant: "legal" | "recipient",
  locale: RecipientLocale
) => {
  const isLegalFooter = footerVariant === "legal";
  const isHostedLegal = isLegalFooter && footer?.hosted === true;
  const operatorBaseUrl = footer?.operatorBaseUrl ?? "";

  const operatorHref = (path: string) =>
    operatorBaseUrl === "" ? path : `${operatorBaseUrl}${path}`;

  return h(
    "footer",
    { className: "mq-public-footer", dir: "ltr", lang: "en" },
    renderOrgNoticeFooter(footer, locale),
    h(
      "span",
      null,
      "Sent with ",
      h(
        "a",
        {
          href: "https://mailquilt.com?utm_source=mailquilt_footer&utm_medium=public_page",
          rel: "noopener noreferrer",
          target: "_blank",
        },
        "Mailquilt"
      )
    ),
    footer?.showAbuseLink === true
      ? h("a", { href: operatorHref("/abuse") }, "Report abuse")
      : null,
    isLegalFooter
      ? h("a", { href: operatorHref("/legal/terms") }, "Terms")
      : null,
    h("a", { href: operatorHref("/legal/privacy") }, "Privacy"),
    isLegalFooter
      ? h(
          "a",
          { href: operatorHref("/legal/acceptable-use") },
          "Acceptable use"
        )
      : null,
    isHostedLegal ? h("a", { href: operatorHref("/legal/dpa") }, "DPA") : null,
    isHostedLegal
      ? h("a", { href: operatorHref("/legal/subprocessors") }, "Subprocessors")
      : null
  );
};

/**
 * A whole public page: the shell, a block or another picture (`lead`) at
 * the top, the sender and title, and the body.
 */
export const page = ({
  align = "center",
  block,
  body,
  brandLogoUrl,
  extraHead,
  footer,
  footerVariant = "recipient",
  lead,
  locale = DEFAULT_RECIPIENT_LOCALE,
  sender,
  tabTitle,
  title,
  titleDir,
  titleLang,
}: {
  readonly align?: "center" | "left";
  readonly block?: BlockKind;
  readonly body: ReactNode;
  /** Optional validated Organization Brand Kit logo URL shown at the top of the page when configured. */
  readonly brandLogoUrl?: string | null | undefined;
  /** Optional raw `<head>` tags (e.g. Cloudflare Turnstile widget script). */
  readonly extraHead?: string | undefined;
  /** Operator-specific footer flags; defaults to hiding Cloud and abuse links. */
  readonly footer?: PublicPageFooter | undefined;
  /** `"recipient"` trims B2B legal links (`Terms`, `Acceptable use`, `DPA`, `Subprocessors`); `"legal"` shows the full operator legal footer. */
  readonly footerVariant?: "recipient" | "legal" | undefined;
  readonly lead?: ReactNode;
  /** Recipient-facing BCP-47 locale controlling `<html lang>` and `dir`. */
  readonly locale?: RecipientLocale | undefined;
  readonly sender?: string;
  /** What the browser's tab says, and a screen reader reads first on load, when it isn't the title, such as what just changed. */
  readonly tabTitle?: string | undefined;
  readonly title: string;
  /** Optional explicit direction for `<h1>` when title copy fell back to English on a non-English/RTL page. */
  readonly titleDir?: "ltr" | "rtl" | undefined;
  /** Optional explicit language for `<h1>` when title copy fell back to English on a non-English/RTL page. */
  readonly titleLang?: RecipientLocale | undefined;
}) => {
  const dir = textDirectionOf(locale);

  const headingProps =
    titleDir === undefined && titleLang === undefined
      ? null
      : { dir: titleDir, lang: titleLang };

  const headerMark = resolveHeaderMark({
    block,
    brandLogoUrl,
    lead,
    operatorBaseUrl: footer?.operatorBaseUrl,
    sender,
  });

  return [
    `<!doctype html><html lang="${locale}" dir="${dir}" data-theme="mailquilt"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    renderToStaticMarkup(
      h("title", null, tabTitle === undefined ? title : `${tabTitle} ${title}`)
    ),
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    `<script>${THEME_SCRIPT}</script>`,
    extraHead ?? "",
    `<link rel="stylesheet" href="${footer?.stylesheet ?? STYLESHEET}"></head>`,
    renderToStaticMarkup(
      h(
        "body",
        null,
        h(
          "main",
          {
            className:
              align === "left" ? "mq-public mq-public-left" : "mq-public",
          },
          headerMark,
          sender === undefined
            ? null
            : h(
                "p",
                { className: "mq-public-sender" },
                h("bdi", { dir: "ltr" }, sender)
              ),
          h("h1", headingProps, title),
          body
        ),
        renderPageFooter(footer, footerVariant, locale)
      )
    ),
    "</html>",
  ].join("");
};

export const Email = ({ address }: { readonly address: string }) =>
  h(
    "bdi",
    { className: "mq-public-email", dir: "ltr" },
    ...emailBreakPoints(address).flatMap((part, index) =>
      index === 0 ? [part] : [h("wbr", { key: `break-${index}` }), part]
    )
  );

/** Opens the Contact's preferences page, where they choose which Lists they get. */
export const ManagePreferences = ({
  href,
  locale = DEFAULT_RECIPIENT_LOCALE,
}: {
  readonly href: string;
  readonly locale?: RecipientLocale | undefined;
}) => {
  const copy = publicPagesCopy(locale);

  const link: ReactNode = h(
    LinkButton,
    { className: "mq-public-action", href, variant: "secondary" },
    copy.common.managePreferences
  );

  return link;
};

/** Offers the Opt-out: no more marketing email from the Organization. */
export const StopAllForm = ({
  action,
  locale = DEFAULT_RECIPIENT_LOCALE,
  organizationName,
}: {
  readonly action: string;
  readonly locale?: RecipientLocale | undefined;
  readonly organizationName: string;
}) => {
  const copy = publicPagesCopy(locale);

  return h(
    "form",
    { action, className: "mq-public-more", method: "post" },
    h(PageField),
    h(
      "p",
      null,
      interpolateText(copy.common.stopAllPrompt, {
        organization: organizationName,
      })
    ),
    h(
      Button,
      { type: "submit", variant: "secondary" },
      copy.common.stopAllButton
    )
  );
};
