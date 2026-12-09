const PENDING_INVITATION_TOKEN_KEY = "mailquilt.pendingInvitationToken";

/**
 * Remembers an invitation token in sessionStorage for the current tab while
 * an invited person signs in (via password, 2FA, or same-tab OAuth), keeping
 * the signed token out of `/sign-in` URLs and history.
 */
export const savePendingInvitationToken = (token: string) => {
  try {
    sessionStorage.setItem(PENDING_INVITATION_TOKEN_KEY, token);

    return true;
  } catch {
    return false;
  }
};

/** Reads the remembered invitation token for this tab, if one is stored. */
export const readPendingInvitationToken = () => {
  try {
    const value = sessionStorage.getItem(PENDING_INVITATION_TOKEN_KEY);

    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
};

/** Clears any remembered invitation token once accepted, expired, or abandoned. */
export const clearPendingInvitationToken = () => {
  try {
    sessionStorage.removeItem(PENDING_INVITATION_TOKEN_KEY);

    return true;
  } catch {
    return false;
  }
};
