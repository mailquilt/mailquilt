import { LinkButton } from "@cloudflare/kumo";

import { QuiltSlot } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { AuthHeading, AuthLayout } from "./auth-layout.tsx";

/** Any address the dashboard has no page for: an empty slot in the quilt. */
export const NotFound = () => {
  const t = useT("homeAuth");

  return (
    <AuthLayout>
      <QuiltSlot className="mb-7 size-12" />
      <AuthHeading description={t("layoutNotFoundDescription")}>
        {t("layoutNotFoundTitle")}
      </AuthHeading>
      <LinkButton
        className="w-full justify-center max-sm:h-11"
        href="/"
        variant="primary"
      >
        {t("layoutGoToMailquilt")}
      </LinkButton>
    </AuthLayout>
  );
};
