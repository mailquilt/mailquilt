import { Banner } from "@cloudflare/kumo";
import { lintAppleIntelligenceOpening } from "@repo/domain";
import { useMemo } from "react";

/**
 * Calm, non-blocking composer notice surfacing Apple Intelligence live-text
 * opening lint findings for email HTML.
 */
export const AppleLintNotice = ({
  className = "",
  html,
}: {
  readonly className?: string;
  readonly html: string;
}) => {
  const warnings = useMemo(() => lintAppleIntelligenceOpening(html), [html]);

  if (warnings.length === 0) {
    return null;
  }

  if (warnings.length === 1) {
    const [warning] = warnings;

    if (warning === undefined) {
      return null;
    }

    return (
      <output className={`block ${className}`}>
        <Banner
          description={warning.message}
          title={warning.title}
          variant="alert"
        />
      </output>
    );
  }

  return (
    <output className={`block ${className}`}>
      <Banner
        description={
          <ul className="list-disc space-y-1 pl-4 text-xs leading-snug">
            {warnings.map((warning) => (
              <li key={warning.code}>
                <strong className="font-medium">{warning.title}:</strong>{" "}
                {warning.message}
              </li>
            ))}
          </ul>
        }
        title="Apple Mail summary suggestions"
        variant="alert"
      />
    </output>
  );
};
