import { useMutation } from "@tanstack/react-query";

import { EN_BASE_CATALOGS } from "../i18n/namespaces.ts";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import {
  authClient,
  authErrorMessage,
  EMAIL_VERIFIED_PATH,
  turnstileFetchOptions,
} from "./auth-client.ts";

const LINK_NOT_SENT_MESSAGE =
  "The link couldn’t be sent. Wait a minute, then try again.";

class VerificationLinkError extends Error {
  readonly authError: {
    readonly code?: string | undefined;
    readonly status?: number | undefined;
  };

  constructor(
    message: string,
    authError: {
      readonly code?: string | undefined;
      readonly status?: number | undefined;
    }
  ) {
    super(message, { cause: authError.status });
    this.name = "VerificationLinkError";
    this.authError = authError;
  }
}

/** Maps a verification-link failure to plain-English copy while preserving known Better Auth codes. */
export const verificationLinkErrorMessage = (
  error: Error,
  t?: NamespaceTranslator<"homeAuth">
) => {
  const genericFallback = t
    ? t("authErrorFallback")
    : EN_BASE_CATALOGS.homeAuth.authErrorFallback;

  if (error instanceof VerificationLinkError) {
    const mapped = authErrorMessage(error.authError, t);

    if (mapped !== genericFallback) {
      return mapped;
    }
  }

  return t ? t("authSendVerificationLinkError") : LINK_NOT_SENT_MESSAGE;
};

const sendVerificationLink = async (input: {
  readonly email: string;
  readonly token: string | null;
}) => {
  const { error } = await authClient.sendVerificationEmail({
    callbackURL: EMAIL_VERIFIED_PATH,
    email: input.email,
    fetchOptions: turnstileFetchOptions(input.token),
  });

  if (error) {
    throw new VerificationLinkError(
      error.message ?? LINK_NOT_SENT_MESSAGE,
      error
    );
  }

  return input.email;
};

/**
 * Sends a fresh verification link. A rejection, whether Better Auth refused
 * or the network failed, surfaces as the mutation's error.
 */
export const useSendVerificationLink = (options?: {
  onSent?: (email: string) => void;
}) =>
  useMutation({
    mutationFn: sendVerificationLink,
    onSuccess: (email) => options?.onSent?.(email),
  });
