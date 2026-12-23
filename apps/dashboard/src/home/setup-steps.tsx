import { Button, LinkButton } from "@cloudflare/kumo";
import { OrganizationIdSchema } from "@repo/domain";
import type { OnboardingGoal, Organization, SendingDomain } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useContactPage } from "../audience/audience-api.ts";
import type { ContactSearch } from "../audience/contact-search.ts";
import { formatCount } from "../audience/format.ts";
import { StepBlock, StepSeam } from "../brand/quilt-block.tsx";
import type { StepState } from "../brand/quilt-block.tsx";
import { useCampaignOverview } from "../campaigns/campaigns-api.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import { PlusIcon } from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import { useApiKeys } from "../organizations/api-keys-api.ts";
import { CreateOrganizationForm } from "../organizations/create-organization-form.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import {
  useCreateOrganization,
  useOrganizations,
} from "../organizations/organizations.tsx";
import { PostalAddressDialog } from "../organizations/postal-address-dialog.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { YOUR_ROLE } from "../organizations/roles.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useTransactionalPage } from "../transactional/transactional-api.ts";
import { TestContactDialog } from "./test-contact-dialog.tsx";

interface SetupStep {
  readonly about: string;
  readonly built: boolean;
  readonly id: string;
  readonly title: string;
  readonly youllNeed?: string;
}

const SHARED_STEPS: readonly [SetupStep, SetupStep, SetupStep] = [
  {
    about:
      "It holds one brand’s contacts, campaigns and sending settings. Send for several brands? You can add the others later.",
    built: true,
    id: "organization",
    title: "Name your organization",
  },
  {
    about:
      "Mailquilt sends through your own account, at your provider’s price.",
    built: true,
    id: "provider",
    title: "Connect your sending provider",
    youllNeed:
      "your provider’s credentials (Amazon SES, Mailgun, Postmark, SendGrid, or SMTP).",
  },
  {
    about:
      "Gmail and Yahoo reject email from a domain whose DKIM and DMARC records don’t pass, so campaigns are sent only from one that does.",
    built: true,
    id: "domain",
    title: "Verify your sending domain",
    youllNeed:
      "the DKIM selectors your provider gave you, and access to your domain’s DNS.",
  },
];

const TRACK_TAIL_STEPS: Record<
  OnboardingGoal | "default",
  readonly [SetupStep, SetupStep]
> = {
  client_brands: [
    {
      about:
        "Bring over one client’s audience. You can create another organization for each brand.",
      built: true,
      id: "activate",
      title: "Import client contacts",
      youllNeed: "a CSV exported for this client.",
    },
    {
      about:
        "Write it, choose this client’s list, and send it. Create another organization later for each additional brand.",
      built: true,
      id: "first-send",
      title: "Send your first client campaign",
      youllNeed:
        "a list with subscribed contacts, a template or email HTML, and this client’s postal address.",
    },
  ],
  default: [
    {
      about: "Bring your audience over from the tool you use today.",
      built: true,
      id: "activate",
      title: "Import your contacts",
      youllNeed: "a CSV exported from your current tool.",
    },
    {
      about: "Write it, choose who gets it, and send it.",
      built: true,
      id: "first-send",
      title: "Send your first campaign",
      youllNeed:
        "a list with subscribed contacts, a template or email HTML, and your organization’s postal address.",
    },
  ],
  migrate_list: [
    {
      about: "Bring your audience over from the tool you use today.",
      built: true,
      id: "activate",
      title: "Import your contacts",
      youllNeed: "a CSV exported from your current tool.",
    },
    {
      about: "Write it, choose who gets it, and send it.",
      built: true,
      id: "first-send",
      title: "Send your first campaign",
      youllNeed:
        "a list with subscribed contacts, a template or email HTML, and your organization’s postal address.",
    },
  ],
  start_newsletter: [
    {
      about:
        "Add yourself or publish a signup form so new readers can subscribe.",
      built: true,
      id: "activate",
      title: "Add your first subscriber or signup form",
      youllNeed: "a list to hold your subscribers.",
    },
    {
      about: "Write your first issue, pick your reader list, and send it.",
      built: true,
      id: "first-send",
      title: "Send your first issue",
      youllNeed:
        "a list with subscribed readers, a template or email HTML, and your organization’s postal address.",
    },
  ],
  transactional_api: [
    {
      about:
        "Create a scoped API key so your app can send receipts, password resets, and notifications.",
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
      title: "Send your first transactional email",
      youllNeed: "your API key and a verified sending domain.",
    },
  ],
};

