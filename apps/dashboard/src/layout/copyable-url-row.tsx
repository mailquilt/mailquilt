import { Button, LinkButton } from "@cloudflare/kumo";
import { useId } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { ArrowSquareOutIcon, CopyIcon } from "../icons/icons.tsx";
import { Breakable } from "./breakable.tsx";

const ACTION_BUTTON_CLASS =
  "shrink-0 whitespace-nowrap max-sm:h-11 max-sm:flex-1 max-sm:justify-center pointer-coarse:h-11";

/**
 * Read-only row for public or non-secret URLs with height-matched Copy and
 * optional external Open actions. Truncates with an ellipsis by default; pass
 * `breakable` when the full URL must stay readable across lines.
 */
export const CopyableUrlRow = ({
  ariaLabelledBy,
  breakable = false,
  copyLabel,
  label,
  onCopied,
  onCopyFailed,
  openHref,
  openLabel,
  url,
}: {
  readonly ariaLabelledBy?: string | undefined;
  readonly breakable?: boolean;
  readonly copyLabel?: string;
  readonly label?: string | undefined;
  readonly onCopied: () => void;
  readonly onCopyFailed: () => void;
  readonly openHref?: string | undefined;
  readonly openLabel?: string;
  readonly url: string;
}) => {
  const tCommon = useT("common");
  const t = useT("homeAuth");
  const resolvedCopyLabel = copyLabel ?? tCommon("copy");
  const resolvedOpenLabel = openLabel ?? t("layoutCopyableOpen");
  const generatedLabelId = useId();
  const labelId = label === undefined ? undefined : generatedLabelId;
  const urlLabelledBy = ariaLabelledBy ?? labelId;

  const handleCopy = () => {
    void (async () => {
      if (navigator.clipboard === undefined) {
        onCopyFailed();

        return;
      }

      try {
        await navigator.clipboard.writeText(url);
        onCopied();
      } catch {
        onCopyFailed();
      }
    })();
  };

  const urlBoxClass = breakable
    ? "mq-inline-mono flex min-h-9 min-w-0 items-center rounded-lg bg-kumo-recessed px-3 py-1.5 text-kumo-strong ring ring-kumo-hairline sm:flex-1 pointer-coarse:min-h-11"
    : "mq-inline-mono flex h-9 min-w-0 items-center rounded-lg bg-kumo-recessed px-3 text-kumo-strong ring ring-kumo-hairline sm:flex-1 pointer-coarse:h-11";

  return (
    <div className="flex flex-col gap-1.5">
      {label === undefined ? null : (
        <span className="text-xs font-medium text-kumo-subtle" id={labelId}>
          {label}
        </span>
      )}
      <div
        aria-labelledby={urlLabelledBy}
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
        role={urlLabelledBy === undefined ? undefined : "group"}
      >
        <code className={urlBoxClass} title={breakable ? undefined : url}>
          {breakable ? (
            <span className="min-w-0">
              <Breakable value={url} />
            </span>
          ) : (
            <span className="block min-w-0 flex-1 truncate">{url}</span>
          )}
        </code>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            className={ACTION_BUTTON_CLASS}
            icon={<CopyIcon aria-hidden="true" size={16} />}
            onClick={handleCopy}
            type="button"
            variant="secondary"
          >
            {resolvedCopyLabel}
          </Button>
          {openHref === undefined ? null : (
            <LinkButton
              className={ACTION_BUTTON_CLASS}
              href={openHref}
              icon={<ArrowSquareOutIcon aria-hidden="true" size={16} />}
              rel="noopener noreferrer"
              target="_blank"
              variant="secondary"
            >
              {resolvedOpenLabel}
              <span className="sr-only">{t("layoutOpensInNewTabSr")}</span>
            </LinkButton>
          )}
        </div>
      </div>
    </div>
  );
};
