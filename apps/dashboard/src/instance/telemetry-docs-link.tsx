import { ArrowSquareOutIcon } from "../icons/icons.tsx";

const TELEMETRY_DOCS_URL =
  "https://github.com/mailquilt/mailquilt/blob/main/docs/telemetry.md";

/** External link to Mailquilt's public telemetry documentation. */
export const TelemetryDocsLink = () => (
  <a
    className="inline-flex min-h-6 items-center gap-1 font-medium text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
    href={TELEMETRY_DOCS_URL}
    rel="noopener noreferrer"
    target="_blank"
  >
    What’s collected
    <ArrowSquareOutIcon aria-hidden="true" className="size-3.5 shrink-0" />
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);
