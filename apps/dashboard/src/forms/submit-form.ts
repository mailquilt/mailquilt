import type { AnyFormApi } from "@tanstack/react-form";

const inFlightForms = new WeakSet<AnyFormApi>();

/**
 * Submits a TanStack form from its `<form>` element instead of letting the
 * browser do it, ignoring concurrent submits for the same form until the
 * current one settles. When a value is rejected, focus moves to the first
 * field, in page order, that shows an error.
 */
export const submitForm = async (
  event: React.FormEvent<HTMLFormElement>,
  form: AnyFormApi
) => {
  event.preventDefault();

  if (inFlightForms.has(form)) {
    return;
  }

  const { elements } = event.currentTarget;
  inFlightForms.add(form);

  try {
    await form.handleSubmit();

    for (const control of elements) {
      if (
        (control instanceof HTMLInputElement ||
          control instanceof HTMLTextAreaElement ||
          control instanceof HTMLButtonElement) &&
        (form.getFieldMeta(control.name)?.errors.length ?? 0) > 0
      ) {
        control.focus();

        return;
      }
    }
  } finally {
    inFlightForms.delete(form);
  }
};
