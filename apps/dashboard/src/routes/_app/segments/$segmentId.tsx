import { SegmentIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { SegmentDetailPage } from "../../../audience/segments/segment-builder-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const SegmentDetail = () => {
  const { active } = useOrganizations();
  const { segmentId } = Route.useParams();

  if (!active) {
    return <NeedsOrganization title="Segment" />;
  }

  const parsed = Schema.decodeUnknownOption(SegmentIdSchema)(segmentId);

  if (parsed._tag === "None") {
    return (
      <SegmentDetailPage
        key={`${active.id}:missing`}
        organization={active}
        segmentId={SegmentIdSchema.make("seg_00000000000000000000000000")}
      />
    );
  }

  return (
    <SegmentDetailPage
      key={`${active.id}:${parsed.value}`}
      organization={active}
      segmentId={parsed.value}
    />
  );
};

export const Route = createFileRoute("/_app/segments/$segmentId")({
  component: SegmentDetail,
  head: () => ({ meta: [{ title: "Segment – Mailquilt" }] }),
});
