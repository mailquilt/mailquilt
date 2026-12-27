import { formatCsvRow } from "@repo/domain";
import { Option, Schema } from "effect";

import { isApiErrorTag } from "../api-errors.ts";
import { notifySignInRequired } from "../auth/auth-client.ts";

const FILENAME_PATTERN = /filename="?(?<filename>[^";\n]+)"?/iu;

const TaggedErrorBody = Schema.Struct({
  _tag: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  retryAfterSeconds: Schema.optionalKey(Schema.Number),
});

/** Triggers a client-side download for a `Blob` and releases its object URL. */
export const triggerDownload = (blob: Blob, filename: string) => {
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
 * Serializes rows into an RFC 4180, formula-safe CSV file (UTF-8) and triggers
 * a client-side download in the browser.
 */
export const downloadCsvFile = (
  filename: string,
  headers: readonly string[],
  rows: readonly (readonly string[])[]
) => {
  let csv = formatCsvRow(headers);

  for (const row of rows) {
    csv += formatCsvRow(row);
  }

  triggerDownload(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    filename
  );
};

const parseTaggedErrorResponse = async (response: Response) => {
  const body: unknown = await response.json().catch(() => null);
  const parsed = Schema.decodeUnknownOption(TaggedErrorBody)(body);

  if (Option.isNone(parsed)) {
    return;
  }

  return Object.assign(new Error(parsed.value._tag), parsed.value);
};

/**
 * Fetches a streaming CSV export endpoint with session credentials, notifies
 * sign-in state on `401 SignInRequired`, parses tagged API error responses,
 * and returns the downloaded `Blob` plus resolved filename.
 */
export const fetchCsvExport = async (
  url: string,
  fallbackFilename: string,
  signal: AbortSignal
) => {
  const response = await fetch(url, { credentials: "include", signal });

  if (!response.ok) {
    const parsed = await parseTaggedErrorResponse(response);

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

    throw apiError;
  }

  const disposition = response.headers.get("content-disposition") ?? "";

  const filename =
    FILENAME_PATTERN.exec(disposition)?.groups?.filename ?? fallbackFilename;

  return { blob: await response.blob(), filename };
};
