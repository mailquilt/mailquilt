import { DateTime } from "effect";

const MACHINE_OPEN_WINDOW_MS = 2000;

const MACHINE_OPEN_USER_AGENT_PATTERNS = [
  /googleimageproxy/iu,
  /yahoomailproxy/iu,
  /applemail/iu,
  /^mozilla\/5\.0$/iu,
  /cfnetwork\//iu,
  /apple-pubsub\//iu,
] as const;

/**
 * Best-effort classification of whether an open-tracking pixel fetch came from
 * an automated privacy/image proxy (Apple Mail Privacy Protection, Google or
 * Yahoo image proxies) or an automated scanner hitting the pixel within 2
 * seconds of send (ADR 0026).
 */
export const isLikelyMachineOpen = (input: {
  readonly openedAt: DateTime.Utc;
  readonly sentAt: DateTime.Utc | null;
  readonly userAgent: string | null;
}) => {
  const trimmedUserAgent = input.userAgent?.trim() ?? "";

  if (trimmedUserAgent.length > 0) {
    for (const pattern of MACHINE_OPEN_USER_AGENT_PATTERNS) {
      if (pattern.test(trimmedUserAgent)) {
        return true;
      }
    }
  }

  if (input.sentAt !== null) {
    const deltaMs =
      DateTime.toEpochMillis(input.openedAt) -
      DateTime.toEpochMillis(input.sentAt);

    if (deltaMs <= MACHINE_OPEN_WINDOW_MS) {
      return true;
    }
  }

  return false;
};
