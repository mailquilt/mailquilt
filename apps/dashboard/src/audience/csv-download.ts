import { formatCsvRow } from "@repo/domain";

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

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};
