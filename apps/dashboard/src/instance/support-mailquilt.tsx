import { Button, LinkButton } from "@cloudflare/kumo";

import { HeartIcon, StarIcon, XIcon } from "../icons/icons.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";

const GITHUB_REPOSITORY_URL = "https://github.com/mailquilt/mailquilt";

const GITHUB_SPONSORS_URL = "https://github.com/sponsors/yourcodebuddy-in";

const SUPPORT_PROMPT_STORAGE_KEY = "mailquilt.support-prompt-dismissed";

/** Decides whether the one-time self-hosted Home support strip should render. */
export const shouldShowSupportPrompt = ({
  dismissed,
  hasDeliveredEmail,
  hosted,
  instanceAdmin,
  whatsNextActive,
  whatsNextPending,
}: {
  readonly dismissed: boolean;
  readonly hasDeliveredEmail: boolean;
  readonly hosted: boolean | undefined;
  readonly instanceAdmin: boolean;
  readonly whatsNextActive: boolean;
  readonly whatsNextPending: boolean;
}) =>
  instanceAdmin &&
  hosted === false &&
  !dismissed &&
  !whatsNextPending &&
  !whatsNextActive &&
  hasDeliveredEmail;

/** Reads whether the self-hosted admin permanently dismissed the Home support strip. */
export const isSupportPromptDismissed = () => {
  try {
    return localStorage.getItem(SUPPORT_PROMPT_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
};

/** Permanently dismisses the self-hosted Home support strip in browser storage. */
export const dismissSupportPrompt = () => {
  try {
    localStorage.setItem(SUPPORT_PROMPT_STORAGE_KEY, "1");

    return true;
  } catch {
    return false;
  }
};

const SupportMailquiltLinks = () => (
  <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:gap-2.5 max-sm:*:h-11 max-sm:*:min-w-fit max-sm:*:flex-1 max-sm:*:justify-center max-sm:*:whitespace-nowrap">
    <LinkButton
      className="h-9 justify-center whitespace-nowrap"
      external
      href={GITHUB_REPOSITORY_URL}
      icon={StarIcon}
      variant="secondary"
    >
      Star on GitHub
      <span className="sr-only"> (opens in a new tab)</span>
    </LinkButton>
    <LinkButton
      className="h-9 justify-center whitespace-nowrap"
      external
      href={GITHUB_SPONSORS_URL}
      icon={HeartIcon}
      variant="secondary"
    >
      Sponsor
      <span className="sr-only"> (opens in a new tab)</span>
    </LinkButton>
  </div>
);

/**
 * Quiet, one-time, permanently dismissible Home Overview footer strip shown to
 * self-hosted instance admins after their first real send (and never alongside
 * `What’s next`).
 */
export const SupportMailquiltStrip = ({
  onDismiss,
}: {
  readonly onDismiss: () => void;
}) => (
  <section
    aria-labelledby="home-support-mailquilt-heading"
    className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-5 py-4 max-sm:px-4"
  >
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-x-3">
      <div className="flex min-w-0 flex-col gap-1 sm:pr-3">
        <h2
          className="text-sm font-semibold text-kumo-strong"
          id="home-support-mailquilt-heading"
        >
          Support Mailquilt
        </h2>
        <p className="text-sm leading-5 text-pretty text-kumo-subtle">
          Free to self-host under AGPL-3.0. Star the repo to help others find
          it, or back development on GitHub Sponsors.
        </p>
      </div>
      <div className="col-span-2 sm:col-span-1 sm:col-start-2 sm:row-start-1">
        <SupportMailquiltLinks />
      </div>
      <div className="col-start-2 row-start-1 flex items-center sm:col-start-3 sm:border-l sm:border-kumo-hairline sm:pl-3">
        <Button
          aria-label="Dismiss support prompt"
          className="-mt-1.5 -mr-1.5 size-10 shrink-0 justify-center px-0 sm:mt-0 sm:mr-0 sm:size-9"
          onClick={onDismiss}
          size="xs"
          type="button"
          variant="ghost"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </div>
  </section>
);

/**
 * Passive, permanent Open source section on self-hosted Instance settings so
 * admins can always find the GitHub repository and GitHub Sponsors page.
 */
export const OpenSourceSection = () => (
  <SettingsSection
    about="Mailquilt is free to self-host under AGPL-3.0."
    title="Open source"
  >
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-base font-medium text-kumo-strong">
          Support Mailquilt
        </p>
        <p className="text-sm leading-5 text-pretty text-kumo-subtle">
          If Mailquilt is working well for your team, starring the repository
          helps others find it, and GitHub Sponsors funds ongoing development.
        </p>
      </div>
      <SupportMailquiltLinks />
    </div>
  </SettingsSection>
);