const setupStepsFor = (goal: OnboardingGoal | null) =>
  [
    ...SHARED_STEPS,
    ...TRACK_TAIL_STEPS[goal ?? "default"],
  ] satisfies readonly SetupStep[];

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
  onGoalChange,
  selectedGoal,
}: {
  readonly onGoalChange: (goal: OnboardingGoal | null) => void;
  readonly selectedGoal: OnboardingGoal | null;
}) => {
  const { active } = useOrganizations();
  const create = useCreateOrganization();
  const [justCreated, setJustCreated] = useState(false);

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
        onCreated={() => setJustCreated(true)}
        onGoalChange={onGoalChange}
        selectedGoal={selectedGoal}
      />
    </div>
  );
};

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

const ExploreStartersLink = ({
  goal,
}: {
  readonly goal: OnboardingGoal | null;
}) => (
  <Link
    className="mt-2.5 inline-flex min-h-6 items-center text-sm font-medium text-kumo-strong underline underline-offset-3"
    search={{ starters: goal === "transactional_api" ? "transactional" : 1 }}
    to="/templates"
  >
    Explore starter templates while you wait
  </Link>
);

const DomainAction = ({
  canManage,
  goal,
  unready,
}: {
  canManage: boolean;
  goal: OnboardingGoal | null;
  unready?: SendingDomain;
}) => {
  if (unready === undefined) {
    return (
      <div className="mt-3.5 flex flex-col items-start">
        {canManage ? (
          <LinkButton
            className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
            href="/domains/new"
            icon={PlusIcon}
            variant="primary"
          >
            Add your domain
          </LinkButton>
        ) : (
          <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
            Ask an organization admin or owner to add a sending domain.
          </p>
        )}
        <ExploreStartersLink goal={goal} />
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
      <LinkButton
        className="mt-3.5 w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href={`/domains/${unready.id}`}
        variant="primary"
      >
        See its DNS records
      </LinkButton>
      <ExploreStartersLink goal={goal} />
    </div>
  );
};

const Step4Done = ({
  apiKeyCount,
  contactCount,
  goal,
  state,
}: {
  readonly apiKeyCount?: number;
  readonly contactCount?: number;
  readonly goal: OnboardingGoal | null;
  readonly state: StepState;
}) => {
  if (state !== "done") {
    return null;
  }

  if (goal === "transactional_api") {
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

  if (contactCount === undefined) {
    return null;
  }

  return (
    <p className="mt-1 text-base text-kumo-default">
      <span className="font-medium text-kumo-strong">
        {formatCount(contactCount)}{" "}
        {contactCount === 1 ? "contact" : "contacts"}
      </span>{" "}
      in your audience.{" "}
      <Link className={INLINE_LINK} to="/contacts">
        View in Contacts
      </Link>
    </p>
  );
};

const Step4Action = ({
  canManage,
  goal,
  onAddTestContact,
  testContactTriggerRef,
}: {
  readonly canManage: boolean;
  readonly goal: OnboardingGoal | null;
  readonly onAddTestContact: () => void;
  readonly testContactTriggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  if (goal === "transactional_api") {
    return canManage ? (
      <LinkButton
        className="mt-3.5 w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/settings?tab=api-keys"
        icon={PlusIcon}
        variant="primary"
      >
        Create API key
      </LinkButton>
    ) : (
      <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
        Ask an organization admin or owner to create an API key in Settings.
      </p>
    );
  }

  const primaryAction =
    goal === "start_newsletter" ? (
      <LinkButton
        className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/lists"
        icon={PlusIcon}
        variant="primary"
      >
        Go to Lists
      </LinkButton>
    ) : (
      <LinkButton
        className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/contacts/import"
        icon={PlusIcon}
        variant="primary"
      >
        Import contacts
      </LinkButton>
    );

  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-2.5 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
      {primaryAction}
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
  goal,
  state,
}: {
  readonly goal: OnboardingGoal | null;
  readonly state: StepState;
}) => {
  if (state !== "done") {
    return null;
  }

  if (goal === "transactional_api") {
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
  goal,
  missingPostalAddress,
  onAddPostalAddress,
  postalTriggerRef,
}: {
  readonly canManage: boolean;
  readonly goal: OnboardingGoal | null;
  readonly missingPostalAddress: boolean;
  readonly onAddPostalAddress: () => void;
  readonly postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  if (goal === "transactional_api") {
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
      <LinkButton
        className="w-fit max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/campaigns/new"
        icon={PlusIcon}
        variant="primary"
      >
        Create a campaign
      </LinkButton>
    </div>
  );
};

const YoullNeed = ({ children }: { children: string }) => (
  <p className="max-w-[36rem] text-base text-pretty text-kumo-subtle">
    <span className="font-semibold text-kumo-default">You’ll need</span>{" "}
    {children}
  </p>
);

const STEP_LOOK: Record<
  StepState,
  { row: string; text: string; title: string; titleNote: string }
> = {
  done: {
    row: "pb-7",
    text: "pt-2 max-sm:pt-1",
    title: "text-base font-medium text-kumo-subtle",
    titleNote: ", done: ",
  },
  later: {
    row: "pb-7",
    text: "pt-2 max-sm:pt-1",
    title: "text-base font-semibold text-kumo-default",
    titleNote: ": ",
  },
  next: {
    row: "pb-9",
    text: "flex flex-col gap-1.5 pt-1 max-sm:pt-0.5",
    title:
      "font-display text-display-sm font-semibold text-kumo-strong max-sm:text-xl",
    titleNote: ", next: ",
  },
  waiting: {
    row: "pb-9",
    text: "flex flex-col gap-1.5 pt-1 max-sm:pt-0.5",
    title:
      "font-display text-display-sm font-semibold text-kumo-strong max-sm:text-xl",
    titleNote: ", next: ",
  },
};

const ProviderAction = ({
  canManage,
  goal,
}: {
  canManage: boolean;
  goal: OnboardingGoal | null;
}) => (
  <div className="mt-3.5 flex flex-col items-start">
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
    <ExploreStartersLink goal={goal} />
  </div>
);

const shouldShowYoullNeed = ({
  canManage,
  goal,
  hasOrganization,
  index,
  state,
  unreadyDomain,
  youllNeed,
}: {
  canManage: boolean;
  goal: OnboardingGoal | null;
  hasOrganization: boolean;
  index: number;
  state: StepState;
  unreadyDomain?: SendingDomain;
  youllNeed?: string;
}) => {
  if (youllNeed === undefined) {
    return false;
  }

  if (
    hasOrganization &&
    !canManage &&
    (index === 1 ||
      index === 2 ||
      (index === 3 && goal === "transactional_api"))
  ) {
    return false;
  }

  return state === "later" || (state === "next" && unreadyDomain === undefined);
};

const StepDoneDetail = ({
  apiKeyCount,
  canManage,
  connectedProvider,
  contactCount,
  goal,
  index,
  onGoalChange,
  readyDomain,
  selectedGoal,
  state,
}: {
  apiKeyCount?: number;
  canManage: boolean;
  connectedProvider?: string;
  contactCount?: number;
  goal: OnboardingGoal | null;
  index: number;
  onGoalChange: (goal: OnboardingGoal | null) => void;
  readyDomain?: string;
  selectedGoal: OnboardingGoal | null;
  state: StepState;
}) => {
  if (index === 0) {
    return (
      <NameOrganization
        onGoalChange={onGoalChange}
        selectedGoal={selectedGoal}
      />
    );
  }

  if (state !== "done") {
    return null;
  }

  if (index === 1 && connectedProvider !== undefined) {
    return <ProviderConnected canManage={canManage} name={connectedProvider} />;
  }

  if (index === 2) {
    return (
      <DomainDone
        canManage={canManage}
        readyDomain={readyDomain}
        state={state}
      />
    );
  }

  if (index === 3) {
    return (
      <Step4Done
        apiKeyCount={apiKeyCount}
        contactCount={contactCount}
        goal={goal}
        state={state}
      />
    );
  }

  if (index === 4) {
    return <Step5Done goal={goal} state={state} />;
  }

  return null;
};

const StepNextAction = ({
  canManage,
  goal,
  index,
  missingPostalAddress,
  onAddPostalAddress,
  onAddTestContact,
  postalTriggerRef,
  state,
  testContactTriggerRef,
  unreadyDomain,
}: {
  canManage: boolean;
  goal: OnboardingGoal | null;
  index: number;
  missingPostalAddress: boolean;
  onAddPostalAddress: () => void;
  onAddTestContact: () => void;
  postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
  state: StepState;
  testContactTriggerRef: React.RefObject<HTMLButtonElement | null>;
  unreadyDomain?: SendingDomain;
}) => {
  if (state !== "next") {
    return null;
  }

  if (index === 1) {
    return <ProviderAction canManage={canManage} goal={goal} />;
  }

  if (index === 2) {
    return (
      <DomainAction canManage={canManage} goal={goal} unready={unreadyDomain} />
    );
  }

  if (index === 3) {
    return (
      <Step4Action
        canManage={canManage}
        goal={goal}
        onAddTestContact={onAddTestContact}
        testContactTriggerRef={testContactTriggerRef}
      />
    );
  }

  if (index === 4) {
    return (
      <Step5Action
        canManage={canManage}
        goal={goal}
        missingPostalAddress={missingPostalAddress}
        onAddPostalAddress={onAddPostalAddress}
        postalTriggerRef={postalTriggerRef}
      />
    );
  }

  return null;
};

const StepRow = ({
  apiKeyCount,
  canManage,
  connectedProvider,
  contactCount,
  goal,
  hasOrganization,
  index,
  last,
  missingPostalAddress,
  onAddPostalAddress,
  onAddTestContact,
  onGoalChange,
  postalTriggerRef,
  readyDomain,
  selectedGoal,
  state,
  step,
  testContactTriggerRef,
  unreadyDomain,
}: {
  apiKeyCount?: number;
  canManage: boolean;
  connectedProvider?: string;
  contactCount?: number;
  goal: OnboardingGoal | null;
  hasOrganization: boolean;
  missingPostalAddress: boolean;
  onAddPostalAddress: () => void;
  onAddTestContact: () => void;
  onGoalChange: (goal: OnboardingGoal | null) => void;
  postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
  readyDomain?: string;
  selectedGoal: OnboardingGoal | null;
  testContactTriggerRef: React.RefObject<HTMLButtonElement | null>;
  unreadyDomain?: SendingDomain;
  index: number;
  last: boolean;
  state: StepState;
  step: SetupStep;
}) => {
  const number = index + 1;
  const look = STEP_LOOK[state];
  const isNext = state === "next" || state === "waiting";

  const showYoullNeed = shouldShowYoullNeed({
    canManage,
    goal,
    hasOrganization,
    index,
    state,
    unreadyDomain,
    youllNeed: step.youllNeed,
  });

  // WARNING: one tree for every state, so NameOrganization isn't remounted here as its step turns done; its `justCreated` focus move needs it to stay mounted.

  return (
    <li
      aria-current={isNext ? "step" : undefined}
      className={`relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-5 max-sm:grid-cols-[2rem_minmax(0,1fr)] max-sm:gap-x-4 ${look.row}`}
    >
      {last ? null : <StepSeam done={state === "done"} />}
      <StepBlock number={number} state={state} />
      <div className={look.text}>
        <h2 className={look.title}>
          <span className="sr-only">
            Step {number}
            {look.titleNote}
          </span>
          {step.title}
        </h2>
        {isNext ? (
          <p className="max-w-[36rem] text-base text-pretty text-(--mq-body)">
            {step.about}
          </p>
        ) : null}
        <StepDoneDetail
          apiKeyCount={apiKeyCount}
          canManage={canManage}
          connectedProvider={connectedProvider}
          contactCount={contactCount}
          goal={goal}
          index={index}
          onGoalChange={onGoalChange}
          readyDomain={readyDomain}
          selectedGoal={selectedGoal}
          state={state}
        />
        {showYoullNeed && step.youllNeed ? (
          <div className={state === "later" ? "mt-1" : undefined}>
            <YoullNeed>{step.youllNeed}</YoullNeed>
          </div>
        ) : null}
        <StepNextAction
          canManage={canManage}
          goal={goal}
          index={index}
          missingPostalAddress={missingPostalAddress}
          onAddPostalAddress={onAddPostalAddress}
          onAddTestContact={onAddTestContact}
          postalTriggerRef={postalTriggerRef}
          state={state}
          testContactTriggerRef={testContactTriggerRef}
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
  readonly connectedProvider?: string;
  readonly contactCount?: number;
  readonly doneCount: number;
  readonly failed?: {
    readonly retry: () => void;
    readonly retrying: boolean;
  };
  readonly isMature: boolean;
  readonly readyDomain?: string;
  readonly unreadyDomain?: SendingDomain;
}

const resolveAudienceProgress = ({
  audienceQueries,
  connectedProvider,
  hasAudienceData,
  isMature,
  readyDomain,
  contactsTotal,
  hasActiveCampaign,
}: {
  readonly audienceQueries: readonly {
    readonly isError: boolean;
    readonly isFetching: boolean;
    readonly refetch: () => Promise<object>;
  }[];
  readonly connectedProvider: string;
  readonly contactsTotal: number;
  readonly hasActiveCampaign: boolean;
  readonly hasAudienceData: boolean;
  readonly isMature: boolean;
  readonly readyDomain: string;
}) => {
  if (!hasAudienceData) {
    return isMature
      ? ({
          connectedProvider,
          doneCount: 3,
          isMature: true,
          readyDomain,
        } satisfies SetupProgress)
      : ({
          connectedProvider,
          doneCount: 3,
          failed: retryFailedQueries(audienceQueries),
          isMature: false,
          readyDomain,
        } satisfies SetupProgress);
  }

  if (contactsTotal === 0) {
    return {
      connectedProvider,
      doneCount: 3,
      isMature,
      readyDomain,
    } satisfies SetupProgress;
  }

  return {
    connectedProvider,
    contactCount: contactsTotal,
    doneCount: hasActiveCampaign ? 5 : 4,
    isMature,
    readyDomain,
  } satisfies SetupProgress;
};

const audienceStatusOf = (
  contacts: {
    readonly data: { readonly total: number } | null | undefined;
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

  if (!(contactsReady && campaignOverviewReady)) {
    return {
      contactsTotal: 0,
      hasActiveCampaign,
      hasAudienceData: false,
      isMature: hasActiveCampaign,
    };
  }

  return {
    contactsTotal: contacts.data.total,
    hasActiveCampaign,
    hasAudienceData: true,
    isMature:
      hasActiveCampaign ||
      (contacts.data.total > 0 && campaignOverview.data.total > 0),
  };
};

const resolveTransactionalProgress = ({
  apiKeys,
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

  const apiKeysReady =
    !canManage ||
    (!waitingForData(apiKeys) &&
      !failedWithoutRealData(apiKeys) &&
      apiKeys.data !== undefined);

  const transactionalTotal = transactionalReady ? transactional.data.total : 0;

  if (transactionalTotal > 0) {
    return {
      apiKeyCount: canManage
        ? apiKeys.data?.filter((key) => key.revokedAt === null).length
        : undefined,
      connectedProvider,
      doneCount: 5,
      isMature: true,
      readyDomain,
    } satisfies SetupProgress;
  }

  if (!transactionalReady || !apiKeysReady) {
    const failedQueries = canManage
      ? [apiKeys, transactional]
      : [transactional];

    return {
      connectedProvider,
      doneCount: 3,
      failed: retryFailedQueries(failedQueries),
      isMature: false,
      readyDomain,
    } satisfies SetupProgress;
  }

  const keyCount = canManage
    ? (apiKeys.data?.filter((key) => key.revokedAt === null).length ?? 0)
    : 0;

  return {
    apiKeyCount: canManage ? keyCount : undefined,
    connectedProvider,
    doneCount: keyCount > 0 ? 4 : 3,
    isMature: false,
    readyDomain,
  } satisfies SetupProgress;
};

const resolveTransactionalSetupState = ({
  apiKeys,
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

  const isMature = transactionalReady && transactional.data.total > 0;

  const waitingQueries = canManage
    ? [connections, domains, apiKeys, transactional]
    : [connections, domains, transactional];

  if (waitingQueries.some(waitingForData)) {
    return;
  }

  const setupQueries = [connections, domains] as const;

  if (
    setupQueries.some(failedWithoutRealData) ||
    connections.data === undefined ||
    domains.data === undefined
  ) {
    return isMature
      ? ({ doneCount: 1, isMature: true } satisfies SetupProgress)
      : ({
          doneCount: 1,
          failed: retryFailedQueries(setupQueries),
          isMature: false,
        } satisfies SetupProgress);
  }

  const [first] = connections.data;

  if (first === undefined) {
    if (!isMature && !transactionalReady) {
      return {
        doneCount: 1,
        failed: retryFailedQueries([transactional]),
        isMature: false,
      } satisfies SetupProgress;
    }

    return { doneCount: 1, isMature } satisfies SetupProgress;
  }

  const ready = findReadyDomain(domains.data);

  if (ready === undefined) {
    if (!isMature && !transactionalReady) {
      return {
        connectedProvider: first.name,
        doneCount: 2,
        failed: retryFailedQueries([transactional]),
        isMature: false,
        unreadyDomain: domains.data.at(0),
      } satisfies SetupProgress;
    }

    return {
      connectedProvider: first.name,
      doneCount: 2,
      isMature,
      unreadyDomain: domains.data.at(0),
    } satisfies SetupProgress;
  }

  return resolveTransactionalProgress({
    apiKeys,
    canManage,
    connectedProvider: first.name,
    readyDomain: ready.domain,
    transactional,
  });
};

const resolveCampaignSetupState = ({
  campaignOverview,
  connections,
  contacts,
  domains,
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
    readonly data: { readonly total: number } | null | undefined;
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
}) => {
  const setupQueries = [connections, domains] as const;
  const audienceQueries = [contacts, campaignOverview] as const;

  const { contactsTotal, hasActiveCampaign, hasAudienceData, isMature } =
    audienceStatusOf(contacts, campaignOverview);

  if (
    setupQueries.some(loadingFirstTime) ||
    audienceQueries.some(waitingForData)
  ) {
    return;
  }

  if (
    setupQueries.some(failedWithoutRealData) ||
    connections.data === undefined ||
    domains.data === undefined
  ) {
    return isMature
      ? ({ doneCount: 1, isMature: true } satisfies SetupProgress)
      : ({
          doneCount: 1,
          failed: retryFailedQueries(setupQueries),
          isMature: false,
        } satisfies SetupProgress);
  }

  const [first] = connections.data;

  if (first === undefined) {
    if (!isMature && !hasAudienceData) {
      return {
        doneCount: 1,
        failed: retryFailedQueries(audienceQueries),
        isMature: false,
      } satisfies SetupProgress;
    }

    return { doneCount: 1, isMature } satisfies SetupProgress;
  }

  const ready = findReadyDomain(domains.data);

  if (ready === undefined) {
    if (!isMature && !hasAudienceData) {
      return {
        connectedProvider: first.name,
        doneCount: 2,
        failed: retryFailedQueries(audienceQueries),
        isMature: false,
        unreadyDomain: domains.data.at(0),
      } satisfies SetupProgress;
    }

    return {
      connectedProvider: first.name,
      doneCount: 2,
      isMature,
      unreadyDomain: domains.data.at(0),
    } satisfies SetupProgress;
  }

  return resolveAudienceProgress({
    audienceQueries,
    connectedProvider: first.name,
    contactsTotal,
    hasActiveCampaign,
    hasAudienceData,
    isMature,
    readyDomain: ready.domain,
  });
};

/**
 * How many setup steps are done, the first connected provider's name, and
 * the first Sending Domain that can send (or, while none can, the first
 * added), or `undefined` while that isn't known yet, so Home can wait
 * instead of drawing a step as next and then as done. If the setup queries
 * can't be loaded, Home says its setup didn't load.
 */
export const useSetupProgress = () => {
  const { active } = useOrganizations();
  const organizationId = active?.id ?? NO_ORGANIZATION;
  const canManage = active !== null && hasOrgRole(active.role, "admin");
  const isTransactionalGoal = active?.onboardingGoal === "transactional_api";

  const connections = useProviderConnections(organizationId, {
    enabled: active !== null,
    retryWhenFailed: false,
  });

  const domains = useSendingDomains(organizationId, {
    enabled: active !== null,
    retryWhenFailed: false,
  });

  const contacts = useContactPage(
    organizationId,
    EMPTY_CONTACT_SEARCH,
    active !== null && !isTransactionalGoal
  );

  const campaignOverview = useCampaignOverview(
    organizationId,
    active !== null && !isTransactionalGoal
  );

  const apiKeys = useApiKeys(
    organizationId,
    active !== null && isTransactionalGoal && canManage,
    { retryWhenFailed: false }
  );

  const transactional = useTransactionalPage(
    organizationId,
    EMPTY_TRANSACTIONAL_SEARCH,
    {
      enabled: active !== null && isTransactionalGoal,
      retryWhenFailed: false,
    }
  );

  if (!active) {
    return { doneCount: 0, isMature: false } satisfies SetupProgress;
  }

  if (isTransactionalGoal) {
    return resolveTransactionalSetupState({
      apiKeys,
      canManage,
      connections,
      domains,
      transactional,
    });
  }

  return resolveCampaignSetupState({
    campaignOverview,
    connections,
    contacts,
    domains,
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

/** The five steps from a new account to the first send, adapted to the optional onboarding goal. */
export const SetupSteps = ({
  onSelectedGoalChange,
  selectedGoal: controlledSelectedGoal,
}: {
  readonly onSelectedGoalChange?: (goal: OnboardingGoal | null) => void;
  readonly selectedGoal?: OnboardingGoal | null;
} = {}) => {
  const { active } = useOrganizations();

  const [internalSelectedGoal, setInternalSelectedGoal] =
    useState<OnboardingGoal | null>(null);

  const selectedGoal = controlledSelectedGoal ?? internalSelectedGoal;
  const setSelectedGoal = onSelectedGoalChange ?? setInternalSelectedGoal;
  const postalDialog = useDialog();
  const testContactDialog = useDialog();
  const postalTriggerRef = useRef<HTMLButtonElement | null>(null);
  const testContactTriggerRef = useRef<HTMLButtonElement | null>(null);

  const hasOrganization = active !== null;
  const canManage = active !== null && hasOrgRole(active.role, "admin");
  const missingPostalAddress = active !== null && active.postalAddress === null;
  const activeGoal = active ? active.onboardingGoal : selectedGoal;
  const steps = setupStepsFor(activeGoal);

  const progress: SetupProgress = useSetupProgress() ?? {
    doneCount: 1,
    isMature: false,
  };

  const {
    apiKeyCount,
    connectedProvider,
    contactCount,
    doneCount,
    failed,
    readyDomain,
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

  const listLabel =
    activeGoal === "transactional_api"
      ? `Steps to your first transactional email, ${doneCount} of ${steps.length} done`
      : `Steps to your first campaign, ${doneCount} of ${steps.length} done`;

  return (
    <>
      <ol aria-label={listLabel} className="mt-10 max-sm:mt-6">
        {steps.map((step, index) => (
          <StepRow
            apiKeyCount={apiKeyCount}
            canManage={canManage}
            connectedProvider={connectedProvider}
            contactCount={contactCount}
            goal={activeGoal}
            hasOrganization={hasOrganization}
            index={index}
            key={step.id}
            last={index === steps.length - 1}
            missingPostalAddress={missingPostalAddress}
            onAddPostalAddress={() => postalDialog.setOpen(true)}
            onAddTestContact={() => testContactDialog.setOpen(true)}
            onGoalChange={setSelectedGoal}
            postalTriggerRef={postalTriggerRef}
            readyDomain={readyDomain}
            selectedGoal={selectedGoal}
            state={stateOf(step, index, doneCount)}
            step={step}
            testContactTriggerRef={testContactTriggerRef}
            unreadyDomain={unreadyDomain}
          />
        ))}
      </ol>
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
