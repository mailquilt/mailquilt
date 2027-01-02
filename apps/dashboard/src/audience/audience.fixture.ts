import { ListIdSchema, Organization } from "@repo/domain";
import { Schema } from "effect";

import { ACME } from "../organizations/test-organizations.tsx";

export const AUDIENCE_ORG = Schema.decodeUnknownSync(Organization)(ACME);

export const AUDIENCE_LIST_ID = Schema.decodeSync(ListIdSchema)(
  "lst_01h455vb4pex5vsknk084sn02q"
);

export const AUDIENCE_OTHER_LIST_ID = Schema.decodeSync(ListIdSchema)(
  "lst_01h455vb4pex5vsknk084sn02r"
);

const CONFIRMATION_EMAIL = {
  body: "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.",
  buttonLabel: "Confirm subscription",
  providerConnectionId: null,
  subject: "Confirm your subscription",
};

interface ContactEngagementFixture {
  readonly bounced: number;
  readonly clicked: number;
  readonly complained: number;
  readonly humanClicked: number;
  readonly humanOpened: number;
  readonly lastClickedAt: string | null;
  readonly lastHumanClickedAt: string | null;
  readonly lastHumanOpenedAt: string | null;
  readonly lastOpenedAt: string | null;
  readonly lastSentAt: string | null;
  readonly opened: number;
  readonly sent: number;
  readonly unsubscribed: number;
}

const NO_ENGAGEMENT: ContactEngagementFixture = {
  bounced: 0,
  clicked: 0,
  complained: 0,
  humanClicked: 0,
  humanOpened: 0,
  lastClickedAt: null,
  lastHumanClickedAt: null,
  lastHumanOpenedAt: null,
  lastOpenedAt: null,
  lastSentAt: null,
  opened: 0,
  sent: 0,
  unsubscribed: 0,
};

export const makeListFixture = (
  overrides: Partial<{
    readonly createdAt: string;
    readonly doubleOptIn: boolean;
    readonly id: string;
    readonly lastImportedAt: string | null;
    readonly lastSentAt: string | null;
    readonly name: string;
    readonly publicTopicDescription: string | null;
    readonly publicTopicEnabled: boolean;
    readonly signupFormUrl: string | null;
    readonly subscriptions: {
      readonly pending: number;
      readonly subscribed: number;
      readonly unsubscribed: number;
    };
  }> = {}
) => ({
  confirmationEmail: CONFIRMATION_EMAIL,
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: AUDIENCE_LIST_ID,
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly news",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: "https://pages.mailquilt.app/subscribe/weekly-news",
  subscriptions: { pending: 386, subscribed: 1204, unsubscribed: 52 },
  ...overrides,
});

export const makeContactFixture = <S extends object = object>(
  overrides: Partial<{
    readonly addressFlags: readonly string[];
    readonly addressVerificationStatus: string | null;
    readonly addressVerifiedAt: string | null;
    readonly createdAt: string;
    readonly email: string;
    readonly emailFrequency: "all" | "weekly" | "monthly";
    readonly engagement: ContactEngagementFixture;
    readonly fields: Record<string, boolean | number | string>;
    readonly id: string;
    readonly locale: string | null;
    readonly optedOutAt: string | null;
    readonly snoozedUntil: string | null;
    readonly subscriptions: readonly S[];
    readonly suppression: object | null;
    readonly tags: readonly { readonly id: string; readonly name: string }[];
  }> = {}
) => {
  const emptySubscriptions: readonly S[] = [];

  return {
    addressFlags: [],
    addressVerificationStatus: null,
    addressVerifiedAt: null,
    createdAt: "2026-11-21T09:00:00.000Z",
    email: "ada@example.com",
    emailFrequency: "all",
    engagement: NO_ENGAGEMENT,
    fields: {},
    id: "cnt_01h455vb4pex5vsknk084sn02q",
    locale: null,
    optedOutAt: null,
    openPixelAllowed: null,
    clickProfilingAllowed: null,
    snoozedUntil: null,
    subscriptions: emptySubscriptions,
    suppression: null,
    tags: [],
    ...overrides,
  };
};

export const makeContactPage = (
  contacts: readonly object[],
  overrides: Partial<{
    readonly next: string | null;
    readonly previous: string | null;
    readonly start: number;
    readonly total: number;
    readonly totalCapped: boolean;
  }> = {}
) => ({
  contacts,
  next: null,
  previous: null,
  start: 0,
  total: contacts.length,
  ...overrides,
});
