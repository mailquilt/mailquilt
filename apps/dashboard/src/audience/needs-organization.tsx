import { LinkButton } from "@cloudflare/kumo";

import { EmptyState } from "../layout/empty-state.tsx";

/** In place of an organization page before the person has an Organization. */
export const NeedsOrganization = ({
  description = "Contacts and lists belong to an organization. Name yours on Home first.",
  title,
}: {
  description?: string;
  title: string;
}) => (
  <div className="mq-page-body flex min-h-full flex-1 flex-col items-center justify-center pt-8 pb-20">
    <EmptyState
      actions={
        <LinkButton href="/" variant="primary">
          Go to Home
        </LinkButton>
      }
      description={description}
      headingLevel="h1"
      icon="slot"
      title={title}
    />
  </div>
);
