import { Button, LinkButton } from "@cloudflare/kumo";
import { OrganizationIdSchema, hasRole } from "@repo/domain";
import type { OnboardingGoal, Organization, SendingDomain } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useContactPage, useLists } from "../audience/audience-api.ts";
import type { ContactSearch } from "../audience/contacts/contact-search.ts";
import { formatCappedCount, formatCount } from "../audience/format.ts";
import { StepBlock, StepSeam } from "../brand/quilt-block.tsx";
import type { StepState } from "../brand/quilt-block.tsx";
import { useCampaignOverview } from "../campaigns/campaigns-api.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import { MonitorIcon, PlusIcon } from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useApiKeys } from "../organizations/api-keys-api.ts";
import { CreateOrganizationForm } from "../organizations/create-organization-form.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import {
  useCreateOrganization,
  useOrganizations,
  useUpdateOnboardingGoal,
} from "../organizations/organizations.tsx";
import { PostalAddressDialog } from "../organizations/postal-address-dialog.tsx";
import { YOUR_ROLE } from "../organizations/roles.ts";
import { useSidebarCounts } from "../organizations/sidebar-counts-api.ts";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useTransactionalPage } from "../transactional/transactional-api.ts";
import { TestContactDialog } from "./test-contact-dialog.tsx";

const trackOf = (goal: OnboardingGoal | null) =>
  goal === "transactional_api"
    ? ("transactional_api" as const)
    : ("campaigns" as const);

type SetupTrack = ReturnType<typeof trackOf>;

interface SetupStep {
  readonly about: string;
  readonly built: boolean;
  readonly id:
    | "activate"
    | "domain"
    | "first-email"
    | "first-send"
    | "organization"
    | "provider";
  readonly laterNote?: string;
  readonly title: string;
  readonly youllNeed?: string;
}

const PROVIDER_CREDENTIALS_NEEDED =
  "your provider’s credentials (Lettermint EU and Postmark work without sandbox approval, alongside Amazon SES, Mailgun, SendGrid, or SMTP).";

const ORGANIZATION_STEP: SetupStep = {
  about:
    "It holds one brand’s contacts, campaigns and sending settings. Send for several brands? You can add the others later.",
  built: true,
  id: "organization",
  title: "Name your organization",
};

const PROVIDER_STEP: SetupStep = {
  about: "Mailquilt sends through your own account, at your provider’s price.",
  built: true,
  id: "provider",
  title: "Connect your sending provider",
  youllNeed: PROVIDER_CREDENTIALS_NEEDED,
};

const DOMAIN_STEP: SetupStep = {
  about:
    "Gmail and Yahoo reject email from a domain whose DKIM and DMARC records don’t pass, so campaigns are sent only from one that does.",
  built: true,
  id: "domain",
  title: "Verify your sending domain",
  youllNeed:
    "the DKIM selectors your provider gave you, and access to your domain’s DNS.",
};

const TRACK_STEPS: Record<SetupTrack, readonly SetupStep[]> = {
  campaigns: [
    ORGANIZATION_STEP,
    {
      about:
        "Open a starter draft styled with your brand kit. Preview desktop, mobile, and dark mode right in Campaign Studio. No list, provider, or DNS needed yet.",
      built: true,
      id: "first-email",
      laterNote: "No list, provider, or DNS needed yet.",
      title: "Write and preview your first email",
    },
    PROVIDER_STEP,
    DOMAIN_STEP,
    {
      about: "Write it, choose who gets it, and send it.",
      built: true,
      id: "first-send",
      title: "Send your first campaign",
      youllNeed:
        "a list with subscribed contacts and a verified sending domain.",
    },
  ],
  transactional_api: [
    ORGANIZATION_STEP,
    PROVIDER_STEP,
    DOMAIN_STEP,
    {
      about:
        "Generate a key with transactional:send scope while DNS finishes propagating.",
      built: true,
      id: "activate",
      title: "Create an API key",
      youllNeed: "a key name and the transactional:send scope.",
    },
    {
      about:
        "Send your first message through the transactional API using your new key.",
      built: true,
      id: "first-send",
      title: "Send your first API email",
      youllNeed: "an API key and a verified sending domain.",
    },
  ],
};

const setupStepsFor = (track: SetupTrack) => TRACK_STEPS[track];

/** Copies a URL via the Clipboard API, returning `false` when unavailable (e.g. plain HTTP). */
export const writeClipboardText = async (
  clipboard: Pick<Clipboard, "writeText"> | undefined,
  text: string
) => {
  const writeText = clipboard?.writeText;

  if (writeText === undefined) {
    return false;
  }

  try {
    await writeText.call(clipboard, text);

    return true;
  } catch {
    return false;
  }
};

const DesktopHandoffLink = ({ label }: { readonly label: string }) => {
  const toasts = useConfirmationToast();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    []
  );

  const handleCopy = async () => {
    const ok = await writeClipboardText(
      navigator.clipboard,
      window.location.href
    );

    if (!ok) {
      toasts.add({ title: "Couldn’t copy link. Copy the page URL instead." });

      return;
    }

    setCopied(true);
    toasts.add({ title: "Setup link copied" });

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }

    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  return (
    <button
      className="mt-2.5 hidden min-h-6 cursor-pointer items-center gap-1.5 text-sm text-kumo-subtle underline underline-offset-3 hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:inline-flex"
      onClick={() => {
        void handleCopy();
      }}
      type="button"
    >
      <MonitorIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
};

const stateOf = (step: SetupStep, index: number, doneCount: number) => {
  if (index < doneCount) {
    return "done";
  }

  if (index > doneCount) {
    return "later";
  }

  return step.built ? "next" : "waiting";
};

const focusWhenShown = (element: HTMLElement | null) => {
  element?.focus();
};

const INLINE_LINK =
  "inline-flex min-h-6 items-center font-medium whitespace-nowrap text-kumo-strong underline underline-offset-3";

const DashedPostalMark = () => (
  <span
    aria-hidden="true"
    className="relative flex size-4.5 shrink-0 items-center justify-center font-display text-xs leading-none font-semibold text-(--mq-warn)"
  >
    <svg
      aria-hidden="true"
      className="absolute inset-0 size-4.5"
      focusable="false"
      viewBox="0 0 20 20"
    >
      <rect
        className="stroke-current"
        fill="none"
        height="17"
        rx="2.2"
        strokeDasharray="3.5 2.5"
        strokeWidth="1.75"
        width="17"
        x="1.5"
        y="1.5"
      />
    </svg>
    <span>!</span>
  </span>
);

const NameOrganization = ({
  justCreated,
  onGoalChange,
  onOrganizationCreated,
  selectedGoal,
}: {
  readonly justCreated: boolean;
  readonly onGoalChange: (goal: OnboardingGoal | null) => void;
  readonly onOrganizationCreated: (created: Organization) => void;
  readonly selectedGoal: OnboardingGoal | null;
}) => {
  const { active } = useOrganizations();
  const create = useCreateOrganization();

  if (active) {
    return (
      <p
        className="mt-1 flex items-start gap-2 text-base text-kumo-default outline-none"
        ref={justCreated ? focusWhenShown : undefined}
        tabIndex={-1}
      >
        <span className="flex h-lh items-center">
          <OrganizationPatch className="size-3.5" organizationId={active.id} />
        </span>
        <span className="min-w-0 break-words">
          <span className="font-medium text-kumo-strong">{active.name}</span> is
          ready, and you’re {YOUR_ROLE[active.role]}.
        </span>
      </p>
    );
  }

  return (
    <div className="mt-3 max-w-120">
      <CreateOrganizationForm
        create={create}
        layout="step"
        onCreated={onOrganizationCreated}
        onGoalChange={onGoalChange}
        selectedGoal={selectedGoal}
      />
    </div>
  );
};

const FirstEmailDone = ({
  campaignTotal,
}: {
  readonly campaignTotal?: number;
}) => {
  if (campaignTotal !== undefined && campaignTotal > 0) {
    return (
      <p className="mt-1 text-base text-kumo-default">
        First draft created.{" "}
        <Link className={INLINE_LINK} to="/campaigns">
          View in Campaigns
        </Link>
      </p>
    );
  }

  return (
    <p className="mt-1 text-base text-kumo-default">
      First template created.{" "}
      <Link className={INLINE_LINK} to="/templates">
        View in Templates
      </Link>
    </p>
  );
};

