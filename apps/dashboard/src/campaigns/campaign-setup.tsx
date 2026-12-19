import { LinkButton } from "@cloudflare/kumo";
import type { List, ProviderConnection, Role, Segment } from "@repo/domain";

import { PlusIcon } from "../icons/icons.tsx";
import { EmptyState } from "../layout/empty-state.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import { hasOrgRole } from "../organizations/roles.ts";

const EMPTY_SEGMENTS: readonly Segment[] = [];

const ConnectButton = () => (
  <LinkButton href="/providers/new" icon={PlusIcon} variant="primary">
    Connect provider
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
  segments = EMPTY_SEGMENTS,
}: {
  connections: readonly ProviderConnection[];
  lists: readonly List[];
  role?: Role;
  segments?: readonly Segment[];
}) => {
  const { active } = useOrganizations();
  const effectiveRole = role ?? active?.role;

  const canManage =
    effectiveRole !== undefined && hasOrgRole(effectiveRole, "admin");

  const noConnection = connections.length === 0;
  const noAudience = lists.length === 0 && segments.length === 0;

  if (noConnection && noAudience) {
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
            ? "Campaigns go out through your own provider. Connect a provider, then come back to write your first campaign."
            : "Campaigns go out through your organization’s provider. Ask an organization admin or owner to connect one, then come back to write your first campaign."
        }
        title={
          canManage ? "Connect a provider first" : "A provider is needed first"
        }
      />
    );
  }

  if (noAudience) {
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

/** Whether there's a Provider Connection and at least one List or Segment to write a Campaign with. */
export const isReadyToWrite = (
  connections: readonly ProviderConnection[],
  lists: readonly List[],
  segments: readonly Segment[] = []
) => connections.length > 0 && (lists.length > 0 || segments.length > 0);
