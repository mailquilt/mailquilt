import type { useConfirmationToast } from "../../layout/toast.tsx";

/**
 * Formats a published signup URL as its compact `/subscribe/<slug>` path for
 * inline display while preserving the full URL as the copy payload.
 */
export const signupPathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

/** Copies a List's hosted signup URL to the clipboard and confirms with a toast. */
export const copySignupLink = async (
  url: string,
  toasts: ReturnType<typeof useConfirmationToast>
) => {
  try {
    await navigator.clipboard.writeText(url);
    toasts.add({ title: "Copied signup link" });
  } catch {
    toasts.add({
      description: "Your browser blocked clipboard access.",
      title: "Couldn’t copy signup link",
    });
  }
};
