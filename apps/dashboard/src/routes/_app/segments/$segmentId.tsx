import { SegmentIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { SegmentDetailPage } from "../../../audience/segments/segment-builder-page.tsx";
import { Redirect } from "../../../layout/redirect.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const isSegmentId = Schema.is(SegmentIdSchema);

const SegmentDetail = () => {
  const { active } = useOrganizations();
  const { segmentId } = Route.useParams();

  if (!isSegmentId(segmentId)) {
    return <Redirect replace to="/segments" />;
  }

  if (!active) {
    return <NeedsOrganization title="Segment" />;
  }

  return (
    <SegmentDetailPage
      key={`${active.id}:${segmentId}`}
      organization={active}
      segmentId={segmentId}
    />
  );
};

export const Route = createFileRoute("/_app/segments/$segmentId")({
  component: SegmentDetail,
  head: () => ({ meta: [{ title: "Segment – Mailquilt" }] }),
});
