import { Banner } from "@cloudflare/kumo";
import type { Segment } from "@repo/domain";
import { Link } from "@tanstack/react-router";

import { BusyButton } from "../../layout/busy-button.tsx";
import type { useSegments } from "../audience-api.ts";

/**
 * Warns inside delete dialogs when live Segments reference the Campaign,
 * Custom Field, or Tag being deleted. Surfaces loading and fetch failures
 * honestly instead of implying nothing depends on the item.
 */
export const SegmentImpactNotice = ({
  itemNoun,
  matches,
  segmentsQuery,
}: {
  itemNoun: "campaign" | "field" | "tag";
  matches: (segment: Segment) => boolean;
  segmentsQuery: ReturnType<typeof useSegments>;
}) => {
  if (segmentsQuery.isPending) {
    return (
      <p className="text-sm text-kumo-subtle">
        Checking whether any segments reference this {itemNoun}…
      </p>
    );
  }

  if (segmentsQuery.data === undefined) {
    return (
      <Banner
        action={
          <BusyButton
            busy={segmentsQuery.isFetching}
            busyLabel="Retrying…"
            onClick={() => {
              void segmentsQuery.refetch();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </BusyButton>
        }
        className="[&>div]:flex-wrap"
        role="alert"
        title={`Couldn’t check whether any segments reference this ${itemNoun}.`}
        variant="alert"
      />
    );
  }

  const referencing = segmentsQuery.data.filter(matches);

  if (referencing.length === 0) {
    return null;
  }

  const count = referencing.length;

  return (
    <Banner
      description={
        <div className="flex flex-col gap-1.5">
          <span>Deleting this {itemNoun} affects rules in:</span>
          <ul className="list-disc space-y-0.5 pl-4">
            {referencing.map((segment) => (
              <li key={segment.id}>
                <Link
                  className="font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                  params={{ segmentId: segment.id }}
                  to="/segments/$segmentId"
                >
                  {segment.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      }
      title={`Used in ${count} ${count === 1 ? "segment" : "segments"}`}
      variant="alert"
    />
  );
};