const FirstEmailAction = ({
  canManage,
  hasProvider,
}: {
  readonly canManage: boolean;
  readonly hasProvider: boolean;
}) => (
  <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2.5 max-sm:w-full max-sm:flex-col max-sm:items-start">
    <LinkButton
      className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
      href="/campaigns/new?starter=1"
      icon={PlusIcon}
      variant="primary"
    >
      Open in Campaign Studio
    </LinkButton>
    {canManage && !hasProvider ? (
      <Link
        className="inline-flex min-h-6 items-center text-sm font-medium text-kumo-strong underline underline-offset-3"
        to="/providers"
      >
        Connect provider first
      </Link>
    ) : null}
  </div>
);

const ProviderConnected = ({
  canManage,
  name,
}: {
  canManage: boolean;
  name: string;
}) => (
  <p className="mt-1 text-base text-kumo-default">
    <span className="font-medium text-kumo-strong">{name}</span> is connected.{" "}
    <Link className={INLINE_LINK} to="/providers">
      {canManage ? "Manage it in Providers" : "View in Providers"}
    </Link>
  </p>
);

const DomainReady = ({
  canManage,
  domain,
}: {
  canManage: boolean;
  domain: string;
}) => (
  <p className="mt-1 text-base text-kumo-default">
    <span className="font-medium text-kumo-strong">{domain}</span> is ready to
    send from.{" "}
    <Link className={INLINE_LINK} to="/domains">
      {canManage ? "Manage it in Domains" : "View in Domains"}
    </Link>
  </p>
);

const DomainDone = ({
  canManage,
  readyDomain,
  state,
}: {
  canManage: boolean;
  readyDomain?: string;
  state: StepState;
}) =>
  state === "done" && readyDomain !== undefined ? (
    <DomainReady canManage={canManage} domain={readyDomain} />
  ) : null;

const ExploreStartersLink = ({ track }: { readonly track: SetupTrack }) => (
  <Link
    className="inline-flex min-h-6 items-center text-sm font-medium text-kumo-strong underline underline-offset-3"
    search={{ starters: track === "transactional_api" ? "transactional" : 1 }}
    to="/templates"
  >
    Explore starter templates while you wait
  </Link>
);

const DomainAction = ({
  canManage,
  secondary,
  track,
  unready,
}: {
  canManage: boolean;
  secondary: boolean;
  track: SetupTrack;
  unready?: SendingDomain;
}) => {
  if (unready === undefined) {
    return (
      <div className="mt-3.5 flex flex-col items-start">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 max-sm:w-full max-sm:flex-col max-sm:items-start">
          {canManage ? (
            <LinkButton
              className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
              href="/domains/new"
              icon={PlusIcon}
              variant={secondary ? "secondary" : "primary"}
            >
              Add your domain
            </LinkButton>
          ) : (
            <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
              Ask an organization admin or owner to add a sending domain.
            </p>
          )}
          <ExploreStartersLink track={track} />
        </div>
        <DesktopHandoffLink label="Copy link to finish DNS on desktop" />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start">
      <p className="max-w-[36rem] text-base text-pretty text-kumo-default">
        <span className="font-medium text-kumo-strong">{unready.domain}</span>{" "}
        {canManage
          ? "is added, and needs its DNS records to pass."
          : "is added, and needs an organization admin or owner to verify its DNS records."}
      </p>
      <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2.5 max-sm:w-full max-sm:flex-col max-sm:items-start">
        <LinkButton
          className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
          href={`/domains/${unready.id}`}
          variant={secondary ? "secondary" : "primary"}
        >
          See its DNS records
        </LinkButton>
        <ExploreStartersLink track={track} />
      </div>
      <DesktopHandoffLink label="Copy link to finish DNS on desktop" />
    </div>
  );
};

const Step4Done = ({
  apiKeyCount,
  contactCount,
  contactCountCapped,
  hasSignupForm,
  state,
  track,
}: {
  readonly apiKeyCount?: number;
  readonly contactCount?: number;
  readonly contactCountCapped?: boolean;
  readonly hasSignupForm: boolean;
  readonly state: StepState;
  readonly track: SetupTrack;
}) => {
  if (state !== "done") {
    return null;
  }

  if (track === "transactional_api") {
    return (
      <p className="mt-1 text-base text-kumo-default">
        {apiKeyCount !== undefined && apiKeyCount > 0 ? (
          <>
            <span className="font-medium text-kumo-strong">
              {formatCount(apiKeyCount)}{" "}
              {apiKeyCount === 1 ? "API key" : "API keys"}
            </span>{" "}
            created.{" "}
          </>
        ) : (
          "API key ready. "
        )}
        <Link
          className={INLINE_LINK}
          search={{ tab: "api-keys" }}
          to="/settings"
        >
          Manage API keys
        </Link>
      </p>
    );
  }

  if (contactCount !== undefined && contactCount > 0) {
    return (
      <p className="mt-1 text-base text-kumo-default">
        <span className="font-medium text-kumo-strong">
          {formatCappedCount(contactCount, contactCountCapped)}{" "}
          {contactCount === 1 && !contactCountCapped ? "contact" : "contacts"}
        </span>{" "}
        in your audience.{" "}
        <Link className={INLINE_LINK} to="/contacts">
          View in Contacts
        </Link>
      </p>
    );
  }

  if (hasSignupForm) {
    return (
      <p className="mt-1 text-base text-kumo-default">
        Signup form published.{" "}
        <Link className={INLINE_LINK} to="/lists">
          View in Lists
        </Link>
      </p>
    );
  }

  return null;
};

const Step4Action = ({
  canManage,
  onAddTestContact,
  primary,
  testContactTriggerRef,
  track,
}: {
  readonly canManage: boolean;
  readonly onAddTestContact: () => void;
  readonly primary: boolean;
  readonly testContactTriggerRef: React.RefObject<HTMLButtonElement | null>;
  readonly track: SetupTrack;
}) => {
  if (track === "transactional_api") {
    return canManage ? (
      <LinkButton
        className="mt-3.5 w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/settings?tab=api-keys"
        variant={primary ? "primary" : "secondary"}
      >
        Create API key
      </LinkButton>
    ) : (
      <p className="mt-1.5 max-w-[36rem] text-sm text-pretty text-kumo-subtle">
        Ask an organization admin or owner to create an API key in Settings.
      </p>
    );
  }

  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-2.5 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
      <LinkButton
        className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/contacts/import"
        icon={PlusIcon}
        variant={primary ? "primary" : "secondary"}
      >
        Import CSV
      </LinkButton>
      <Button
        className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        onClick={onAddTestContact}
        ref={testContactTriggerRef}
        variant="secondary"
      >
        Add a test contact
      </Button>
    </div>
  );
};

const Step5Done = ({
  state,
  track,
}: {
  readonly state: StepState;
  readonly track: SetupTrack;
}) => {
  if (state !== "done") {
    return null;
  }

  if (track === "transactional_api") {
    return (
      <p className="mt-1 text-base text-kumo-default">
        Your first transactional email was sent.{" "}
        <Link className={INLINE_LINK} to="/transactional">
          View in Transactional
        </Link>
      </p>
    );
  }

  return (
    <p className="mt-1 text-base text-kumo-default">
      Your first campaign is underway.{" "}
      <Link className={INLINE_LINK} to="/campaigns">
        View in Campaigns
      </Link>
    </p>
  );
};

