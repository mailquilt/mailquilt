const VERIFICATION_EMAIL_STORAGE_KEY = "mailquilt.verificationEmail";

/** Reads the remembered verification email from sessionStorage, if available. */
export const readVerificationEmail = () => {
  try {
    const value = sessionStorage.getItem(VERIFICATION_EMAIL_STORAGE_KEY);

    return value && value.length > 0 ? value : undefined;
  } catch {
    void 0;
  }
};

/** Stores the email awaiting verification in sessionStorage so refreshes keep it. */
export const rememberVerificationEmail = (email: string) => {
  try {
    sessionStorage.setItem(VERIFICATION_EMAIL_STORAGE_KEY, email);
  } catch {
    void 0;
  }
};

/** Clears the remembered verification email after verification or leaving the flow. */
export const clearVerificationEmail = () => {
  try {
    sessionStorage.removeItem(VERIFICATION_EMAIL_STORAGE_KEY);
  } catch {
    void 0;
  }
};
