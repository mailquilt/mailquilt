import { LinkButton } from "@cloudflare/kumo";
import type { List, ProviderConnection, Role } from "@repo/domain";

import { PlusIcon } from "../icons/icons.tsx";
import { EmptyState } from "../layout/empty-state.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import { hasOrgRole } from "../organizations/roles.ts";

const ConnectButton = () => (
  <LinkButton href="/providers/new" icon={PlusIcon} variant="primary">
    Connect SMTP server
  </LinkButton>
);

/**
 * What's missing before a Campaign can be written: a Provider Connection to
 * send it through, a List to send it to, or both, with where to get each.
 * Nothing when both are there.
 */
export const CampaignSetupNeeded = ({
  connections,
  lists,
  role,
}: {
  connections: readonly ProviderConnection[];
  lists: readonly List[];
  role?: Role;
}) => {
  const { active } = useOrganizations();
  const effectiveRole = role ?? active?.role;

  const canManage =
    effectiveRole !== undefined && hasOrgRole(effectiveRole, "admin");

  const noConnection = connections.length === 0;
  const noList = lists.length === 0;

  if (noConnection && noList) {
    return (
      <EmptyState
        actions={
          canManage ? (
            <>
              <ConnectButton />
              <LinkButton href="/lists" variant="secondary">
                Go to Lists
              </LinkButton>
            </>
          ) : (
            <LinkButton href="/lists" variant="primary">
              Go to Lists
            </LinkButton>
          )
        }
        description={
          canManage
            ? "Connect a provider and make a list, then come back to write it."
            : "Ask an organization admin or owner to connect a provider, and make a list, then come back to write it."
        }
        title="Two things before your first campaign"
      />
    );
  }

  if (noConnection) {
    return (
      <EmptyState
        actions={canManage ? <ConnectButton /> : undefined}
        description={
          canManage
            ? "Campaigns go out through your own provider. Connect an SMTP server, then come back to write your first campaign."
            : "Campaigns go out through your organization’s provider. Ask an organization admin or owner to connect one, then come back to write your first campaign."
        }
        title={
          canManage ? "Connect a provider first" : "A provider is needed first"
        }
      />
    );
  }

  if (noList) {
    return (
      <EmptyState
        actions={
          <LinkButton href="/lists" variant="primary">
            Go to Lists
          </LinkButton>
        }
        description="A campaign goes to the contacts subscribed to one list. Make one and add contacts to it, then come back."
        title="Make a list first"
      />
    );
  }

  return null;
};

/** Whether there's a Provider Connection and a List to write a Campaign with. */
export const isReadyToWrite = (
  connections: readonly ProviderConnection[],
  lists: readonly List[]
) => connections.length > 0 && lists.length > 0;
