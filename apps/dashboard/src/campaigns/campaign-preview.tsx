import { Button, Input, Select } from "@cloudflare/kumo";
import {
  ContactIdSchema,
  postalAddressLine,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  withFooterHtml,
} from "@repo/domain";
import type { CampaignId, Contact, Organization, Sender } from "@repo/domain";
import { useMemo, useState } from "react";

import { BusyButton } from "../layout/busy-button.tsx";
import {
  SAMPLE_CONTACT_VALUE,
  useContactPicker,
} from "./campaign-contact-picker.ts";
import { useCampaignPreview } from "./campaigns-api.ts";
import { EmailPreview } from "./email-preview.tsx";

const SAMPLE_EMAIL = "preview@example.com";
const ADDRESS_SLOT = "Your postal address goes here";

const DASHED_SLOT =
  "display:inline-block;padding:2px 10px;border:1.5px dashed #a1a1aa;border-radius:6px";

type Viewport = "desktop" | "mobile";

type PreviewTheme = "dark" | "light";

const appendPreviewFooter = (html: string, organization: Organization) => {
  if (organization.postalAddress === null) {
    return withFooterHtml(html, {
      addressLine: ADDRESS_SLOT,
      preferencesUrl: "#",
      unsubscribeUrl: "#",
    }).replace(
      `>${ADDRESS_SLOT}</p>`,
      `><span style="${DASHED_SLOT}">${ADDRESS_SLOT}</span></p>`
    );
  }

  return withFooterHtml(html, {
    addressLine: postalAddressLine(
      organization.name,
      organization.postalAddress
    ),
    preferencesUrl: "#",
    unsubscribeUrl: "#",
  });
};

const firstFieldHint = (contact: Contact | undefined) => {
  if (contact === undefined) {
    return;
  }

  for (const [key, value] of Object.entries(contact.fields)) {
    if (value !== null && value !== undefined && String(value).trim() !== "") {
      return `${key}: ${String(value)}`;
    }
  }
};

const SEGMENT_BASE =
  "h-full rounded-md px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus";

const segmentClass = (active: boolean) =>
  active
    ? `${SEGMENT_BASE} bg-(--mq-block-ink) text-kumo-inverse`
    : `${SEGMENT_BASE} text-kumo-subtle hover:text-kumo-strong`;

