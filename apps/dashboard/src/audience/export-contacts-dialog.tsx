import { Banner } from "@cloudflare/kumo";
import type { ContactField, List, Organization } from "@repo/domain";
import { Option, Schema } from "effect";
import { useId, useState } from "react";

import { notifySignInRequired } from "../auth/auth-client.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import type { ContactSearch } from "./contact-search.ts";
import { formatCount } from "./format.ts";
import { STATUS_LABELS } from "./subscription-status.tsx";

const FILENAME_PATTERN = /filename="?(?<filename>[^";\n]+)"?/iu;

const TaggedErrorBody = Schema.Struct({
  _tag: Schema.String,
});

const buildExportUrl = (organizationId: string, search: ContactSearch) => {
  const params = new URLSearchParams();

  if (search.listId !== undefined) {
    params.set("list", search.listId);

    if (search.status !== undefined) {
      params.set("status", search.status);
    }
  }

  if (search.search !== undefined) {
    params.set("search", search.search);
  }

  if (search.fieldKey !== undefined) {
    params.set("fieldKey", search.fieldKey);

    if (search.fieldOp !== undefined) {
      params.set("fieldOp", search.fieldOp);
    }

    if (search.fieldValue !== undefined) {
      params.set("fieldValue", search.fieldValue);
    }
  }

  const query = params.toString();
  const base = `/api/organizations/${encodeURIComponent(organizationId)}/contacts/export`;

  return query === "" ? base : `${base}?${query}`;
};

const describeFilters = ({
  customFields,
  list,
  search,
}: {
  customFields: readonly ContactField[];
  list: List | undefined;
  search: ContactSearch;
}) => {
  const parts: string[] = [];

  if (list !== undefined) {
    parts.push(`List: ${list.name}`);

    if (search.status !== undefined) {
      parts.push(`Status: ${STATUS_LABELS[search.status]}`);
    }
  }

  if (search.search !== undefined) {
    parts.push(`Email contains “${search.search}”`);
  }

  if (search.fieldKey !== undefined) {
    const fieldName =
      customFields.find((item) => item.key === search.fieldKey)?.name ??
      search.fieldKey;

    const op = search.fieldOp ?? "eq";

    if (op === "exists") {
      parts.push(`${fieldName} is set`);
    } else {
      parts.push(`${fieldName} ${op === "eq" ? "=" : op} ${search.fieldValue}`);
    }
  }

  return parts;
};

type ExportError =
  | { readonly kind: "recent-sign-in" }
  | { readonly kind: "other"; readonly message: string };

const parseErrorTag = async (response: Response) => {
  const body: unknown = await response.json().catch(() => null);
  const parsed = Schema.decodeUnknownOption(TaggedErrorBody)(body);

  return Option.isSome(parsed) ? parsed.value._tag : undefined;
};

const triggerDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

/**
 * Exports the Contacts matching the current filters as a formula-safe CSV.
 * Explains the recent sign-in requirement and audit notification, and handles
 * `403 RecentSignInRequired` clearly.
 */
export const ExportContactsDialog = ({
  count,
  customFields,
  finalFocus,
  list,
  onExited,
  onOpenChange,
  open,
  organization,
  search,
  stale = false,
}: {
  count: number;
  customFields: readonly ContactField[];
  finalFocus?: React.RefObject<HTMLElement | null>;
  list: List | undefined;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  search: ContactSearch;
  stale?: boolean;
}) => {
  const formId = useId();
  const toasts = useConfirmationToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ExportError | undefined>();

  const filterSummary = describeFilters({ customFields, list, search });
  const countText = `${formatCount(count)} ${count === 1 ? "contact" : "contacts"}`;

  const description =
    filterSummary.length === 0
      ? `Exports all ${countText} in ${organization.name} in a spreadsheet-safe CSV.`
      : `Exports the ${countText} matching your current filters (${filterSummary.join(", ")}) in a spreadsheet-safe CSV.`;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (busy || stale) {
      return;
    }

    setBusy(true);
    setError(undefined);

    try {
      const response = await fetch(buildExportUrl(organization.id, search), {
        credentials: "include",
      });

      if (!response.ok) {
        const tag = await parseErrorTag(response);

        if (response.status === 401 || tag === "SignInRequired") {
          notifySignInRequired();
          setError({
            kind: "other",
            message:
              "You’ve been signed out. Sign in again to export contacts.",
          });
          setBusy(false);

          return;
        }

        setError(
          response.status === 403 && tag === "RecentSignInRequired"
            ? { kind: "recent-sign-in" }
            : {
                kind: "other",
                message:
                  "Mailquilt couldn’t export these contacts. Check your connection, then try again.",
              }
        );
        setBusy(false);

        return;
      }

      const disposition = response.headers.get("content-disposition") ?? "";

      const filename =
        FILENAME_PATTERN.exec(disposition)?.groups?.filename ?? "contacts.csv";

      const blob = await response.blob();
      triggerDownload(blob, filename);
      setBusy(false);
      onOpenChange(false);
      toasts.add({ title: `Exported ${countText}` });
    } catch {
      setError({
        kind: "other",
        message:
          "Mailquilt couldn’t reach its server. Check your connection, then try again.",
      });
      setBusy(false);
    }
  };

  return (
    <ActionDialog
      actionLabel="Download CSV"
      busy={busy || stale}
      description={description}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Export contacts to CSV"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <Banner
          description="Exports require a sign-in within the last 10 minutes, are recorded in the security log, and notify Organization owners by email."
          title="Security notice"
          variant="default"
        />
        {error?.kind === "recent-sign-in" ? (
          <Banner
            description="For your organization’s security, exporting contacts requires a sign-in within the last 10 minutes. Sign out and sign back in, then try again."
            role="alert"
            title="Recent sign-in required"
            variant="error"
          />
        ) : null}
        {error?.kind === "other" ? (
          <Banner role="alert" title={error.message} variant="error" />
        ) : null}
      </form>
    </ActionDialog>
  );
};
