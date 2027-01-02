import { LinkButton } from "@cloudflare/kumo";
import type { List, Segment } from "@repo/domain";

import { useT } from "../i18n/i18n-context.tsx";
import { EmptyState } from "../layout/empty-state.tsx";

const EMPTY_SEGMENTS: readonly Segment[] = [];

/**
 * What's missing before a Campaign draft can be written: at least one List or
 * Segment to send it to. Providers can be connected before or after drafting.
 */
export const CampaignSetupNeeded = ({
  lists,
  segments = EMPTY_SEGMENTS,
}: {
  lists: readonly List[];
  segments?: readonly Segment[];
}) => {
  const tSending = useT("sending");

  if (lists.length === 0 && segments.length === 0) {
    return (
      <EmptyState
        actions={
          <LinkButton href="/lists" variant="primary">
            {tSending("campaignsActionGoToLists")}
          </LinkButton>
        }
        description={tSending("campaignsSetupMakeListDescription")}
        title={tSending("campaignsSetupMakeListTitle")}
      />
    );
  }

  return null;
};

/** Whether there is at least one List or Segment to write a Campaign draft with. */
export const isReadyToWrite = (
  lists: readonly List[],
  segments: readonly Segment[] = []
) => lists.length > 0 || segments.length > 0;
