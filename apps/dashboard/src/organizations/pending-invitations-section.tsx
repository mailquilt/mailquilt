import type { InvitationId, PendingInvitation } from "@repo/domain";
import { DateTime } from "effect";
import { useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { BusyButton } from "../layout/busy-button.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { CreateOrganizationForm } from "./create-organization-form.tsx";
import { useAcceptPendingInvitation } from "./members-api.ts";
import { NewPatchSlot, OrganizationPatch } from "./organization-patch.tsx";
import { useCreateOrganization, useOrganizations } from "./organizations.tsx";

const ROLE_LABEL_KEYS = {
  admin: "roleAdmin",
  member: "roleMember",
  owner: "roleOwner",
} as const;

const formatExpiry = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    DateTime.toDateUtc(dt)
  );

const pendingAcceptErrorMessage = (
  error: Error,
  t: NamespaceTranslator<"settings">
) =>
  matchApiError(error, {
    fallback: t("pendingInvitesErrorFallback"),
    overrides: {
      InvitationNotFound: t("pendingInvitesErrorExpired"),
      MemberAlreadyExists: t("pendingInvitesErrorAlreadyMember"),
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
  hosted = false,
  invitations,
}: {
  readonly firstName: string;
  readonly hosted?: boolean;
  readonly invitations: readonly PendingInvitation[];
}) => {
  const t = useT("settings");
  const { switchTo } = useOrganizations();
  const accept = useAcceptPendingInvitation();
  const create = useCreateOrganization();
  const toasts = useConfirmationToast();
  const acceptProblem = useProblemToast("pending-invitation-accept-home");
  const [acceptingId, setAcceptingId] = useState<InvitationId | null>(null);

  const count = invitations.length;

  return (
    <div className="mx-auto max-w-[40rem] pt-6 max-sm:pt-1">
      <p className="mb-3 text-base text-kumo-subtle">
        {t("pendingInvitesWelcome", { firstName })}
      </p>
      <h1 className="font-display text-display-lg font-semibold text-balance text-kumo-strong max-sm:text-3xl max-sm:leading-8.5">
        {count === 1
          ? t("pendingInvitesHeadingOnePrefix")
          : t("pendingInvitesHeadingManyPrefix", { count })}
        <span className="mq-tone">{t("pendingInvitesHeadingTone")}</span>
      </h1>
      <p className="mt-3.5 max-w-[36rem] text-base text-pretty text-(--mq-body)">
        {t("pendingInvitesSubtitle")}
      </p>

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
                    {t("pendingInvitesRoleExpires", {
                      date: formatExpiry(invitation.expiresAt),
                      role: t(ROLE_LABEL_KEYS[invitation.role]),
                    })}
                  </p>
                </div>
              </div>
              <BusyButton
                aria-label={t("pendingInvitesAcceptAria", {
                  organization: invitation.organizationName,
                })}
                busy={isThisPending}
                busyLabel={t("pendingInvitesJoining")}
                className="w-full shrink-0 justify-center max-sm:h-11 sm:w-auto"
                disabled={accept.isPending && !isThisPending}
                onClick={() => {
                  if (accept.isPending) {
                    return;
                  }

                  setAcceptingId(invitation.id);
                  acceptProblem.clear();
                  accept.mutate(invitation.id, {
                    onError: (error) => {
                      acceptProblem.show({
                        description: pendingAcceptErrorMessage(error, t),
                        title: t("pendingInvitesJoinErrorTitle", {
                          organization: invitation.organizationName,
                        }),
                      });
                    },
                    onSettled: () => setAcceptingId(null),
                    onSuccess: (joined) => {
                      acceptProblem.clear();
                      switchTo(joined.id);
                      focusMain();
                      toasts.add({
                        title: t("pendingInvitesJoinedToast", {
                          organization: joined.name,
                        }),
                      });
                    },
                  });
                }}
                type="button"
                variant="primary"
              >
                {t("pendingInvitesAcceptAction")}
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
              {t("pendingInvitesCreateHeading")}
            </h2>
            <p className="mt-1 text-sm text-kumo-subtle">
              {t("pendingInvitesCreateSubtitle")}
            </p>
          </div>
        </div>
        <div className="mt-4 max-w-120">
          <CreateOrganizationForm
            create={create}
            hosted={hosted}
            layout="step"
            onCreated={focusMain}
            submitVariant="secondary"
          />
        </div>
      </section>
    </div>
  );
};