const PreviewToolbar = ({
  onTheme,
  onViewport,
  picker,
  theme,
  viewport,
}: {
  onTheme: (theme: PreviewTheme) => void;
  onViewport: (viewport: Viewport) => void;
  picker: ReturnType<typeof useContactPicker>;
  theme: PreviewTheme;
  viewport: Viewport;
}) => {
  const fieldHint = firstFieldHint(picker.selectedContact);
  const dark = theme === "dark";
  const mobile = viewport === "mobile";

  return (
    <div className="flex flex-col gap-2 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <span className="shrink-0 text-xs font-medium text-kumo-subtle">
            Preview as
          </span>
          <Select
            aria-label="Preview as"
            className="h-8 max-w-60 min-w-44 text-sm"
            onValueChange={(value) =>
              picker.selectByValue(
                value === null ? SAMPLE_CONTACT_VALUE : String(value)
              )
            }
            renderValue={() =>
              picker.selectedContact === undefined
                ? "Sample values"
                : picker.selectedContact.email
            }
            value={
              picker.selectedContact === undefined
                ? SAMPLE_CONTACT_VALUE
                : picker.selectedContact.id
            }
          >
            <Select.Option value={SAMPLE_CONTACT_VALUE}>
              Sample values
            </Select.Option>
            {picker.contacts.map((contact) => (
              <Select.Option key={contact.id} value={contact.id}>
                {contact.email}
              </Select.Option>
            ))}
          </Select>
          {picker.isPending ? (
            <span className="text-xs text-kumo-subtle">Loading contacts…</span>
          ) : null}
          {picker.isError ? (
            <span
              className="inline-flex items-center gap-2 text-xs text-kumo-danger"
              role="alert"
            >
              Couldn’t load contacts.
              <Button
                onClick={picker.handleRetry}
                size="sm"
                variant="secondary"
              >
                Try again
              </Button>
            </span>
          ) : null}
          {fieldHint === undefined ? null : (
            <span className="hidden text-xs text-kumo-subtle sm:inline">
              {fieldHint}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <fieldset className="inline-flex h-8 items-center rounded-lg border border-kumo-line bg-kumo-control p-0.5">
            <legend className="sr-only">Preview width</legend>
            <button
              aria-pressed={!mobile}
              className={segmentClass(!mobile)}
              onClick={() => onViewport("desktop")}
              type="button"
            >
              Desktop
            </button>
            <button
              aria-pressed={mobile}
              className={segmentClass(mobile)}
              onClick={() => onViewport("mobile")}
              type="button"
            >
              Mobile
            </button>
          </fieldset>

          <fieldset className="inline-flex h-8 items-center rounded-lg border border-kumo-line bg-kumo-control p-0.5">
            <legend className="sr-only">Preview theme</legend>
            <button
              aria-pressed={!dark}
              className={segmentClass(!dark)}
              onClick={() => onTheme("light")}
              type="button"
            >
              Light
            </button>
            <button
              aria-pressed={dark}
              className={segmentClass(dark)}
              onClick={() => onTheme("dark")}
              type="button"
            >
              Dark
            </button>
          </fieldset>
        </div>
      </div>

      {picker.hasMoreControls ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Filter preview contacts by email"
            className="h-8 max-w-60 text-xs max-sm:text-lg pointer-coarse:text-lg"
            onChange={(event) => picker.setSearch(event.target.value)}
            placeholder="Find contact by email…"
            type="search"
            value={picker.search}
          />
          <BusyButton
            busy={picker.isFetching}
            disabled={!picker.hasPrevious}
            onClick={picker.handlePreviousPage}
            size="sm"
            variant="secondary"
          >
            Previous
          </BusyButton>
          <BusyButton
            busy={picker.isFetching}
            disabled={!picker.hasNext}
            onClick={picker.handleNextPage}
            size="sm"
            variant="secondary"
          >
            Next
          </BusyButton>
        </div>
      ) : null}
    </div>
  );
};

const InboxHeader = ({
  from,
  subject,
}: {
  from: Pick<typeof Sender.Type, "email" | "name">;
  subject: string;
}) => {
  const email = from.email || "news@example.com";
  const hasName = from.name !== null && from.name.trim() !== "";

  return (
    <div className="mq-preview-head">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate">
          From:{" "}
          {hasName ? (
            <>
              <strong className="mq-preview-head-strong">{from.name}</strong>{" "}
              &lt;{email}&gt;
            </>
          ) : (
            <strong className="mq-preview-head-strong">{email}</strong>
          )}
        </span>
      </div>
      <p className="mq-preview-subject">
        {subject.trim() === "" ? "No subject" : subject}
      </p>
    </div>
  );
};

/**
 * Sandboxed email preview with a fused top toolbar for personalizing merge
 * tags as sample values or a Contact, toggling Desktop / Mobile (375px), and
 * toggling Light / Dark preview theme. Saved drafts on the Campaign page use
 * the server preview endpoint (`POST .../campaigns/:campaignId/preview`);
 * unsaved edits in the form render merge tags client-side for instant feedback.
 */
export const CampaignPreviewFrame = ({
  campaignId,
  className = "",
  fit = false,
  from,
  html,
  organization,
  subject,
  useServerPreview = false,
}: {
  campaignId?: CampaignId;
  className?: string;
  fit?: boolean;
  from: Pick<typeof Sender.Type, "email" | "name">;
  html: string;
  organization: Organization;
  subject: string;
  useServerPreview?: boolean;
}) => {
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [theme, setTheme] = useState<PreviewTheme>("light");

  const picker = useContactPicker(organization.id);
  const chosenContact = picker.selectedContact;

  const serverEnabled = useServerPreview && campaignId !== undefined;

  const previewRequest = useMemo(
    () =>
      chosenContact === undefined
        ? {}
        : { contactId: ContactIdSchema.make(chosenContact.id) },
    [chosenContact]
  );

  const serverPreview = useCampaignPreview(
    organization.id,
    campaignId,
    previewRequest,
    serverEnabled
  );

  const clientContext = useMemo(
    () =>
      chosenContact === undefined
        ? { email: SAMPLE_EMAIL }
        : { email: chosenContact.email, fields: chosenContact.fields },
    [chosenContact]
  );

  const clientSubject = useMemo(
    () => renderMergeTagsSubject(subject, clientContext),
    [clientContext, subject]
  );

  const clientHtml = useMemo(
    () =>
      appendPreviewFooter(
        renderMergeTagsHtml(html, clientContext),
        organization
      ),
    [clientContext, html, organization]
  );

  const hasCurrentServerPreview =
    serverEnabled &&
    serverPreview.data !== undefined &&
    !serverPreview.isPlaceholderData;

  const renderedSubject = hasCurrentServerPreview
    ? serverPreview.data.subject
    : clientSubject;

  const renderedHtml = hasCurrentServerPreview
    ? serverPreview.data.html
    : clientHtml;

  return (
    <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
      <PreviewToolbar
        onTheme={setTheme}
        onViewport={setViewport}
        picker={picker}
        theme={theme}
        viewport={viewport}
      />

      <div className="bg-kumo-recessed p-4 sm:p-6">
        <div
          className="mq-preview-card"
          data-preview-theme={theme}
          data-preview-viewport={viewport}
        >
          <InboxHeader from={from} subject={renderedSubject} />
          <EmailPreview
            bare
            className={className}
            dark={theme === "dark"}
            fit={fit}
            html={renderedHtml}
          />
        </div>
      </div>
    </div>
  );
};
