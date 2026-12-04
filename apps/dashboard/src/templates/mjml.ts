/** Result of compiling MJML source to responsive email HTML in the browser. */
export type MjmlCompileResult =
  | { readonly ok: true; readonly html: string }
  | { readonly ok: false; readonly error: string };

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
    const firstError = result.errors?.[0];

    if (firstError !== undefined) {
      const detail =
        firstError.formattedMessage ??
        `Line ${firstError.line}: ${firstError.message}`;

      return { error: detail, ok: false } satisfies MjmlCompileResult;
    }

    if (result.html.trim() === "") {
      return {
        error:
          "MJML produced no HTML. Check that your document has an <mjml> root.",
        ok: false,
      } satisfies MjmlCompileResult;
    }

    return { html: result.html, ok: true } satisfies MjmlCompileResult;
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : "MJML couldn’t be compiled.",
      ok: false,
    } satisfies MjmlCompileResult;
  }
};
