import { LinkButton } from "@cloudflare/kumo";
import { OrganizationIdSchema } from "@repo/domain";
import type { SendingDomain } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useContactPage } from "../audience/audience-api.ts";
import type { ContactSearch } from "../audience/contact-search.ts";
import { formatCount } from "../audience/format.ts";
import { StepBlock, StepSeam } from "../brand/quilt-block.tsx";
import type { StepState } from "../brand/quilt-block.tsx";
import { useCampaignOverview } from "../campaigns/campaigns-api.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import { PlusIcon } from "../icons/icons.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import { CreateOrganizationForm } from "../organizations/create-organization-form.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import {
  useCreateOrganization,
  useOrganizations,
} from "../organizations/organizations.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { YOUR_ROLE } from "../organizations/roles.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";

interface SetupStep {
  readonly title: string;
  readonly about: string;
  readonly youllNeed?: string;
  readonly built: boolean;
}

const SETUP_STEPS: readonly SetupStep[] = [
  {
    about:
      "It holds one brand’s contacts, campaigns and sending settings. Send for several brands? You can add the others later.",
    built: true,
    title: "Name your organization",
  },
  {
    about:
      "Mailquilt sends through your own account, at your provider’s price.",
    built: true,
    title: "Connect your sending provider",
    youllNeed:
      "your provider’s credentials (Amazon SES, Mailgun, Postmark, SendGrid, or SMTP).",
  },
  {
    about:
      "Gmail and Yahoo reject email from a domain whose DKIM and DMARC records don’t pass, so campaigns are sent only from one that does.",
    built: true,
    title: "Verify your sending domain",
    youllNeed:
      "the DKIM selectors your provider gave you, and access to your domain’s DNS.",
  },
  {
    about: "Bring your audience over from the tool you use today.",
    built: true,
    title: "Import your contacts",
    youllNeed: "a CSV exported from your current tool.",
  },
  {
    about: "Write it, choose who gets it, and send it.",
    built: true,
    title: "Send your first campaign",
    youllNeed:
      "a list with subscribed contacts, a template or email HTML, and your organization’s postal address.",
  },
];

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

