import { LinkButton } from "@cloudflare/kumo";

import { useT } from "../i18n/i18n-context.tsx";
import { EmptyState } from "../layout/empty-state.tsx";

/** In place of an organization page before the person has an Organization. */
export const NeedsOrganization = ({
  description,
  title,
}: {
  description?: string;
  title: string;
}) => {
  const t = useT("audience");

  return (
    <div className="mq-page-body flex min-h-full flex-1 flex-col items-center justify-center pt-8 pb-20">
      <EmptyState
        actions={
          <LinkButton href="/" variant="primary">
            {t("actionGoToHome")}
          </LinkButton>
        }
        description={description ?? t("needsOrgDefaultDesc")}
        headingLevel="h1"
        icon="slot"
        title={title}
      />
    </div>
  );
};
