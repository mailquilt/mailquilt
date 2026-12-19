/** Sample preview of how tracked links read for a Tracking Domain hostname. */
export const TrackedLinkPreview = ({
  trackingDomain,
}: {
  readonly trackingDomain: string;
}) => {
  const cleaned = trackingDomain.trim().toLowerCase();

  return (
    <figure className="m-0 flex flex-col gap-1.5">
      <figcaption className="text-xs font-medium text-kumo-subtle">
        How tracked links read
      </figcaption>
      {cleaned === "" ? (
        <div className="flex justify-center rounded-lg bg-kumo-recessed px-3.5 py-2.5 text-sm text-kumo-subtle">
          <span className="rounded-md border border-dashed border-(--mq-logo-slot) px-2.5 py-0.5">
            Your tracking domain goes here
          </span>
        </div>
      ) : (
        <div className="rounded-lg bg-kumo-recessed px-3.5 py-2.5 font-mono text-xs break-all text-kumo-strong">
          https://{cleaned}/t/c?token=…
        </div>
      )}
    </figure>
  );
};
