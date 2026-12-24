import { Banner } from "@cloudflare/kumo";
import type { ContactField, List, Organization, Tag } from "@repo/domain";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import {
  isApiErrorTag,
  matchApiError,
  recentSignInMessage,
} from "../../api-errors.ts";
import { notifySignInRequired } from "../../auth/auth-client.ts";
import { RecentSignInErrorBanner } from "../../auth/recent-sign-in-notice.tsx";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { formatCappedCount } from "../format.ts";
import { STATUS_LABELS } from "../subscription-status.tsx";
import type { ContactSearch } from "./contact-search.ts";

const FILENAME_PATTERN = /filename="?(?<filename>[^";\n]+)"?/iu;

const TaggedErrorBody = Schema.Struct({
  _tag: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  retryAfterSeconds: Schema.optionalKey(Schema.Number),
});

const buildExportUrl = (organizationId: string, search: ContactSearch) => {
  const params = new URLSearchParams();

  if (search.listId !== undefined) {
    params.set("list", search.listId);

    if (search.status !== undefined) {
      params.set("status", search.status);
    }
  }

  if (search.tagId !== undefined) {
    params.set("tagId", search.tagId);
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
  tag,
}: {
  customFields: readonly ContactField[];
  list: List | undefined;
  search: ContactSearch;
  tag: Tag | undefined;
}) => {
  const parts: string[] = [];

  if (list !== undefined) {
    parts.push(`List: ${list.name}`);

    if (search.status !== undefined) {
      parts.push(`Status: ${STATUS_LABELS[search.status]}`);
    }
  }

  if (tag !== undefined) {
    parts.push(`Tag: ${tag.name}`);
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
  | { readonly kind: "recent-sign-in"; readonly message: string }
  | { readonly kind: "other"; readonly message: string };

const parseTaggedError = async (response: Response) => {
  const body: unknown = await response.json().catch(() => null);
  const parsed = Schema.decodeUnknownOption(TaggedErrorBody)(body);

  if (Option.isNone(parsed)) {
    return;
  }

  return Object.assign(new Error(parsed.value._tag), parsed.value);
};

const exportFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t export these contacts. Check your connection, then try again.",
    overrides: {
      ContactFieldNotFound:
        "That custom field no longer exists. Clear the field filter and try again.",
      InsufficientScope:
        "You don’t have permission to export contacts from this organization.",
      InvalidContactFieldValue: (failure) =>
        Predicate.hasProperty(failure, "detail") &&
        Predicate.isString(failure.detail) &&
        failure.detail.trim() !== ""
          ? failure.detail.trim()
          : "That custom field filter isn’t valid. Clear the filter and try again.",
      ListNotFound:
        "That list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
      RecentSignInRequired: () => recentSignInMessage("Exporting contacts"),
      SignInRequired:
        "You’ve been signed out. Sign in again to export contacts.",
      TagNotFound:
        "That tag no longer exists. Clear the tag filter and try again.",
    },
  });

const exportErrorFromResponse = async (response: Response) => {
  const parsed = await parseTaggedError(response);

  const apiError =
    parsed ??
    (response.status === 401
      ? Object.assign(new Error("SignInRequired"), {
          _tag: "SignInRequired",
        })
      : new Error(`Export failed with HTTP ${response.status}`));

  if (response.status === 401 || isApiErrorTag(apiError, "SignInRequired")) {
    notifySignInRequired();
  }

  const message = exportFailureMessage(apiError);

  return response.status === 403 &&
    isApiErrorTag(apiError, "RecentSignInRequired")
    ? ({ kind: "recent-sign-in", message } satisfies ExportError)
    : ({ kind: "other", message } satisfies ExportError);
};

const downloadExport = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { credentials: "include", signal });

  if (!response.ok) {
    return {
      error: await exportErrorFromResponse(response),
      ok: false as const,
    };
  }

  const disposition = response.headers.get("content-disposition") ?? "";

  const filename =
    FILENAME_PATTERN.exec(disposition)?.groups?.filename ?? "contacts.csv";

  return { blob: await response.blob(), filename, ok: true as const };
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
  tag,
  totalCapped = false,
}: {
  count: number;
  customFields: readonly ContactField[];
  finalFocus: React.RefObject<HTMLElement | null>;
  list: List | undefined;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  search: ContactSearch;
  stale?: boolean;
  tag?: Tag;
  totalCapped?: boolean | undefined;
}) => {
  const formId = useId();
  const toasts = useConfirmationToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ExportError | undefined>();
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const filterSummary = describeFilters({ customFields, list, search, tag });
  const formattedCount = formatCappedCount(count, totalCapped);

  const countText = `${formattedCount} ${count === 1 && !totalCapped ? "contact" : "contacts"}`;

  let description: string;

  if (filterSummary.length === 0) {
    description = `Exports all ${countText} in ${organization.name} in a spreadsheet-safe CSV.`;
  } else if (totalCapped) {
    description = `Exports all ${formattedCount} matching contacts (${filterSummary.join(", ")}) in a spreadsheet-safe CSV.`;
  } else {
    description = `Exports the ${countText} matching your current filters (${filterSummary.join(", ")}) in a spreadsheet-safe CSV.`;
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (busy || stale) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setError(undefined);

    const isCancelled = () => !mountedRef.current || controller.signal.aborted;

    const releaseController = () => {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    };

    try {
      const result = await downloadExport(
        buildExportUrl(organization.id, search),
        controller.signal
      );

      releaseController();

      if (isCancelled()) {
        return;
      }

      if (!result.ok) {
        setError(result.error);
        setBusy(false);

        return;
      }

      triggerDownload(result.blob, result.filename);
      setBusy(false);
      onOpenChange(false);
      toasts.add({ title: `Exported ${countText}` });
    } catch {
      releaseController();

      if (isCancelled()) {
        return;
      }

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
          description="Exports require a sign-in within the last 10 minutes, are recorded in the security log, and notify organization owners by email."
          title="Security notice"
          variant="secondary"
        />
        {error?.kind === "recent-sign-in" ? (
          <RecentSignInErrorBanner message={error.message} />
        ) : null}
        {error?.kind === "other" ? (
          <Banner role="alert" title={error.message} variant="error" />
        ) : null}
      </form>
    </ActionDialog>
  );
};
