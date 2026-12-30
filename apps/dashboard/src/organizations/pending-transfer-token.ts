const PENDING_TRANSFER_TOKEN_KEY = "mailquilt.pendingTransferToken";

/**
 * Remembers an ownership transfer token in sessionStorage for the current tab
 * while the receiving Billing Account owner signs in or switches accounts,
 * keeping the signed token out of `/sign-in` URLs and browser history.
 */
export const savePendingTransferToken = (token: string) => {
  try {
    sessionStorage.setItem(PENDING_TRANSFER_TOKEN_KEY, token);

    return true;
  } catch {
    return false;
  }
};

/** Reads the remembered ownership transfer token for this tab, if one is stored. */
export const readPendingTransferToken = () => {
  try {
    const value = sessionStorage.getItem(PENDING_TRANSFER_TOKEN_KEY);

    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
};

/** Clears any remembered ownership transfer token once accepted, expired, or abandoned. */
export const clearPendingTransferToken = () => {
  try {
    sessionStorage.removeItem(PENDING_TRANSFER_TOKEN_KEY);

    return true;
  } catch {
    return false;
  }
};
