import { Banner } from "@cloudflare/kumo";
import type { InvitationId, PendingInvitation } from "@repo/domain";
import { DateTime } from "effect";
import { useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { WarningCircleIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { CreateOrganizationForm } from "./create-organization-form.tsx";
import { useAcceptPendingInvitation } from "./members-api.ts";
import { NewPatchSlot, OrganizationPatch } from "./organization-patch.tsx";
import { useCreateOrganization, useOrganizations } from "./organizations.tsx";
import { ROLE_LABELS } from "./roles.tsx";

const formatExpiry = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    DateTime.toDateUtc(dt)
  );

const pendingAcceptErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t accept this invitation. Check your connection, then try again.",
    overrides: {
      InvitationNotFound: "This invitation has expired or been revoked.",
      MemberAlreadyExists: "You’re already a member of this organization.",
    },
  });

const focusMain = () => {
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>("#main")?.focus({ preventScroll: true })
  );
};

/**
 * Shown on Home when a signed-in user belongs to no Organization yet but has
 * one or more pending invitations for their verified email. Lets them accept
 * in one click without hunting back through their inbox, or create their own
 * Organization below.
 */
export const PendingInvitationsHome = ({
  firstName,
  invitations,
}: {
  readonly firstName: string;
  readonly invitations: readonly PendingInvitation[];
}) => {
  const { switchTo } = useOrganizations();
  const accept = useAcceptPendingInvitation();
  const create = useCreateOrganization();
  const toasts = useConfirmationToast();
  const [acceptingId, setAcceptingId] = useState<InvitationId | null>(null);

  const [failedOrganizationName, setFailedOrganizationName] = useState<
    string | null
  >(null);

  const count = invitations.length;

  return (
    <div className="mx-auto max-w-[40rem] pt-6 max-sm:pt-1">
      <p className="mb-3 text-base text-kumo-subtle">Welcome, {firstName}.</p>
      <h1 className="font-display text-display-lg font-semibold text-balance text-kumo-strong max-sm:text-3xl max-sm:leading-8.5">
        {count === 1
          ? "You have an invitation "
          : `You have ${count} invitations `}
        <span className="mq-tone">waiting</span>
      </h1>
      <p className="mt-3.5 max-w-[36rem] text-base text-pretty text-(--mq-body)">
        Accept to join right away, or create your own organization below.
      </p>

      {accept.isError ? (
        <div className="mt-5">
          <Banner
            description={
              failedOrganizationName
                ? pendingAcceptErrorMessage(accept.error)
                : undefined
            }
            icon={<WarningCircleIcon />}
            role="alert"
            title={
              failedOrganizationName
                ? `Couldn’t join ${failedOrganizationName}`
                : pendingAcceptErrorMessage(accept.error)
            }
            variant="error"
          />
        </div>
      ) : null}

      <ul className="mt-6 divide-y divide-kumo-hairline overflow-hidden rounded-xl border border-kumo-hairline bg-kumo-base">
        {invitations.map((invitation) => {
          const isThisPending =
            accept.isPending && acceptingId === invitation.id;

          return (
            <li
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              key={invitation.id}
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-lh shrink-0 items-center">
                  <OrganizationPatch
                    className="size-6"
                    organizationId={invitation.organizationId}
                  />
                </span>
                <div className="min-w-0">
                  <p className="text-base font-medium break-words text-kumo-strong">
                    {invitation.organizationName}
                  </p>
                  <p className="text-sm text-kumo-subtle">
                    {ROLE_LABELS[invitation.role]}, expires{" "}
                    {formatExpiry(invitation.expiresAt)}
                  </p>
                </div>
              </div>
              <BusyButton
                aria-label={`Accept invitation to ${invitation.organizationName}`}
                busy={isThisPending}
                busyLabel="Joining…"
                className="w-full shrink-0 justify-center max-sm:h-11 sm:w-auto"
                disabled={accept.isPending && !isThisPending}
                onClick={() => {
                  if (accept.isPending) {
                    return;
                  }

                  setAcceptingId(invitation.id);
                  setFailedOrganizationName(null);
                  accept.mutate(invitation.id, {
                    onError: () => {
                      setFailedOrganizationName(invitation.organizationName);
                    },
                    onSettled: () => setAcceptingId(null),
                    onSuccess: (joined) => {
                      switchTo(joined.id);
                      focusMain();
                      toasts.add({ title: `Joined ${joined.name}` });
                    },
                  });
                }}
                type="button"
                variant="primary"
              >
                Accept invitation
              </BusyButton>
            </li>
          );
        })}
      </ul>

      <section className="mt-8 border-t border-kumo-hairline pt-7">
        <div className="flex items-start gap-3">
          <span className="flex h-lh shrink-0 items-center">
            <NewPatchSlot className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-kumo-strong">
              Or create your own organization
            </h2>
            <p className="mt-1 text-sm text-kumo-subtle">
              It holds one brand’s contacts, campaigns and sending settings.
            </p>
          </div>
        </div>
        <div className="mt-4 max-w-120">
          <CreateOrganizationForm
            create={create}
            layout="step"
            onCreated={focusMain}
            submitVariant="secondary"
          />
        </div>
      </section>
    </div>
  );
};
