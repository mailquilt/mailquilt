import { Select } from "@cloudflare/kumo";
import {
  ContactIdSchema,
  postalAddressLine,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  withFooterHtml,
} from "@repo/domain";
import type { CampaignId, Contact, Organization, Sender } from "@repo/domain";
import { useMemo, useState } from "react";

import { useContactPage } from "../audience/audience-api.ts";
import { useCampaignPreview } from "./campaigns-api.ts";
import { EmailPreview } from "./email-preview.tsx";

const SAMPLE_VALUE = "__sample__";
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
  chosenContact,
  contacts,
  onSelectContact,
  onTheme,
  onViewport,
  theme,
  viewport,
}: {
  chosenContact: Contact | undefined;
  contacts: readonly Contact[];
  onSelectContact: (value: string) => void;
  onTheme: (theme: PreviewTheme) => void;
  onViewport: (viewport: Viewport) => void;
  theme: PreviewTheme;
  viewport: Viewport;
}) => {
  const fieldHint = firstFieldHint(chosenContact);
  const dark = theme === "dark";
  const mobile = viewport === "mobile";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <span className="shrink-0 text-xs font-medium text-kumo-subtle">
          Preview as
        </span>
        <Select
          aria-label="Preview as"
          className="h-8 max-w-60 min-w-44 text-sm"
          onValueChange={(value) =>
            onSelectContact(value === null ? SAMPLE_VALUE : String(value))
          }
          renderValue={() =>
            chosenContact === undefined ? "Sample values" : chosenContact.email
          }
          value={chosenContact === undefined ? SAMPLE_VALUE : chosenContact.id}
        >
          <Select.Option value={SAMPLE_VALUE}>Sample values</Select.Option>
          {contacts.map((contact) => (
            <Select.Option key={contact.id} value={contact.id}>
              {contact.email}
            </Select.Option>
          ))}
        </Select>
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
  const hasName = from.name !== undefined && from.name.trim() !== "";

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
  from: { readonly email: string; readonly name?: string };
  html: string;
  organization: Organization;
  subject: string;
  useServerPreview?: boolean;
}) => {
  const [selected, setSelected] = useState<string>(SAMPLE_VALUE);
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [theme, setTheme] = useState<PreviewTheme>("light");

  const contactsQuery = useContactPage(organization.id, {});
  const contacts = contactsQuery.data?.contacts ?? [];

  const chosenContact =
    selected === SAMPLE_VALUE
      ? undefined
      : contacts.find((contact) => contact.id === selected);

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

  const renderedSubject =
    serverEnabled && serverPreview.data !== undefined
      ? serverPreview.data.subject
      : clientSubject;

  const renderedHtml =
    serverEnabled && serverPreview.data !== undefined
      ? serverPreview.data.html
      : clientHtml;

  return (
    <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
      <PreviewToolbar
        chosenContact={chosenContact}
        contacts={contacts}
        onSelectContact={setSelected}
        onTheme={setTheme}
        onViewport={setViewport}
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
