import { Button } from "@cloudflare/kumo";
import type { OrganizationId } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { CheckIcon, CopyIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";

const COPY_RESET_MS = 2000;
const FALLBACK_FROM_EMAIL = "orders@yourdomain.com";

const buildTransactionalCurl = (
  organizationId: OrganizationId,
  fromEmail: string | undefined
) => {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const sender = fromEmail ?? FALLBACK_FROM_EMAIL;

  const body = JSON.stringify(
    {
      fromEmail: sender,
      html: "<p>Your order #1042 is confirmed.</p>",
      subject: "Order confirmed",
      to: "ada@example.com",
    },
    null,
    2
  ).replaceAll("'", "'\\''");

  return [
    `curl -X POST "${origin}/api/organizations/${organizationId}/transactional/send" \\`,
    '  -H "Authorization: Bearer mq_..." \\',
    '  -H "Content-Type: application/json" \\',
    '  -H "Idempotency-Key: order-1042-confirmation" \\',
    `  -d '${body}'`,
  ].join("\n");
};

const QuickstartLinks = () => (
  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-base">
    <Link
      className="inline-flex min-h-7 items-center font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
      search={{ tab: "api-keys" }}
      to="/settings"
    >
      Manage API keys
    </Link>
    <Link
      className="inline-flex min-h-7 items-center font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
      to="/providers"
    >
      Provider connections
    </Link>
  </div>
);

const TransactionalCurlBlock = ({
  defaultFromEmail,
  organizationId,
}: {
  readonly defaultFromEmail: string | undefined;
  readonly organizationId: OrganizationId;
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toasts = useConfirmationToast();
  const curl = buildTransactionalCurl(organizationId, defaultFromEmail);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    },
    []
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(curl);
      setCopied(true);

      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, COPY_RESET_MS);
      toasts.add({ title: "Copied cURL" });
    } catch {
      setCopied(false);
      toasts.add({
        description: "Select it and copy it from there.",
        title: "Couldn’t copy cURL",
      });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-kumo-subtle">cURL</span>
        <div className="flex items-center gap-2">
          <output className="sr-only">{copied ? "cURL copied" : ""}</output>
          <Button
            icon={
              copied ? (
                <CheckIcon
                  aria-hidden="true"
                  className="mq-copy-mark size-4"
                  key="copied"
                />
              ) : (
                <CopyIcon aria-hidden="true" className="size-4" key="copy" />
              )
            }
            onClick={() => {
              void handleCopy();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {copied ? "Copied" : "Copy cURL"}
          </Button>
        </div>
      </div>

      <pre className="overflow-x-auto rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3 font-mono text-xs leading-relaxed whitespace-pre text-kumo-strong">
        <code>{curl}</code>
      </pre>

      <p className="text-base text-kumo-subtle">
        Using a template? Pass{" "}
        <code className="mq-inline-mono rounded bg-kumo-tint px-1 py-0.5 text-kumo-strong">
          templateId
        </code>{" "}
        and{" "}
        <code className="mq-inline-mono rounded bg-kumo-tint px-1 py-0.5 text-kumo-strong">
          variables
        </code>{" "}
        instead of{" "}
        <code className="mq-inline-mono rounded bg-kumo-tint px-1 py-0.5 text-kumo-strong">
          html
        </code>
        .
      </p>
    </div>
  );
};

/**
 * Inline onboarding card shown when an Organization has not sent any
 * transactional emails yet.
 */
export const TransactionalQuickstartCard = ({
  defaultFromEmail,
  organizationId,
}: {
  readonly defaultFromEmail: string | undefined;
  readonly organizationId: OrganizationId;
}) => (
  <div className="px-6 py-5 sm:px-8 sm:py-6">
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
          Send your first transactional email
        </h2>
        <p className="text-base leading-relaxed text-kumo-subtle">
          Send password resets, receipts, and account alerts directly over HTTP.
          Each message appears here with its delivery status and provider
          response.
        </p>
      </div>

      <TransactionalCurlBlock
        defaultFromEmail={defaultFromEmail}
        organizationId={organizationId}
      />

      <div className="border-t border-kumo-hairline pt-4">
        <QuickstartLinks />
      </div>
    </div>
  </div>
);

/** Single-close dialog displaying the organization-scoped transactional API cURL quickstart. */
export const TransactionalQuickstartDialog = ({
  defaultFromEmail,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organizationId,
}: {
  readonly defaultFromEmail: string | undefined;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
}) => (
  <ActionDialog
    busy={false}
    description="Send one-to-one transactional emails from your backend with an API key."
    dismissLabel="Close"
    finalFocus={finalFocus}
    onExited={onExited}
    onOpenChange={onOpenChange}
    open={open}
    title="API quickstart"
  >
    <div className="flex flex-col gap-5">
      <TransactionalCurlBlock
        defaultFromEmail={defaultFromEmail}
        organizationId={organizationId}
      />
      <QuickstartLinks />
    </div>
  </ActionDialog>
);
