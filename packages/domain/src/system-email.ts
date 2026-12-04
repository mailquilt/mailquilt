/**
 * The subject of the email that verifies a new account's address. The
 * dashboard searches the inbox for it, so the mailer and the dashboard must
 * share this one value.
 */
export const VERIFICATION_EMAIL_SUBJECT =
  "Verify your email address for Mailquilt";

/**
 * The subject of a test email sent through a Provider Connection. The
 * dashboard tells people to look for it, so both share this one value.
 */
export const TEST_EMAIL_SUBJECT = "Mailquilt test email";

/**
 * How many test emails one person may send, across Organizations, and in
 * how many minutes. The API enforces it and the dashboard quotes it.
 */
export const TEST_EMAIL_LIMIT = { max: 10, minutes: 10 } as const;

/** The subject of the email inviting someone to join an Organization. */
export const invitationEmailSubject = (organizationName: string) =>
  `You're invited to join ${organizationName} on Mailquilt`;

/** The subject of the email carrying a one-time magic sign-in link. */
export const MAGIC_LINK_EMAIL_SUBJECT = "Sign in to Mailquilt";

/** The subject of the email carrying a password reset link. */
export const PASSWORD_RESET_EMAIL_SUBJECT = "Reset your Mailquilt password";

/** The subject of a security alert email sent to an Organization's owners. */
export const securityAlertEmailSubject = (
  organizationName: string,
  action: string
) => `Security alert for ${organizationName}: ${action}`;
