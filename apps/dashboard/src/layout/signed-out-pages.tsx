import { useLocation } from "@tanstack/react-router";

import { useT } from "../i18n/i18n-context.tsx";
import { SetupGate, useInstanceStatusOfGate } from "../instance/setup-gate.tsx";
import { AuthLayout } from "./auth-layout.tsx";

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const LEGAL_LINK_CLASS =
  "inline-flex min-h-6 items-center rounded-sm underline decoration-kumo-hairline underline-offset-4 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus";

const SignUpLegalFooter = ({
  publicPagesOrigin,
}: {
  readonly publicPagesOrigin: string;
}) => {
  const t = useT("homeAuth");

  return (
    <p className="text-sm text-kumo-subtle">
      {t("layoutLegalPrefix")}
      <a
        className={LEGAL_LINK_CLASS}
        href={`${publicPagesOrigin}/legal/terms`}
        rel="noopener noreferrer"
        target="_blank"
      >
        {t("layoutLegalTerms")}
        <span className="sr-only">{t("layoutOpensInNewTabSr")}</span>
      </a>
      ,{" "}
      <a
        className={LEGAL_LINK_CLASS}
        href={`${publicPagesOrigin}/legal/privacy`}
        rel="noopener noreferrer"
        target="_blank"
      >
        {t("layoutLegalPrivacy")}
        <span className="sr-only">{t("layoutOpensInNewTabSr")}</span>
      </a>
      {t("layoutLegalAnd")}
      <a
        className={LEGAL_LINK_CLASS}
        href={`${publicPagesOrigin}/legal/acceptable-use`}
        rel="noopener noreferrer"
        target="_blank"
      >
        {t("layoutLegalAcceptableUse")}
        <span className="sr-only">{t("layoutOpensInNewTabSr")}</span>
      </a>
      .
    </p>
  );
};

const SignedOutAuthLayout = ({ children }: { children: React.ReactNode }) => {
  const { pathname } = useLocation();
  const status = useInstanceStatusOfGate();

  const isSignUp = stripTrailingSlashes(pathname) === "/sign-up";

  const legalOrigin =
    isSignUp && status.hosted && status.signUp === "open"
      ? status.publicPagesOrigin
      : null;

  return (
    <AuthLayout
      compact={isSignUp}
      footerNote={
        legalOrigin === null ? undefined : (
          <SignUpLegalFooter publicPagesOrigin={legalOrigin} />
        )
      }
      hosted={status.hosted}
    >
      {children}
    </AuthLayout>
  );
};

/**
 * Every signed-out page, behind the install's setup status: the whole page
 * waits for it, then draws its layout and content at once.
 */
export const SignedOutPages = ({ children }: { children: React.ReactNode }) => (
  <SetupGate>
    <SignedOutAuthLayout>{children}</SignedOutAuthLayout>
  </SetupGate>
);
