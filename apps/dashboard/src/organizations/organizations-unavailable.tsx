import { useT } from "../i18n/i18n-context.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import { useOrganizationsStatus } from "./organizations.tsx";

/**
 * The page area when the Organizations list couldn't be loaded, drawn as
 * every other "didn't load" state is, centred where the page's loader was so
 * nothing jumps. The sidebar and account menu stay usable, and the list also
 * retries by itself when the connection returns or the tab regains focus.
 */
export const OrganizationsUnavailable = () => {
  const t = useT("settings");
  const { retry, retrying } = useOrganizationsStatus();

  return (
    <div className="mq-page-body flex min-h-full flex-1 flex-col items-center justify-center pt-8 pb-20">
      <h1 className="sr-only">{t("instanceOrgsTitle")}</h1>
      <LoadFailed
        description={t("orgsUnavailableDescription")}
        onRetry={retry}
        retrying={retrying}
        title={t("orgsUnavailableTitle")}
      />
    </div>
  );
};
