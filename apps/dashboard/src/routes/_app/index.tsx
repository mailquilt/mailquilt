import type { OnboardingGoal } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { HomeOverview } from "../../home/home-overview.tsx";
import { SetupSteps, useSetupProgress } from "../../home/setup-steps.tsx";
import { useInstanceStatus } from "../../instance/instance-api.ts";
import { LoadFailed } from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { useAccount } from "../../layout/session-gates.tsx";
import { usePendingInvitations } from "../../organizations/members-api.ts";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { PendingInvitationsHome } from "../../organizations/pending-invitations-section.tsx";

const firstName = (name: string) => name.trim().split(/\s+/u)[0] ?? name;

const Home = () => {
  const account = useAccount();
  const { active } = useOrganizations();
  const [justCreatedOrgId, setJustCreatedOrgId] = useState<string | null>(null);
  const justCreated = active !== null && justCreatedOrgId === active.id;
  const progress = useSetupProgress({ justCreated });
  const pendingInvitations = usePendingInvitations();
  const instanceStatus = useInstanceStatus({ enabled: active === null });
  const hosted = instanceStatus.data?.hosted === true;
  const [selectedGoal, setSelectedGoal] = useState<OnboardingGoal | null>(null);

  if (
    progress === undefined ||
    (active === null &&
      (loadingFirstTime(pendingInvitations) ||
        loadingFirstTime(instanceStatus)))
  ) {
    return <PageAreaLoading label="Loading your setup" />;
  }

  if (active === null && failedWithoutRealData(pendingInvitations)) {
    return (
      <PageFrame>
        <div className="mx-auto max-w-[40rem] pt-12">
          <LoadFailed
            description="Check your connection, then try again."
            headingLevel="h1"
            onRetry={() => {
              void pendingInvitations.refetch();
            }}
            retrying={pendingInvitations.isFetching}
            title="Mailquilt couldn’t check for pending invitations"
          />
        </div>
      </PageFrame>
    );
  }

  if (
    active === null &&
    pendingInvitations.data !== undefined &&
    pendingInvitations.data.length > 0
  ) {
    return (
      <PageFrame>
        <PendingInvitationsHome
          firstName={firstName(account.name)}
          hosted={hosted}
          invitations={pendingInvitations.data}
        />
      </PageFrame>
    );
  }

  if ((progress.doneCount >= 5 || progress.isMature) && active !== null) {
    return <HomeOverview key={active.id} organization={active} />;
  }

  return (
    <PageFrame>
      <div className="mq-setup-column mx-auto max-w-[44rem] pt-6 max-sm:pt-1">
        <p className="mb-3 text-base text-kumo-subtle max-sm:mb-1.5">
          Welcome, {firstName(account.name)}.
        </p>
        <h1 className="font-display text-display-lg font-semibold text-balance text-kumo-strong max-sm:text-3xl max-sm:leading-8.5">
          {(active ? active.onboardingGoal : selectedGoal) ===
          "transactional_api" ? (
            <>
              Your first API email{" "}
              <span className="mq-tone">in five steps</span>
            </>
          ) : (
            <>
              Your first campaign <span className="mq-tone">in five steps</span>
            </>
          )}
        </h1>
        <p className="mt-3.5 max-w-[36rem] text-base text-pretty text-(--mq-body) max-sm:mt-2">
          Complete steps in any order. What you’ll need for each step is noted
          below.
        </p>
        <SetupSteps
          hosted={hosted}
          justCreated={justCreated}
          key={active?.id ?? "none"}
          onOrganizationCreated={(created) => setJustCreatedOrgId(created.id)}
          onSelectedGoalChange={setSelectedGoal}
          selectedGoal={selectedGoal}
        />
      </div>
    </PageFrame>
  );
};

export const Route = createFileRoute("/_app/")({
  component: Home,
  head: () => ({ meta: [{ title: "Home – Mailquilt" }] }),
});