const Step5Action = ({
  canManage,
  contactCount,
  hasSignupForm,
  missingPostalAddress,
  onAddPostalAddress,
  onAddTestContact,
  postalTriggerRef,
  testContactTriggerRef,
  track,
}: {
  readonly canManage: boolean;
  readonly contactCount?: number;
  readonly hasSignupForm: boolean;
  readonly missingPostalAddress: boolean;
  readonly onAddPostalAddress: () => void;
  readonly onAddTestContact: () => void;
  readonly postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
  readonly testContactTriggerRef: React.RefObject<HTMLButtonElement | null>;
  readonly track: SetupTrack;
}) => {
  if (track === "transactional_api") {
    return (
      <LinkButton
        className="mt-3.5 w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/transactional"
        variant="primary"
      >
        Open Transactional
      </LinkButton>
    );
  }

  const needsAudience =
    (contactCount === undefined || contactCount === 0) && !hasSignupForm;

  return (
    <div className="mt-3.5 flex flex-col items-start gap-3">
      {missingPostalAddress ? (
        <div className="flex max-w-[36rem] items-start gap-2.5 text-sm text-pretty text-kumo-subtle">
          <span className="flex h-lh shrink-0 items-center">
            <DashedPostalMark />
          </span>
          <p className="min-w-0 leading-snug">
            {canManage ? (
              <>
                Required before sending:{" "}
                <button
                  className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong underline underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                  onClick={onAddPostalAddress}
                  ref={postalTriggerRef}
                  type="button"
                >
                  Add postal address
                </button>
              </>
            ) : (
              "Required before sending: ask an organization admin or owner to add a postal address in Settings."
            )}
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
        <LinkButton
          className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
          href="/campaigns/new"
          icon={PlusIcon}
          variant="primary"
        >
          Create a campaign
        </LinkButton>
        {needsAudience ? (
          <>
            <LinkButton
              className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
              href="/contacts/import"
              variant="secondary"
            >
              Import CSV
            </LinkButton>
            <Button
              className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
              onClick={onAddTestContact}
              ref={testContactTriggerRef}
              variant="secondary"
            >
              Add a test contact
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
};

const YoullNeed = ({ children }: { children: string }) => (
  <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
    <span className="font-semibold text-kumo-default">You’ll need</span>{" "}
    {children}
  </p>
);

const STEP_LOOK: Record<
  StepState,
  { row: string; text: string; title: string; titleNote: string }
> = {
  done: {
    row: "pb-5",
    text: "pt-1.5 max-sm:pt-1",
    title: "text-base font-medium text-kumo-subtle",
    titleNote: ", done: ",
  },
  later: {
    row: "pb-5",
    text: "pt-1.5 max-sm:pt-1",
    title: "text-base font-semibold text-kumo-default",
    titleNote: ": ",
  },
  next: {
    row: "pb-7",
    text: "flex flex-col gap-1.5 pt-1 max-sm:pt-0.5",
    title:
      "font-display text-display-sm font-semibold text-kumo-strong max-sm:text-xl",
    titleNote: ", next: ",
  },
  waiting: {
    row: "pb-7",
    text: "flex flex-col gap-1.5 pt-1 max-sm:pt-0.5",
    title:
      "font-display text-display-sm font-semibold text-kumo-strong max-sm:text-xl",
    titleNote: ", next: ",
  },
};

const ProviderAction = ({
  canManage,
  track,
}: {
  canManage: boolean;
  track: SetupTrack;
}) => (
  <div className="mt-3.5 flex flex-col items-start">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 max-sm:w-full max-sm:flex-col max-sm:items-start">
      {canManage ? (
        <LinkButton
          className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
          href="/providers/new"
          icon={PlusIcon}
          variant="primary"
        >
          Connect provider
        </LinkButton>
      ) : (
        <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
          Ask an organization admin or owner to connect a sending provider.
        </p>
      )}
      <ExploreStartersLink track={track} />
    </div>
    <DesktopHandoffLink label="Copy link to finish on desktop" />
  </div>
);

const shouldShowYoullNeed = ({
  canManage,
  hasOrganization,
  state,
  stepId,
  track,
  unreadyDomain,
  unlocked,
  youllNeed,
}: {
  canManage: boolean;
  hasOrganization: boolean;
  state: StepState;
  stepId: SetupStep["id"];
  track: SetupTrack;
  unreadyDomain?: SendingDomain;
  unlocked: boolean;
  youllNeed?: string;
}) => {
  if (youllNeed === undefined || unlocked) {
    return false;
  }

  if (
    hasOrganization &&
    !canManage &&
    (stepId === "provider" ||
      stepId === "domain" ||
      (stepId === "activate" && track === "transactional_api"))
  ) {
    return false;
  }

  return (
    state === "later" ||
    (state === "next" && !(stepId === "domain" && unreadyDomain !== undefined))
  );
};

const StepDoneDetail = ({
  apiKeyCount,
  campaignTotal,
  canManage,
  connectedProvider,
  contactCount,
  contactCountCapped,
  hasSignupForm,
  justCreated,
  onGoalChange,
  onOrganizationCreated,
  readyDomain,
  selectedGoal,
  state,
  stepId,
  track,
}: {
  apiKeyCount?: number;
  campaignTotal?: number;
  canManage: boolean;
  connectedProvider?: string;
  contactCount?: number;
  contactCountCapped?: boolean;
  hasSignupForm: boolean;
  justCreated: boolean;
  onGoalChange: (goal: OnboardingGoal | null) => void;
  onOrganizationCreated: (created: Organization) => void;
  readyDomain?: string;
  selectedGoal: OnboardingGoal | null;
  state: StepState;
  stepId: SetupStep["id"];
  track: SetupTrack;
}) => {
  if (stepId === "organization") {
    return (
      <NameOrganization
        justCreated={justCreated}
        onGoalChange={onGoalChange}
        onOrganizationCreated={onOrganizationCreated}
        selectedGoal={selectedGoal}
      />
    );
  }

  if (state !== "done") {
    return null;
  }

  if (stepId === "first-email") {
    return <FirstEmailDone campaignTotal={campaignTotal} />;
  }

  if (stepId === "provider" && connectedProvider !== undefined) {
    return <ProviderConnected canManage={canManage} name={connectedProvider} />;
  }

  if (stepId === "domain") {
    return (
      <DomainDone
        canManage={canManage}
        readyDomain={readyDomain}
        state={state}
      />
    );
  }

  if (stepId === "activate") {
    return (
      <Step4Done
        apiKeyCount={apiKeyCount}
        contactCount={contactCount}
        contactCountCapped={contactCountCapped}
        hasSignupForm={hasSignupForm}
        state={state}
        track={track}
      />
    );
  }

  if (stepId === "first-send") {
    return <Step5Done state={state} track={track} />;
  }

  return null;
};

const StepNextAction = ({
  canManage,
  contactCount,
  domainSecondary,
  hasProvider,
  hasSignupForm,
  missingPostalAddress,
  onAddPostalAddress,
  onAddTestContact,
  postalTriggerRef,
  state,
  step4Primary,
  stepId,
  testContactTriggerRef,
  track,
  unlocked,
  unreadyDomain,
}: {
  canManage: boolean;
  contactCount?: number;
  domainSecondary: boolean;
  hasProvider: boolean;
  hasSignupForm: boolean;
  missingPostalAddress: boolean;
  onAddPostalAddress: () => void;
  onAddTestContact: () => void;
  postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
  state: StepState;
  step4Primary: boolean;
  stepId: SetupStep["id"];
  testContactTriggerRef: React.RefObject<HTMLButtonElement | null>;
  track: SetupTrack;
  unlocked: boolean;
  unreadyDomain?: SendingDomain;
}) => {
  if (stepId === "activate" && (state === "next" || unlocked)) {
    return (
      <Step4Action
        canManage={canManage}
        onAddTestContact={onAddTestContact}
        primary={step4Primary}
        testContactTriggerRef={testContactTriggerRef}
        track={track}
      />
    );
  }

  if (stepId === "first-send" && (state === "next" || unlocked)) {
    return (
      <Step5Action
        canManage={canManage}
        contactCount={contactCount}
        hasSignupForm={hasSignupForm}
        missingPostalAddress={missingPostalAddress}
        onAddPostalAddress={onAddPostalAddress}
        onAddTestContact={onAddTestContact}
        postalTriggerRef={postalTriggerRef}
        testContactTriggerRef={testContactTriggerRef}
        track={track}
      />
    );
  }

  if (state !== "next") {
    return null;
  }

  if (stepId === "first-email") {
    return <FirstEmailAction canManage={canManage} hasProvider={hasProvider} />;
  }

  if (stepId === "provider") {
    return <ProviderAction canManage={canManage} track={track} />;
  }

  if (stepId === "domain") {
    return (
      <DomainAction
        canManage={canManage}
        secondary={domainSecondary}
        track={track}
        unready={unreadyDomain}
      />
    );
  }

  return null;
};

const StepDescription = ({
  organizationName,
  step,
  track,
}: {
  readonly organizationName?: string;
  readonly step: SetupStep;
  readonly track: SetupTrack;
}) => {
  if (step.id === "first-email" && organizationName !== undefined) {
    return (
      <p className="max-w-[36rem] text-base text-pretty text-(--mq-body)">
        Open a starter draft already styled with {organizationName}’s brand kit.
        Preview desktop, mobile, and dark mode right in Campaign Studio. No
        list, provider, or DNS needed yet.
      </p>
    );
  }

  if (step.id === "activate" && track === "campaigns") {
    return (
      <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
        {step.about} Migrating from another tool?{" "}
        <Link className={INLINE_LINK} to="/suppressions">
          Import suppressions
        </Link>{" "}
        first.
      </p>
    );
  }

  if (step.id === "activate" && track === "transactional_api") {
    return (
      <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
        Generate a key with{" "}
        <code className="mq-inline-mono">transactional:send</code> scope while
        DNS finishes propagating.
      </p>
    );
  }

  return (
    <p className="max-w-[36rem] text-base text-pretty text-(--mq-body)">
      {step.about}
    </p>
  );
};

const StepRow = ({
  apiKeyCount,
  campaignTotal,
  canManage,
  connectedProvider,
  contactCount,
  contactCountCapped,
  domainSecondary,
  hasOrganization,
  hasSignupForm,
  index,
  justCreated,
  last,
  missingPostalAddress,
  onAddPostalAddress,
  onAddTestContact,
  onGoalChange,
  onOrganizationCreated,
  organizationName,
  postalTriggerRef,
  readyDomain,
  selectedGoal,
  state,
  step,
  step4Primary,
  testContactTriggerRef,
  track,
  unlocked,
  unreadyDomain,
}: {
  apiKeyCount?: number;
  campaignTotal?: number;
  canManage: boolean;
  connectedProvider?: string;
  contactCount?: number;
  contactCountCapped?: boolean;
  domainSecondary: boolean;
  hasOrganization: boolean;
  hasSignupForm: boolean;
  justCreated: boolean;
  missingPostalAddress: boolean;
  onAddPostalAddress: () => void;
  onAddTestContact: () => void;
  onGoalChange: (goal: OnboardingGoal | null) => void;
  onOrganizationCreated: (created: Organization) => void;
  organizationName?: string;
  postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
  readyDomain?: string;
  selectedGoal: OnboardingGoal | null;
  step4Primary: boolean;
  testContactTriggerRef: React.RefObject<HTMLButtonElement | null>;
  track: SetupTrack;
  unlocked: boolean;
  unreadyDomain?: SendingDomain;
  index: number;
  last: boolean;
  state: StepState;
  step: SetupStep;
}) => {
  const number = index + 1;
  const look = STEP_LOOK[state];
  const isNext = state === "next" || state === "waiting";
  const showDescription = isNext || unlocked;

  const titleClass = unlocked
    ? "font-display text-display-sm font-semibold text-kumo-strong max-sm:text-xl"
    : look.title;

  const showYoullNeed = shouldShowYoullNeed({
    canManage,
    hasOrganization,
    state,
    stepId: step.id,
    track,
    unreadyDomain,
    unlocked,
    youllNeed: step.youllNeed,
  });

  // WARNING: one tree for every state, so NameOrganization isn't remounted here as its step turns done; its `justCreated` focus move needs it to stay mounted.

  return (
    <li
      aria-current={isNext ? "step" : undefined}
      className={`relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-5 max-sm:grid-cols-[2rem_minmax(0,1fr)] max-sm:gap-x-4 ${look.row}`}
    >
      {last ? null : <StepSeam done={state === "done"} />}
      <StepBlock number={number} state={state} unlocked={unlocked} />
      <div
        className={
          unlocked ? "flex flex-col gap-1.5 pt-1 max-sm:pt-0.5" : look.text
        }
      >
        <h2 className={titleClass}>
          <span className="sr-only">
            Step {number}
            {look.titleNote}
          </span>
          {step.title}
        </h2>
        {showDescription ? (
          <StepDescription
            organizationName={organizationName}
            step={step}
            track={track}
          />
        ) : null}
        <StepDoneDetail
          apiKeyCount={apiKeyCount}
          campaignTotal={campaignTotal}
          canManage={canManage}
          connectedProvider={connectedProvider}
          contactCount={contactCount}
          contactCountCapped={contactCountCapped}
          hasSignupForm={hasSignupForm}
          justCreated={justCreated}
          onGoalChange={onGoalChange}
          onOrganizationCreated={onOrganizationCreated}
          readyDomain={readyDomain}
          selectedGoal={selectedGoal}
          state={state}
          stepId={step.id}
          track={track}
        />
        {showYoullNeed && step.youllNeed ? (
          <div className={state === "later" ? "mt-1" : undefined}>
            <YoullNeed>{step.youllNeed}</YoullNeed>
          </div>
        ) : null}
        {state === "later" && step.laterNote !== undefined ? (
          <p className="mt-1 max-w-[36rem] text-sm text-pretty text-kumo-subtle">
            {step.laterNote}
          </p>
        ) : null}
        <StepNextAction
          canManage={canManage}
          contactCount={contactCount}
          domainSecondary={domainSecondary}
          hasProvider={connectedProvider !== undefined}
          hasSignupForm={hasSignupForm}
          missingPostalAddress={missingPostalAddress}
          onAddPostalAddress={onAddPostalAddress}
          onAddTestContact={onAddTestContact}
          postalTriggerRef={postalTriggerRef}
          state={state}
          step4Primary={step4Primary}
          stepId={step.id}
          testContactTriggerRef={testContactTriggerRef}
          track={track}
          unlocked={unlocked}
          unreadyDomain={unreadyDomain}
        />
      </div>
    </li>
  );
};

const NO_ORGANIZATION = OrganizationIdSchema.make(
  "org_00000000000000000000000000"
);

const EMPTY_CONTACT_SEARCH: ContactSearch = {};
const EMPTY_TRANSACTIONAL_SEARCH = {};

const retryFailedQueries = (
  queries: readonly {
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly refetch: () => Promise<object>;
  }[]
) => ({
  retry: () => {
    for (const query of queries) {
      if (query.isError) {
        query.refetch();
      }
    }
  },
  retrying: queries.some((query) => query.isFetching),
});

const findReadyDomain = (domains: readonly SendingDomain[] | undefined) =>
  domains?.find((domain) => {
    const status = domain.check?.status;

    return status === "ready" || status === "warning";
  });

const waitingForData = (query: {
  readonly errorUpdatedAt: number;
  readonly isPending: boolean;
  readonly isPlaceholderData: boolean;
}) =>
  loadingFirstTime(query) ||
  (query.isPlaceholderData && query.errorUpdatedAt === 0);

interface SetupProgress {
  readonly apiKeyCount?: number;
  readonly campaignTotal?: number;
  readonly connectedProvider?: string;
  readonly contactCount?: number;
  readonly contactCountCapped?: boolean;
  readonly doneCount: number;
  readonly failed?: {
    readonly retry: () => void;
    readonly retrying: boolean;
  };
  readonly hasFirstEmail?: boolean;
  readonly hasSignupForm?: boolean;
  readonly isMature: boolean;
  readonly readyDomain?: string;
  readonly step4Done?: boolean;
  readonly unreadyDomain?: SendingDomain;
}

const audienceStatusOf = (
  contacts: {
    readonly data:
      | { readonly total: number; readonly totalCapped?: boolean | undefined }
      | null
      | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
  },
  campaignOverview: {
    readonly data:
      | { readonly hasActiveCampaign: boolean; readonly total: number }
      | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
  }
) => {
  const campaignOverviewReady =
    !waitingForData(campaignOverview) &&
    !failedWithoutRealData(campaignOverview) &&
    campaignOverview.data !== undefined;

  const contactsReady =
    !waitingForData(contacts) &&
    !failedWithoutRealData(contacts) &&
    contacts.data !== undefined &&
    contacts.data !== null;

  const hasActiveCampaign =
    campaignOverviewReady && campaignOverview.data.hasActiveCampaign;

  const campaignTotal = campaignOverviewReady ? campaignOverview.data.total : 0;

  if (!(contactsReady && campaignOverviewReady)) {
    return {
      campaignTotal,
      contactsTotal: 0,
      contactsTotalCapped: false,
      hasActiveCampaign,
      hasAudienceData: false,
      isMature: hasActiveCampaign,
    };
  }

  return {
    campaignTotal,
    contactsTotal: contacts.data.total,
    contactsTotalCapped: contacts.data.totalCapped === true,
    hasActiveCampaign,
    hasAudienceData: true,
    isMature: hasActiveCampaign,
  };
};

const activeApiKeyCountOf = (
  canManage: boolean,
  apiKeys: {
    readonly data: readonly { readonly revokedAt: unknown }[] | undefined;
  }
) => {
  if (!canManage || apiKeys.data === undefined) {
    return;
  }

  return apiKeys.data.filter((key) => key.revokedAt === null).length;
};

const resolveTransactionalProgress = ({
  apiKeys,
  campaignOverview,
  canManage,
  connectedProvider,
  readyDomain,
  transactional,
}: {
  readonly apiKeys: {
    readonly data: readonly { readonly revokedAt: unknown }[] | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly campaignOverview?: {
    readonly data:
      | { readonly hasActiveCampaign: boolean; readonly total: number }
      | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly canManage: boolean;
  readonly connectedProvider: string;
  readonly readyDomain: string;
  readonly transactional: {
    readonly data: { readonly total: number } | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
}) => {
  const transactionalReady =
    !waitingForData(transactional) &&
    !failedWithoutRealData(transactional) &&
    transactional.data !== undefined;

  const campaignOverviewFailed =
    campaignOverview !== undefined && failedWithoutRealData(campaignOverview);

  const activeKeyCount = activeApiKeyCountOf(canManage, apiKeys);

  const apiKeysReady =
    !canManage ||
    (!waitingForData(apiKeys) &&
      !failedWithoutRealData(apiKeys) &&
      apiKeys.data !== undefined);

  const transactionalTotal = transactionalReady ? transactional.data.total : 0;

  if (transactionalTotal > 0) {
    return {
      apiKeyCount: activeKeyCount,
      connectedProvider,
      doneCount: 5,
      isMature: true,
      readyDomain,
      step4Done: activeKeyCount !== undefined && activeKeyCount > 0,
    } satisfies SetupProgress;
  }

  if (!transactionalReady || !apiKeysReady || campaignOverviewFailed) {
    const failedQueries = [
      ...(canManage ? [apiKeys] : []),
      transactional,
      ...(campaignOverviewFailed ? [campaignOverview] : []),
    ];

    return {
      connectedProvider,
      doneCount: 3,
      failed: retryFailedQueries(failedQueries),
      isMature: false,
      readyDomain,
    } satisfies SetupProgress;
  }

  const keyCount = activeKeyCount ?? 0;

  return {
    apiKeyCount: activeKeyCount,
    connectedProvider,
    doneCount: keyCount > 0 ? 4 : 3,
    isMature: false,
    readyDomain,
    step4Done: keyCount > 0,
  } satisfies SetupProgress;
};

const collectEarlyTxFailures = ({
  apiKeys,
  campaignOverview,
  canManage,
  isMature,
  transactional,
  transactionalReady,
}: {
  readonly apiKeys: Parameters<typeof failedWithoutRealData>[0] & {
    readonly refetch: () => Promise<object>;
    readonly isFetching: boolean;
  };
  readonly campaignOverview:
    | (Parameters<typeof failedWithoutRealData>[0] & {
        readonly refetch: () => Promise<object>;
        readonly isFetching: boolean;
      })
    | undefined;
  readonly canManage: boolean;
  readonly isMature: boolean;
  readonly transactional: Parameters<typeof failedWithoutRealData>[0] & {
    readonly refetch: () => Promise<object>;
    readonly isFetching: boolean;
  };
  readonly transactionalReady: boolean;
}) => {
  if (isMature) {
    return [];
  }

  const failed: {
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly refetch: () => Promise<object>;
  }[] = [];

  if (!transactionalReady) {
    failed.push(transactional);
  }

  if (canManage && failedWithoutRealData(apiKeys)) {
    failed.push(apiKeys);
  }

  if (
    campaignOverview !== undefined &&
    failedWithoutRealData(campaignOverview)
  ) {
    failed.push(campaignOverview);
  }

  return failed;
};

const isTransactionalQueryMature = (
  transactional:
    | {
        readonly data: { readonly total: number } | undefined;
        readonly errorUpdatedAt: number;
        readonly isError: boolean;
        readonly isFetching: boolean;
        readonly isPending: boolean;
        readonly isPlaceholderData: boolean;
      }
    | undefined
) =>
  transactional !== undefined &&
  !failedWithoutRealData(transactional) &&
  transactional.data !== undefined &&
  transactional.data.total > 0;

const earlyTransactionalStep4 = (
  canManage: boolean,
  apiKeysData: readonly { readonly revokedAt: unknown }[] | undefined
) => {
  const activeKeyCount =
    canManage && apiKeysData !== undefined
      ? apiKeysData.filter((key) => key.revokedAt === null).length
      : undefined;

  return activeKeyCount === undefined
    ? { step4Done: false }
    : { apiKeyCount: activeKeyCount, step4Done: activeKeyCount > 0 };
};

const transactionalCampaignStatusOf = (
  campaignOverview:
    | {
        readonly data:
          | { readonly hasActiveCampaign: boolean; readonly total: number }
          | undefined;
        readonly errorUpdatedAt: number;
        readonly isError: boolean;
        readonly isPending: boolean;
        readonly isPlaceholderData: boolean;
      }
    | undefined
) => {
  if (campaignOverview === undefined) {
    return { failed: false, hasActiveCampaign: false };
  }

  const failed = failedWithoutRealData(campaignOverview);

  const ready =
    !waitingForData(campaignOverview) &&
    !failed &&
    campaignOverview.data !== undefined;

  return {
    failed,
    hasActiveCampaign: ready && campaignOverview.data.hasActiveCampaign,
  };
};

const resolveTransactionalSetupState = ({
  apiKeys,
  campaignOverview,
  canManage,
  connections,
  domains,
  transactional,
}: {
  readonly apiKeys: {
    readonly data: readonly { readonly revokedAt: unknown }[] | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly campaignOverview?: {
    readonly data:
      | { readonly hasActiveCampaign: boolean; readonly total: number }
      | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly canManage: boolean;
  readonly connections: {
    readonly data: readonly { readonly name: string }[] | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly domains: {
    readonly data: readonly SendingDomain[] | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly transactional: {
    readonly data: { readonly total: number } | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
}) => {
  const transactionalReady =
    !waitingForData(transactional) &&
    !failedWithoutRealData(transactional) &&
    transactional.data !== undefined;

  const { failed: campaignOverviewFailed, hasActiveCampaign } =
    transactionalCampaignStatusOf(campaignOverview);

  const isMature =
    (transactionalReady && transactional.data.total > 0) || hasActiveCampaign;

  const waitingQueries = [
    connections,
    domains,
    ...(canManage ? [apiKeys] : []),
    transactional,
    ...(campaignOverview === undefined ? [] : [campaignOverview]),
  ];

  if (waitingQueries.some(waitingForData)) {
    return;
  }

  if (hasActiveCampaign) {
    return {
      doneCount: 5,
      isMature: true,
    } satisfies SetupProgress;
  }

  const setupQueries = [connections, domains] as const;

  if (
    setupQueries.some(failedWithoutRealData) ||
    connections.data === undefined ||
    domains.data === undefined
  ) {
    if (isMature) {
      return { doneCount: 1, isMature: true } satisfies SetupProgress;
    }

    const failedQueries = [
      ...setupQueries,
      transactional,
      ...(canManage ? [apiKeys] : []),
      ...(campaignOverviewFailed && campaignOverview !== undefined
        ? [campaignOverview]
        : []),
    ];

    return {
      doneCount: 1,
      failed: retryFailedQueries(failedQueries),
      isMature: false,
    } satisfies SetupProgress;
  }

  const [first] = connections.data;

  const earlyFailedQueries = collectEarlyTxFailures({
    apiKeys,
    campaignOverview,
    canManage,
    isMature,
    transactional,
    transactionalReady,
  });

  const earlyStep4 = earlyTransactionalStep4(canManage, apiKeys.data);

  if (first === undefined) {
    if (earlyFailedQueries.length > 0) {
      return {
        ...earlyStep4,
        doneCount: 1,
        failed: retryFailedQueries(earlyFailedQueries),
        isMature: false,
      } satisfies SetupProgress;
    }

    return { ...earlyStep4, doneCount: 1, isMature } satisfies SetupProgress;
  }

  const ready = findReadyDomain(domains.data);

  if (ready === undefined) {
    if (earlyFailedQueries.length > 0) {
      return {
        ...earlyStep4,
        connectedProvider: first.name,
        doneCount: 2,
        failed: retryFailedQueries(earlyFailedQueries),
        isMature: false,
        unreadyDomain: domains.data.at(0),
      } satisfies SetupProgress;
    }

    return {
      ...earlyStep4,
      connectedProvider: first.name,
      doneCount: 2,
      isMature,
      unreadyDomain: domains.data.at(0),
    } satisfies SetupProgress;
  }

  return resolveTransactionalProgress({
    apiKeys,
    campaignOverview,
    canManage,
    connectedProvider: first.name,
    readyDomain: ready.domain,
    transactional,
  });
};

const listsHaveSignupForm = (
  data: readonly { readonly signupFormUrl: string | null }[] | undefined
) => data?.some((list) => list.signupFormUrl !== null) ?? false;

const isCampaignSetupWaiting = ({
  audienceQueries,
  lists,
  setupQueries,
  skipEmptyChildWait = false,
  transactional,
}: {
  readonly audienceQueries: readonly Parameters<typeof waitingForData>[0][];
  readonly lists: Parameters<typeof waitingForData>[0];
  readonly setupQueries: readonly Parameters<typeof loadingFirstTime>[0][];
  readonly skipEmptyChildWait?: boolean;
  readonly transactional: Parameters<typeof waitingForData>[0] | undefined;
}) =>
  setupQueries.some(loadingFirstTime) ||
  audienceQueries.some(waitingForData) ||
  (!skipEmptyChildWait &&
    (waitingForData(lists) ||
      (transactional !== undefined && waitingForData(transactional))));

const failedTransactionalForCampaignSetup = (
  isMature: boolean,
  transactional:
    | {
        readonly data: { readonly total: number } | undefined;
        readonly errorUpdatedAt: number;
        readonly isError: boolean;
        readonly isFetching: boolean;
        readonly isPending: boolean;
        readonly isPlaceholderData: boolean;
        readonly refetch: () => Promise<object>;
      }
    | undefined
) =>
  transactional !== undefined &&
  !isMature &&
  failedWithoutRealData(transactional);

const setupFailureProgress = ({
  audienceQueries,
  hasSetupData,
  isMature,
  lists,
  setupQueries,
  skipEmptyChildWait,
  transactional,
}: {
  readonly audienceQueries: readonly {
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly refetch: () => Promise<object>;
  }[];
  readonly hasSetupData: boolean;
  readonly isMature: boolean;
  readonly lists: Parameters<typeof failedWithoutRealData>[0] & {
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly setupQueries: readonly (Parameters<
    typeof failedWithoutRealData
  >[0] & {
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly refetch: () => Promise<object>;
  })[];
  readonly skipEmptyChildWait: boolean;
  readonly transactional:
    | {
        readonly data: { readonly total: number } | undefined;
        readonly errorUpdatedAt: number;
        readonly isError: boolean;
        readonly isFetching: boolean;
        readonly isPending: boolean;
        readonly isPlaceholderData: boolean;
        readonly refetch: () => Promise<object>;
      }
    | undefined;
}) => {
  const transactionalFailed = failedTransactionalForCampaignSetup(
    isMature,
    transactional
  );

  const listsFailed =
    !skipEmptyChildWait && !isMature && failedWithoutRealData(lists);

  if (setupQueries.some(failedWithoutRealData) || !hasSetupData) {
    if (isMature) {
      return { doneCount: 1, isMature: true } satisfies SetupProgress;
    }

    const failedQueries = [
      ...setupQueries,
      ...audienceQueries,
      ...(listsFailed ? [lists] : []),
      ...(transactionalFailed && transactional !== undefined
        ? [transactional]
        : []),
    ];

    return {
      doneCount: 1,
      failed: retryFailedQueries(failedQueries),
      isMature: false,
    } satisfies SetupProgress;
  }

  if (transactionalFailed && transactional !== undefined) {
    const failedQueries = [
      ...audienceQueries,
      ...(listsFailed ? [lists] : []),
      transactional,
    ];

    return {
      doneCount: 1,
      failed: retryFailedQueries(failedQueries),
      isMature: false,
    } satisfies SetupProgress;
  }

  if (listsFailed) {
    return {
      doneCount: 1,
      failed: retryFailedQueries([...audienceQueries, lists]),
      isMature: false,
    } satisfies SetupProgress;
  }
};

const buildCampaignInProgressState = ({
  campaignTotal,
  connections,
  contactsTotal,
  contactsTotalCapped,
  domains,
  lists,
  sidebarCounts,
}: {
  readonly campaignTotal: number;
  readonly connections: readonly { readonly name: string }[];
  readonly contactsTotal: number;
  readonly contactsTotalCapped: boolean;
  readonly domains: readonly SendingDomain[];
  readonly lists: readonly { readonly signupFormUrl: string | null }[];
  readonly sidebarCounts: { readonly templates: number } | undefined;
}) => {
  const hasSignupForm = listsHaveSignupForm(lists);

  const hasFirstEmail =
    campaignTotal > 0 || (sidebarCounts?.templates ?? 0) > 0;

  const [first] = connections;
  const ready = findReadyDomain(domains);

  const doneCount =
    1 +
    Number(hasFirstEmail) +
    Number(first !== undefined) +
    Number(ready !== undefined);

  return {
    campaignTotal,
    connectedProvider: first?.name,
    contactCount: contactsTotal,
    contactCountCapped: contactsTotalCapped,
    doneCount,
    hasFirstEmail,
    hasSignupForm,
    isMature: false,
    readyDomain: ready?.domain,
    unreadyDomain: ready === undefined ? domains.at(0) : undefined,
  } satisfies SetupProgress;
};

const resolveCampaignSetupState = ({
  campaignOverview,
  connections,
  contacts,
  domains,
  lists,
  sidebarCounts,
  skipEmptyChildWait = false,
  transactional,
}: {
  readonly campaignOverview: {
    readonly data:
      | { readonly hasActiveCampaign: boolean; readonly total: number }
      | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly connections: {
    readonly data: readonly { readonly name: string }[] | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly contacts: {
    readonly data:
      | {
          readonly total: number;
          readonly totalCapped?: boolean | undefined;
        }
      | null
      | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly domains: {
    readonly data: readonly SendingDomain[] | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly lists: {
    readonly data:
      | readonly { readonly signupFormUrl: string | null }[]
      | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
  readonly sidebarCounts: {
    readonly data: { readonly templates: number } | undefined;
    readonly errorUpdatedAt: number;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
  };
  readonly skipEmptyChildWait?: boolean;
  readonly transactional?: {
    readonly data: { readonly total: number } | undefined;
    readonly errorUpdatedAt: number;
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly isPending: boolean;
    readonly isPlaceholderData: boolean;
    readonly refetch: () => Promise<object>;
  };
}) => {
  const setupQueries = [connections, domains] as const;
  const audienceQueries = [contacts, campaignOverview] as const;

  const {
    campaignTotal,
    contactsTotal,
    contactsTotalCapped,
    hasActiveCampaign,
    hasAudienceData,
    isMature,
  } = audienceStatusOf(contacts, campaignOverview);

  const waitingForTemplatesCount =
    !skipEmptyChildWait &&
    campaignTotal === 0 &&
    loadingFirstTime(sidebarCounts);

  if (
    isCampaignSetupWaiting({
      audienceQueries,
      lists,
      setupQueries,
      skipEmptyChildWait,
      transactional,
    }) ||
    waitingForTemplatesCount
  ) {
    return;
  }

  if (isTransactionalQueryMature(transactional) || hasActiveCampaign) {
    const [firstConnection] = connections.data ?? [];
    const readyDomainMatch = findReadyDomain(domains.data ?? []);

    return {
      campaignTotal,
      connectedProvider: firstConnection?.name,
      doneCount: 5,
      hasFirstEmail: true,
      isMature: true,
      readyDomain: readyDomainMatch?.domain,
    } satisfies SetupProgress;
  }

  const failure = setupFailureProgress({
    audienceQueries,
    hasSetupData: connections.data !== undefined && domains.data !== undefined,
    isMature,
    lists,
    setupQueries,
    skipEmptyChildWait,
    transactional,
  });

  if (failure !== undefined) {
    return failure;
  }

  if (!hasAudienceData) {
    return {
      doneCount: 1,
      failed: retryFailedQueries(audienceQueries),
      isMature: false,
    } satisfies SetupProgress;
  }

  return buildCampaignInProgressState({
    campaignTotal,
    connections: connections.data ?? [],
    contactsTotal,
    contactsTotalCapped,
    domains: domains.data ?? [],
    lists: lists.data ?? [],
    sidebarCounts: sidebarCounts.data,
  });
};

const isEmptyRealPage = (query: {
  readonly data: { readonly total: number } | undefined;
  readonly isPlaceholderData: boolean;
}) => !query.isPlaceholderData && query.data?.total === 0;

const setupFlagsFor = (active: Organization | null) => {
  const hasActive = active !== null;
  const isTransactionalGoal = active?.onboardingGoal === "transactional_api";

  return {
    canManage: hasActive && hasRole(active.role, "admin"),
    hasActive,
    isCampaignGoal: hasActive && !isTransactionalGoal,
    isTransactionalGoal: hasActive && isTransactionalGoal,
    organizationId: active?.id ?? NO_ORGANIZATION,
  };
};

/**
 * How many setup steps are done, the first connected provider's name, and
 * the first Sending Domain that can send (or, while none can, the first
 * added), or `undefined` while that isn't known yet, so Home can wait
 * instead of drawing a step as next and then as done. If the setup queries
 * can't be loaded, Home says its setup didn't load.
 */
export const useSetupProgress = (options?: {
  readonly justCreated?: boolean;
}) => {
  const skipEmptyChildWait = options?.justCreated === true;
  const { active } = useOrganizations();

  const {
    canManage,
    hasActive,
    isCampaignGoal,
    isTransactionalGoal,
    organizationId,
  } = setupFlagsFor(active);

  const connections = useProviderConnections(organizationId, {
    enabled: hasActive,
    retryWhenFailed: false,
  });

  const domains = useSendingDomains(organizationId, {
    enabled: hasActive,
    retryWhenFailed: false,
  });

  const contacts = useContactPage(
    organizationId,
    EMPTY_CONTACT_SEARCH,
    isCampaignGoal
  );

  const lists = useLists(organizationId, {
    enabled: isCampaignGoal,
    retryWhenFailed: false,
  });

  const sidebarCounts = useSidebarCounts(organizationId, {
    enabled: isCampaignGoal,
  });

  const apiKeys = useApiKeys(organizationId, isTransactionalGoal && canManage, {
    retryWhenFailed: false,
  });

  const transactionalGoalPage = useTransactionalPage(
    organizationId,
    EMPTY_TRANSACTIONAL_SEARCH,
    { enabled: isTransactionalGoal, retryWhenFailed: false }
  );

  const checkTransactionalGoalCampaigns =
    isTransactionalGoal && isEmptyRealPage(transactionalGoalPage);

  const campaignOverview = useCampaignOverview(
    organizationId,
    isCampaignGoal || checkTransactionalGoalCampaigns
  );

  const checkDefaultGoalTransactional =
    isCampaignGoal &&
    campaignOverview.data !== undefined &&
    !campaignOverview.data.hasActiveCampaign;

  const defaultGoalTransactional = useTransactionalPage(
    organizationId,
    EMPTY_TRANSACTIONAL_SEARCH,
    { enabled: checkDefaultGoalTransactional, retryWhenFailed: false }
  );

  if (!hasActive) {
    return { doneCount: 0, isMature: false } satisfies SetupProgress;
  }

  if (isTransactionalGoal) {
    return resolveTransactionalSetupState({
      apiKeys,
      campaignOverview: checkTransactionalGoalCampaigns
        ? campaignOverview
        : undefined,
      canManage,
      connections,
      domains,
      transactional: transactionalGoalPage,
    });
  }

  return resolveCampaignSetupState({
    campaignOverview,
    connections,
    contacts,
    domains,
    lists,
    sidebarCounts,
    skipEmptyChildWait,
    transactional: checkDefaultGoalTransactional
      ? defaultGoalTransactional
      : undefined,
  });
};

const SetupPostalDialogHost = ({
  onExited,
  onOpenChange,
  open,
  organization,
  triggerRef,
}: {
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization | null;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  if (organization === null) {
    return null;
  }

  return (
    <PostalAddressDialog
      finalFocus={triggerRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      organization={organization}
    />
  );
};

const SetupTestContactDialogHost = ({
  onExited,
  onOpenChange,
  open,
  organization,
  triggerRef,
}: {
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization | null;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  if (organization === null) {
    return null;
  }

  return (
    <TestContactDialog
      finalFocus={triggerRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      organization={organization}
    />
  );
};

const TrackSwitchFooter = ({
  organization,
  track,
}: {
  readonly organization: Organization;
  readonly track: SetupTrack;
}) => {
  const updateGoal = useUpdateOnboardingGoal(organization.id);
  const toasts = useConfirmationToast();

  const nextGoal: OnboardingGoal | null =
    track === "transactional_api" ? null : "transactional_api";

  const handleSwitch = () => {
    if (updateGoal.isPending) {
      return;
    }

    updateGoal.mutate(nextGoal, {
      onSuccess: () => {
        toasts.add({
          title:
            nextGoal === "transactional_api"
              ? "Switched to API setup"
              : "Switched to campaign setup",
        });
      },
    });
  };

  return (
    <div className="mt-6 border-t border-kumo-hairline pt-4 text-sm text-kumo-subtle">
      <p>
        {track === "transactional_api"
          ? "Sending campaigns instead? "
          : "Sending API emails instead? "}
        <button
          className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong underline underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus disabled:cursor-default disabled:opacity-60"
          disabled={updateGoal.isPending}
          onClick={handleSwitch}
          type="button"
        >
          {track === "transactional_api"
            ? "Switch to campaign setup"
            : "Switch to API setup"}
        </button>
      </p>
      {updateGoal.isError ? (
        <p className="mt-2 text-sm text-kumo-danger" role="alert">
          Mailquilt couldn’t switch your setup track. Try again.
        </p>
      ) : null}
    </div>
  );
};

const useSetupStepState = (options: {
  readonly activeOrganizationId: string | null;
  readonly justCreated?: boolean;
  readonly onOrganizationCreated?: (created: Organization) => void;
  readonly onSelectedGoalChange?: (goal: OnboardingGoal | null) => void;
  readonly selectedGoal?: OnboardingGoal | null;
}) => {
  const [internalSelectedGoal, setInternalSelectedGoal] =
    useState<OnboardingGoal | null>(null);

  const [internalJustCreatedOrgId, setInternalJustCreatedOrgId] = useState<
    string | null
  >(null);

  return {
    justCreated:
      options.justCreated ??
      (options.activeOrganizationId !== null &&
        internalJustCreatedOrgId === options.activeOrganizationId),
    onOrganizationCreated:
      options.onOrganizationCreated ??
      ((created: Organization) => setInternalJustCreatedOrgId(created.id)),
    selectedGoal: options.selectedGoal ?? internalSelectedGoal,
    setSelectedGoal: options.onSelectedGoalChange ?? setInternalSelectedGoal,
  };
};

const computeStepRowFlags = ({
  campaignNextIndex,
  campaignStepCompleted,
  canManage,
  doneCount,
  hasOrganization,
  hasRawProgress,
  index,
  step,
  step4Done,
  step4TakesPrimary,
  track,
}: {
  readonly campaignNextIndex: number;
  readonly campaignStepCompleted: readonly boolean[];
  readonly canManage: boolean;
  readonly doneCount: number;
  readonly hasOrganization: boolean;
  readonly hasRawProgress: boolean;
  readonly index: number;
  readonly step: SetupStep;
  readonly step4Done: boolean;
  readonly step4TakesPrimary: boolean;
  readonly track: SetupTrack;
}) => {
  if (track === "campaigns") {
    let stepState: StepState;

    if (campaignStepCompleted[index]) {
      stepState = "done";
    } else if (index === campaignNextIndex) {
      stepState = step.built ? "next" : "waiting";
    } else {
      stepState = "later";
    }

    return {
      domainSecondary: false,
      step4Primary: false,
      stepState,
      unlocked: false,
    };
  }

  const baseState = stateOf(step, index, doneCount);
  const stepState: StepState = index === 3 && step4Done ? "done" : baseState;

  const unlockedStep4 =
    index === 3 &&
    hasRawProgress &&
    hasOrganization &&
    !step4Done &&
    doneCount < 3;

  const unlockedMemberTxStep5 =
    index === 4 &&
    hasRawProgress &&
    !canManage &&
    doneCount >= 3 &&
    stepState === "later";

  return {
    domainSecondary: index === 2 && step4TakesPrimary,
    step4Primary: index === 3 && (stepState === "next" || step4TakesPrimary),
    stepState,
    unlocked: unlockedStep4 || unlockedMemberTxStep5,
  };
};

const computeCompletedCount = ({
  campaignStepCompleted,
  doneCount,
  step4Done,
  track,
}: {
  readonly campaignStepCompleted: readonly boolean[];
  readonly doneCount: number;
  readonly step4Done: boolean;
  readonly track: SetupTrack;
}) => {
  if (track === "campaigns") {
    return campaignStepCompleted.filter(Boolean).length;
  }

  return doneCount < 3 && step4Done ? doneCount + 1 : doneCount;
};

const buildSetupListSummary = ({
  canManage,
  connectedProvider,
  doneCount,
  hasFirstEmail,
  hasOrganization,
  readyDomain,
  step4Done,
  stepCount,
  track,
  unreadyDomain,
}: {
  readonly canManage: boolean;
  readonly connectedProvider: string | undefined;
  readonly doneCount: number;
  readonly hasFirstEmail: boolean;
  readonly hasOrganization: boolean;
  readonly readyDomain: string | undefined;
  readonly step4Done: boolean;
  readonly stepCount: number;
  readonly track: SetupTrack;
  readonly unreadyDomain: SendingDomain | undefined;
}) => {
  const allDone = doneCount >= 5;

  const campaignStepCompleted = [
    hasOrganization,
    hasFirstEmail || allDone,
    connectedProvider !== undefined || allDone,
    readyDomain !== undefined || allDone,
    allDone,
  ] as const;

  const campaignNextIndex = campaignStepCompleted.indexOf(false);

  const completedCount = computeCompletedCount({
    campaignStepCompleted,
    doneCount,
    step4Done,
    track,
  });

  const step4TakesPrimary =
    track === "transactional_api" &&
    doneCount === 2 &&
    unreadyDomain !== undefined &&
    !step4Done &&
    canManage;

  const listLabel =
    track === "transactional_api"
      ? `Steps to your first transactional email, ${completedCount} of ${stepCount} done`
      : `Steps to your first campaign, ${completedCount} of ${stepCount} done`;

  return {
    campaignNextIndex,
    campaignStepCompleted,
    listLabel,
    step4TakesPrimary,
  };
};

/** The five steps from a new account to the first send, adapted to a 2-track setup flow. */
export const SetupSteps = ({
  justCreated: controlledJustCreated,
  onOrganizationCreated: controlledOnOrganizationCreated,
  onSelectedGoalChange,
  selectedGoal: controlledSelectedGoal,
}: {
  readonly justCreated?: boolean;
  readonly onOrganizationCreated?: (created: Organization) => void;
  readonly onSelectedGoalChange?: (goal: OnboardingGoal | null) => void;
  readonly selectedGoal?: OnboardingGoal | null;
} = {}) => {
  const { active } = useOrganizations();

  const { justCreated, onOrganizationCreated, selectedGoal, setSelectedGoal } =
    useSetupStepState({
      activeOrganizationId: active?.id ?? null,
      justCreated: controlledJustCreated,
      onOrganizationCreated: controlledOnOrganizationCreated,
      onSelectedGoalChange,
      selectedGoal: controlledSelectedGoal,
    });

  const postalDialog = useDialog();
  const testContactDialog = useDialog();
  const postalTriggerRef = useRef<HTMLButtonElement | null>(null);
  const testContactTriggerRef = useRef<HTMLButtonElement | null>(null);

  const hasOrganization = active !== null;
  const canManage = active !== null && hasRole(active.role, "admin");
  const missingPostalAddress = active !== null && active.postalAddress === null;
  const activeGoal = active ? active.onboardingGoal : selectedGoal;
  const track = trackOf(activeGoal);
  const steps = setupStepsFor(track);

  const rawProgress = useSetupProgress({ justCreated });

  const progress: SetupProgress = rawProgress ?? {
    doneCount: 1,
    isMature: false,
  };

  const {
    apiKeyCount,
    campaignTotal,
    connectedProvider,
    contactCount,
    contactCountCapped,
    doneCount,
    failed,
    hasFirstEmail = false,
    hasSignupForm = false,
    readyDomain,
    step4Done = false,
    unreadyDomain,
  } = progress;

  if (failed !== undefined) {
    return (
      <div className="mt-10">
        <LoadFailed
          onRetry={() => failed.retry()}
          retrying={failed.retrying}
          title="Your setup didn’t load"
        />
      </div>
    );
  }

  const {
    campaignNextIndex,
    campaignStepCompleted,
    listLabel,
    step4TakesPrimary,
  } = buildSetupListSummary({
    canManage,
    connectedProvider,
    doneCount,
    hasFirstEmail,
    hasOrganization,
    readyDomain,
    step4Done,
    stepCount: steps.length,
    track,
    unreadyDomain,
  });

  return (
    <>
      <ol aria-label={listLabel} className="mt-8 max-sm:mt-6">
        {steps.map((step, index) => {
          const { domainSecondary, step4Primary, stepState, unlocked } =
            computeStepRowFlags({
              campaignNextIndex,
              campaignStepCompleted,
              canManage,
              doneCount,
              hasOrganization,
              hasRawProgress: rawProgress !== undefined,
              index,
              step,
              step4Done,
              step4TakesPrimary,
              track,
            });

          return (
            <StepRow
              apiKeyCount={apiKeyCount}
              campaignTotal={campaignTotal}
              canManage={canManage}
              connectedProvider={connectedProvider}
              contactCount={contactCount}
              contactCountCapped={contactCountCapped}
              domainSecondary={domainSecondary}
              hasOrganization={hasOrganization}
              hasSignupForm={hasSignupForm}
              index={index}
              justCreated={justCreated}
              key={step.id}
              last={index === steps.length - 1}
              missingPostalAddress={missingPostalAddress}
              onAddPostalAddress={() => postalDialog.setOpen(true)}
              onAddTestContact={() => testContactDialog.setOpen(true)}
              onGoalChange={setSelectedGoal}
              onOrganizationCreated={onOrganizationCreated}
              organizationName={active?.name}
              postalTriggerRef={postalTriggerRef}
              readyDomain={readyDomain}
              selectedGoal={selectedGoal}
              state={stepState}
              step={step}
              step4Primary={step4Primary}
              testContactTriggerRef={testContactTriggerRef}
              track={track}
              unlocked={unlocked}
              unreadyDomain={unreadyDomain}
            />
          );
        })}
      </ol>
      {active !== null && canManage ? (
        <TrackSwitchFooter
          key={active.id}
          organization={active}
          track={track}
        />
      ) : null}
      <SetupPostalDialogHost
        key={postalDialog.key}
        onExited={postalDialog.handleExited}
        onOpenChange={postalDialog.handleOpenChange}
        open={postalDialog.open}
        organization={active}
        triggerRef={postalTriggerRef}
      />
      <SetupTestContactDialogHost
        key={testContactDialog.key}
        onExited={testContactDialog.handleExited}
        onOpenChange={testContactDialog.handleOpenChange}
        open={testContactDialog.open}
        organization={active}
        triggerRef={testContactTriggerRef}
      />
    </>
  );
};
