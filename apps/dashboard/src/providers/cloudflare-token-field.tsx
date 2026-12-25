import { InputGroup } from "@cloudflare/kumo";
import { CloudflareDnsApiToken } from "@repo/domain";
import { Schema } from "effect";

import type { SquareChipTone } from "../brand/quilt-block.tsx";
import { ArrowSquareOutIcon, EyeIcon, EyeSlashIcon } from "../icons/icons.tsx";
import { cloudflareDnsTokenTemplateUrl } from "./cloudflare-links.ts";

/** Badge copy and tone for each planned Cloudflare DNS action. */
export const CLOUDFLARE_ACTION_BADGE = {
  "already-present": { label: "Already set", tone: "default" },
  create: { label: "Create (DNS only)", tone: "strong" },
  "skip-existing-conflict": { label: "Skip", tone: "warn" },
} as const satisfies Record<
  string,
  { readonly label: string; readonly tone: SquareChipTone }
>;

const validateCloudflareTokenStandard = Schema.toStandardSchemaV1(
  CloudflareDnsApiToken
)["~standard"].validate;

/** Validates a one-time Cloudflare API token using the domain schema. */
export const validateCloudflareApiToken = (token: string) => {
  if (token.trim() === "") {
    return {
      message: "Paste a one-time Cloudflare API token.",
      ok: false as const,
    };
  }

  const validated = validateCloudflareTokenStandard(token);

  if ("value" in validated) {
    return { ok: true as const, value: validated.value };
  }

  return {
    message:
      "issues" in validated
        ? (validated.issues?.[0]?.message ??
          "Paste a one-time Cloudflare API token.")
        : "Paste a one-time Cloudflare API token.",
    ok: false as const,
  };
};

/**
 * Shared one-time Cloudflare API token link and password-masked input with a
 * consistent `aria-pressed` visibility toggle used by both DNS dialogs.
 */
export const CloudflareTokenField = ({
  disabled,
  domain,
  error,
  id,
  inputRef,
  onChange,
  onToggleVisible,
  submitCount,
  value,
  visible,
}: {
  readonly disabled: boolean;
  readonly domain: string;
  readonly error: string | undefined;
  readonly id: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
  readonly onToggleVisible: () => void;
  readonly submitCount: number;
  readonly value: string;
  readonly visible: boolean;
}) => (
  <>
    <div className="flex flex-col gap-2">
      <a
        className="inline-flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-strong underline decoration-kumo-line underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        href={cloudflareDnsTokenTemplateUrl(domain)}
        rel="noopener noreferrer"
        target="_blank"
      >
        Create one-time token in Cloudflare
        <ArrowSquareOutIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <p className="text-sm text-pretty text-kumo-subtle">
        Pre-selects Zone Read and DNS Edit. You can revoke it in Cloudflare
        right after this step.
      </p>
    </div>

    <InputGroup
      className="w-full max-sm:h-11 pointer-coarse:h-11"
      disabled={disabled}
      error={
        error === undefined
          ? undefined
          : {
              match: true,
              message: (
                <span key={submitCount} role="alert">
                  {error}
                </span>
              ),
            }
      }
      label="One-time Cloudflare API token"
      size="base"
    >
      <InputGroup.Input
        autoComplete="off"
        className="max-sm:text-lg pointer-coarse:text-lg"
        id={id}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Paste token"
        ref={inputRef}
        type={visible ? "text" : "password"}
        value={value}
      />
      <InputGroup.Addon align="end">
        <InputGroup.Button
          aria-label="Show token"
          aria-pressed={visible}
          disabled={disabled}
          onClick={onToggleVisible}
          variant="ghost"
        >
          {visible ? (
            <EyeSlashIcon aria-hidden="true" className="size-4" />
          ) : (
            <EyeIcon aria-hidden="true" className="size-4" />
          )}
        </InputGroup.Button>
      </InputGroup.Addon>
    </InputGroup>
  </>
);
