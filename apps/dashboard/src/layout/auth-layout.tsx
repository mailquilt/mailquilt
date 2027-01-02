import { Link } from "@tanstack/react-router";

import { FlyingGeeseQuilt } from "../brand/flying-geese-quilt.tsx";
import { MailquiltLogo } from "../brand/logo.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { CrashPlaceContext } from "./crash-place.ts";

const REPOSITORY_URL = "https://github.com/mailquilt/mailquilt";

const CostLabelAtSesListPrice = () => {
  const t = useT("homeAuth");

  return (
    <figure className="relative max-w-[26rem] rounded-quilt-label bg-kumo-base px-8 pt-7 pb-7 shadow-quilt-label">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-[7px] rounded-xs border-2 border-dashed border-(--mq-seam)"
      />
      <p className="mb-3.5 font-display text-display font-semibold text-kumo-strong">
        {t("layoutAuthCostLine1")}
        <br />
        {t("layoutAuthCostLine2")}
        <br />
        <span className="text-(--mq-accent-text)">
          {t("layoutAuthCostLine3")}
        </span>
      </p>
      <figcaption className="text-base text-(--mq-body)">
        {t("layoutAuthCostCaption")}
      </figcaption>
    </figure>
  );
};

const HostedValueLabel = () => {
  const t = useT("homeAuth");

  return (
    <figure className="relative max-w-[26rem] rounded-quilt-label bg-kumo-base px-8 pt-7 pb-7 shadow-quilt-label">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-[7px] rounded-xs border-2 border-dashed border-(--mq-seam)"
      />
      <p className="mb-3.5 font-display text-display font-semibold text-kumo-strong">
        {t("layoutAuthHostedLine1")}
        <br />
        {t("layoutAuthHostedLine2")}
        <br />
        <span className="text-(--mq-accent-text)">
          {t("layoutAuthHostedLine3")}
        </span>
      </p>
      <figcaption className="text-base text-(--mq-body)">
        {t("layoutAuthHostedCaption")}
      </figcaption>
    </figure>
  );
};

/**
 * Every signed-out page: one light block, the same one signed-in pages sit
 * in, set into the Flying Geese quilt with the frame's 8px seam, and the
 * form centred in it. The cost label is sewn onto the quilt beside it.
 * Phones and tablets get a band of the quilt above the block.
 */
export const AuthLayout = ({
  children,
  compact = false,
  footerNote,
  hosted = false,
}: {
  children: React.ReactNode;
  compact?: boolean;
  footerNote?: React.ReactNode;
  hosted?: boolean;
}) => {
  const tShell = useT("shell");
  const t = useT("homeAuth");

  const showFooter =
    (footerNote !== undefined && footerNote !== null) || !hosted;

  return (
    <div className="mq-auth grid min-h-svh grid-rows-[auto_minmax(0,1fr)] lg:grid-cols-[minmax(0,37.5rem)_minmax(0,1fr)] lg:grid-rows-1">
      <FlyingGeeseQuilt className="h-24 w-full sm:h-40 lg:hidden" />
      <div
        className={`relative z-1 -mt-3 flex flex-col rounded-t-xl bg-kumo-base px-5 sm:mx-2 sm:px-10 lg:m-2 lg:mr-0 lg:rounded-xl lg:px-18 ${
          compact ? "pt-6 pb-5 lg:pt-8 lg:pb-6" : "pt-9 pb-7 lg:pt-12"
        }`}
      >
        <div className="mx-auto flex w-full max-w-auth-form flex-1 flex-col">
          <header>
            <Link
              aria-label={tShell("mailquiltHome")}
              className="inline-block rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-kumo-focus"
              to="/"
            >
              <MailquiltLogo className="h-7 w-auto" />
            </Link>
          </header>
          <main
            className={`flex flex-1 items-start focus:outline-none lg:items-center ${
              compact ? "pt-6 pb-5 lg:pt-5 lg:pb-5" : "pt-12 pb-12"
            }`}
            tabIndex={-1}
          >
            <div className="w-full">
              <CrashPlaceContext value="auth">{children}</CrashPlaceContext>
            </div>
          </main>
          {showFooter ? (
            <footer
              className={`flex flex-col border-t border-kumo-hairline text-kumo-subtle ${
                compact ? "gap-1.5 pt-4 text-sm" : "gap-2 pt-5 text-base"
              }`}
            >
              {footerNote}
              {hosted ? null : (
                <p>
                  {t("layoutAuthOpenSourcePrefix")}
                  <a
                    className="inline-flex min-h-6 items-center underline decoration-kumo-hairline underline-offset-4 hover:text-kumo-strong"
                    href={REPOSITORY_URL}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {t("layoutAuthReadCodeOnGitHub")}
                    <span className="sr-only">
                      {t("layoutOpensInNewTabSr")}
                    </span>
                  </a>
                </p>
              )}
            </footer>
          ) : null}
        </div>
      </div>
      <aside className="relative hidden overflow-hidden lg:sticky lg:top-0 lg:block lg:h-svh">
        <FlyingGeeseQuilt className="absolute inset-0 size-full" />
        <div className="absolute right-10 bottom-10 left-10 flex justify-end xl:bottom-14">
          {hosted ? <HostedValueLabel /> : <CostLabelAtSesListPrice />}
        </div>
      </aside>
    </div>
  );
};

/** The heading on every auth screen, in the display face. */
export const AuthHeading = ({
  children,
  compact = false,
  description,
}: {
  children: React.ReactNode;
  compact?: boolean;
  description?: React.ReactNode;
}) => (
  <div className={`flex flex-col ${compact ? "mb-5 gap-2" : "mb-8 gap-3"}`}>
    <h1 className="font-display text-display-lg font-semibold text-balance break-words text-kumo-strong max-sm:text-display-md">
      {children}
    </h1>
    {description ? (
      <p className="text-base text-pretty text-kumo-subtle">{description}</p>
    ) : null}
  </div>
);
