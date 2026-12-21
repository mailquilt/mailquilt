type MjmlCompileResult =
  | {
      readonly ok: true;
      readonly html: string;
      readonly warnings: readonly string[];
    }
  | { readonly ok: false; readonly error: string };

const formatMjmlIssue = (issue: {
  readonly formattedMessage?: string;
  readonly line: number;
  readonly message: string;
}) => issue.formattedMessage ?? `Line ${issue.line}: ${issue.message}`;

/**
 * Compiles MJML source to email HTML in the browser using `mjml-browser`,
 * loaded lazily so pages that never open MJML mode don't download the compiler.
 */
export const compileMjml = async (source: string) => {
  const trimmed = source.trim();

  if (trimmed === "") {
    return {
      error: "Enter MJML source to compile.",
      ok: false,
    } satisfies MjmlCompileResult;
  }

  try {
    const { default: mjml2html } = await import("mjml-browser");
    const result = await mjml2html(trimmed, { validationLevel: "soft" });
    const warnings = (result.errors ?? []).map(formatMjmlIssue);

    if (result.html.trim() === "") {
      return {
        error:
          warnings[0] ??
          "MJML produced no HTML. Check that your document has an <mjml> root.",
        ok: false,
      } satisfies MjmlCompileResult;
    }

    return {
      html: result.html,
      ok: true,
      warnings,
    } satisfies MjmlCompileResult;
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "MJML couldn’t be compiled.",
      ok: false,
    } satisfies MjmlCompileResult;
  }
};