const NameOrganization = () => {
  const { active } = useOrganizations();
  const create = useCreateOrganization();
  const [justCreated, setJustCreated] = useState(false);

  if (active) {
    const canManage = hasOrgRole(active.role, "admin");

    return (
      <>
        <p
          className="mt-1 flex items-start gap-2 text-base text-kumo-default outline-none"
          ref={justCreated ? focusWhenShown : undefined}
          tabIndex={-1}
        >
          <span className="flex h-lh items-center">
            <OrganizationPatch
              className="size-3.5"
              organizationId={active.id}
            />
          </span>
          <span className="min-w-0 break-words">
            <span className="font-medium text-kumo-strong">{active.name}</span>{" "}
            is ready, and you’re {YOUR_ROLE[active.role]}.
          </span>
        </p>
        {active.postalAddress === null ? (
          <p className="mt-1.5 text-sm text-pretty text-kumo-subtle">
            {canManage ? (
              <>
                Before sending your first campaign,{" "}
                <Link className={INLINE_LINK} to="/settings">
                  add your postal address
                </Link>
                .
              </>
            ) : (
              "Ask an organization admin or owner to add a postal address before sending your first campaign."
            )}
          </p>
        ) : null}
      </>
    );
  }

  return (
    <div className="mt-3 max-w-120">
      <CreateOrganizationForm
        create={create}
        layout="step"
        onCreated={() => setJustCreated(true)}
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

const DomainAction = ({
  canManage,
  unready,
}: {
  canManage: boolean;
  unready?: SendingDomain;
}) => {
  if (unready === undefined) {
    return canManage ? (
      <LinkButton
        className="mt-3.5 w-fit"
        href="/domains/new"
        icon={PlusIcon}
        variant="primary"
      >
        Add your domain
      </LinkButton>
    ) : (
      <p className="mt-2 max-w-[36rem] text-sm text-pretty text-kumo-subtle">
        Ask an organization admin or owner to add a sending domain.
      </p>
    );
  }

  return (
    <>
      <p className="max-w-[36rem] text-base text-pretty text-kumo-default">
        <span className="font-medium text-kumo-strong">{unready.domain}</span>{" "}
        {canManage
          ? "is added, and needs its DNS records to pass."
          : "is added, and needs an organization admin or owner to verify its DNS records."}
      </p>
      <LinkButton
        className="mt-3.5 w-fit"
        href={`/domains/${unready.id}`}
        variant="primary"
      >
        See its DNS records
      </LinkButton>
    </>
  );
};

const ContactsDone = ({
  contactCount,
  state,
}: {
  contactCount?: number;
  state: StepState;
}) =>
  state === "done" && contactCount !== undefined ? (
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
  ) : null;

const ContactsAction = () => (
  <LinkButton
    className="mt-3.5 w-fit"
    href="/contacts/import"
    icon={PlusIcon}
    variant="primary"
  >
    Import contacts
  </LinkButton>
);

const CampaignDone = ({ state }: { state: StepState }) =>
  state === "done" ? (
    <p className="mt-1 text-base text-kumo-default">
      Your first campaign is underway.{" "}
      <Link className={INLINE_LINK} to="/campaigns">
        View in Campaigns
      </Link>
    </p>
  ) : null;

const CampaignAction = ({
  canManage,
  missingPostalAddress,
}: {
  readonly canManage: boolean;
  readonly missingPostalAddress: boolean;
}) => (
  <div className="mt-3.5 flex flex-col items-start gap-2.5">
    {missingPostalAddress ? (
      <p className="max-w-[36rem] text-sm text-pretty text-kumo-subtle">
        {canManage ? (
          <>
            Campaigns require a postal address in the footer.{" "}
            <Link className={INLINE_LINK} to="/settings">
              Add your postal address
            </Link>{" "}
            before you send.
          </>
        ) : (
          "Campaigns require a postal address in the footer. Ask an organization admin or owner to add one in Settings."
        )}
      </p>
    ) : null}
    <LinkButton
      className="w-fit"
      href="/campaigns/new"
      icon={PlusIcon}
      variant="primary"
    >
      Create a campaign
    </LinkButton>
  </div>
);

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

const ProviderAction = ({ canManage }: { canManage: boolean }) =>
  canManage ? (
    <LinkButton
      className="mt-3.5 w-fit"
      href="/providers/new"
      icon={PlusIcon}
      variant="primary"
    >
      Connect provider
    </LinkButton>
  ) : (
    <p className="mt-2 max-w-[36rem] text-sm text-pretty text-kumo-subtle">
      Ask an organization admin or owner to connect a sending provider.
    </p>
  );

const shouldShowYoullNeed = ({
  canManage,
  hasOrganization,
  index,
  state,
  unreadyDomain,
  youllNeed,
}: {
  canManage: boolean;
  hasOrganization: boolean;
  index: number;
  state: StepState;
  unreadyDomain?: SendingDomain;
  youllNeed?: string;
}) => {
  if (youllNeed === undefined) {
    return false;
  }

  if (hasOrganization && !canManage && (index === 1 || index === 2)) {
    return false;
  }

  return state === "later" || (state === "next" && unreadyDomain === undefined);
};

const StepDoneDetail = ({
  canManage,
  connectedProvider,
  contactCount,
  index,
  readyDomain,
  state,
}: {
  canManage: boolean;
  connectedProvider?: string;
  contactCount?: number;
  index: number;
  readyDomain?: string;
  state: StepState;
}) => {
  if (index === 0) {
    return <NameOrganization />;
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
    return <ContactsDone contactCount={contactCount} state={state} />;
  }

  if (index === 4) {
    return <CampaignDone state={state} />;
  }

  return null;
};

const StepNextAction = ({
  canManage,
  index,
  missingPostalAddress,
  state,
  unreadyDomain,
}: {
  canManage: boolean;
  index: number;
  missingPostalAddress: boolean;
  state: StepState;
  unreadyDomain?: SendingDomain;
}) => {
  if (state !== "next") {
    return null;
  }

  if (index === 1) {
    return <ProviderAction canManage={canManage} />;
  }

  if (index === 2) {
    return <DomainAction canManage={canManage} unready={unreadyDomain} />;
  }

  if (index === 3) {
    return <ContactsAction />;
  }

  if (index === 4) {
    return (
      <CampaignAction
        canManage={canManage}
        missingPostalAddress={missingPostalAddress}
      />
    );
  }

  return null;
};

const StepRow = ({
  canManage,
  connectedProvider,
  contactCount,
  hasOrganization,
  index,
  last,
  missingPostalAddress,
  readyDomain,
  state,
  step,
  unreadyDomain,
}: {
  canManage: boolean;
  connectedProvider?: string;
  contactCount?: number;
  hasOrganization: boolean;
  missingPostalAddress: boolean;
  readyDomain?: string;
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
          canManage={canManage}
          connectedProvider={connectedProvider}
          contactCount={contactCount}
          index={index}
          readyDomain={readyDomain}
          state={state}
        />
        {showYoullNeed && step.youllNeed ? (
          <div className={state === "later" ? "mt-1" : undefined}>
            <YoullNeed>{step.youllNeed}</YoullNeed>
          </div>
        ) : null}
        <StepNextAction
          canManage={canManage}
          index={index}
          missingPostalAddress={missingPostalAddress}
          state={state}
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
    active !== null
  );

  const campaignOverview = useCampaignOverview(organizationId, active !== null);

  if (!active) {
    return { doneCount: 0, isMature: false } satisfies SetupProgress;
  }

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

/** The five steps from a new account to the first Campaign, in order. */
export const SetupSteps = () => {
  const { active } = useOrganizations();
  const hasOrganization = active !== null;
  const canManage = active !== null && hasOrgRole(active.role, "admin");
  const missingPostalAddress = active !== null && active.postalAddress === null;

  const progress: SetupProgress = useSetupProgress() ?? {
    doneCount: 1,
    isMature: false,
  };

  const {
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

  return (
    <ol
      aria-label={`Steps to your first campaign, ${doneCount} of ${SETUP_STEPS.length} done`}
      className="mt-10"
    >
      {SETUP_STEPS.map((step, index) => (
        <StepRow
          canManage={canManage}
          connectedProvider={connectedProvider}
          contactCount={contactCount}
          hasOrganization={hasOrganization}
          index={index}
          key={step.title}
          last={index === SETUP_STEPS.length - 1}
          missingPostalAddress={missingPostalAddress}
          readyDomain={readyDomain}
          state={stateOf(step, index, doneCount)}
          step={step}
          unreadyDomain={unreadyDomain}
        />
      ))}
    </ol>
  );
};
