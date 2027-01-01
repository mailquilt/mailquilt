import {
  CredentialCipher,
  currentOrganizationId,
  DeliveryFeedback,
  messageIdCandidates,
  normalizeMessageId,
} from "@repo/core";
import type {
  AppliedDeliveryFeedbackOutcome,
  AppliedUnsubscribeOutcome,
  AutoPausedCampaign,
  DeliveryFeedbackBatchItem,
  ProviderFeedbackKind,
} from "@repo/core";
import {
  CampaignIdSchema,
  classifyMailboxProvider,
  evaluateDeliveryHealth,
} from "@repo/domain";
import type { MailboxProvider, OrganizationId } from "@repo/domain";
import { sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { compareAscii } from "../helpers/compare-ascii.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../helpers/suppression-hash.ts";
import {
  suppressAddressesForFeedbackBatch,
  suppressErasedHashesForFeedbackBatch,
  upsertSuppression,
} from "../helpers/suppression-rules.ts";
import { contactConsentEvents } from "../schema.ts";

const SNS_EXPIRY_DELETE_BATCH_SIZE = 5000;

const MAX_PRUNE_CHUNKS_PER_RUN = 200;

const POSTMARK_TEST_PROBE_MESSAGE_ID = "00000000-0000-0000-0000-000000000000";

const matchesExpectedRecipient = (
  email: string | null,
  expectedRecipient: string | undefined
) =>
  expectedRecipient === undefined ||
  (email !== null && email.toLowerCase() === expectedRecipient.toLowerCase());

const matchesCampaignExpectedRecipient = (
  state: RecipientState,
  expectedRecipient: string | undefined,
  orgKey: Uint8Array
) => {
  if (expectedRecipient === undefined) {
    return true;
  }

  if (state.email !== null) {
    return state.email.toLowerCase() === expectedRecipient.toLowerCase();
  }

  if (state.emailHash === null) {
    return false;
  }

  return (
    computeSuppressionEmailHash(orgKey, expectedRecipient) === state.emailHash
  );
};

const EVENT_KIND = {
  complaint: "complained",
  "hard-bounce": "bounced",
  "soft-bounce": "soft-bounced",
} as const satisfies Record<ProviderFeedbackKind, string>;

interface FeedbackTimestamps {
  readonly hard_bounced_at: Date | null;
  readonly soft_bounced_at: Date | null;
  readonly complained_at: Date | null;
}

interface RecipientRow extends FeedbackTimestamps {
  readonly campaign_id: string;
  readonly click_tracking_enabled: boolean;
  readonly contact_id: string;
  readonly email: string | null;
  readonly email_hash: string | null;
  readonly open_tracking_enabled: boolean;
  readonly provider_message_id: string | null;
  readonly status: string;
  readonly track_clicks: boolean;
  readonly track_opens: boolean;
}

interface ConfirmationDeliveryRow extends FeedbackTimestamps {
  readonly provider_message_id: string;
  readonly email: string;
}

interface TransactionalMessageRow extends FeedbackTimestamps {
  readonly bcc_emails: readonly string[] | null;
  readonly cc_emails: readonly string[] | null;
  readonly id: string;
  readonly to_email: string;
}

interface TransactionalRecipientFeedbackRow extends FeedbackTimestamps {
  readonly email_lower: string;
  readonly message_id: string;
}

interface AutomationDeliveryRow extends FeedbackTimestamps {
  readonly run_id: string;
  readonly step_id: string;
  readonly contact_id: string;
  readonly email: string;
  readonly provider_message_id: string | null;
}

interface UnsubscribeRecipientRow {
  readonly campaign_id: string;
  readonly contact_id: string;
  readonly provider_message_id: string | null;
  readonly unsubscribed_at: Date | null;
}

interface UnsubscribeAutomationDeliveryRow {
  readonly run_id: string;
  readonly step_id: string;
  readonly contact_id: string;
  readonly provider_message_id: string | null;
  readonly unsubscribed_at: Date | null;
}

interface ContactOptOutRow {
  readonly id: string;
  readonly opted_out_at: Date | null;
}

interface MessageIdLookupRow {
  readonly k1: string;
  readonly k2: string;
  readonly k3: string;
  readonly provider_message_id: string;
  readonly source: "campaign" | "confirmation" | "transactional" | "automation";
}

type ResolvedFeedbackItem =
  | {
      readonly campaignId: string;
      readonly contactId: string;
      readonly expectedRecipient: string | undefined;
      readonly kind: ProviderFeedbackKind;
      readonly source: "campaign";
    }
  | {
      readonly contactId: string;
      readonly expectedRecipient: string | undefined;
      readonly kind: ProviderFeedbackKind;
      readonly providerMessageId: string;
      readonly source: "confirmation";
    }
  | {
      readonly expectedRecipient: string | undefined;
      readonly id: string;
      readonly kind: ProviderFeedbackKind;
      readonly source: "transactional";
      readonly unauthenticated: boolean | undefined;
    }
  | {
      readonly expectedContactId: string | undefined;
      readonly expectedRecipient: string | undefined;
      readonly kind: ProviderFeedbackKind;
      readonly lockContactId?: string | undefined;
      readonly runId: string;
      readonly source: "automation";
      readonly stepId: string;
    };

interface MutableFeedbackFlags {
  complained: boolean;
  dirtyComplaint: boolean;
  dirtyHard: boolean;
  dirtySoft: boolean;
  hardBounced: boolean;
  softBounced: boolean;
}

interface RecipientState extends MutableFeedbackFlags {
  readonly campaignId: string;
  readonly clickTrackingEnabled: boolean;
  readonly contactId: string;
  readonly email: string | null;
  readonly emailHash: string | null;
  readonly openTrackingEnabled: boolean;
  readonly providerMessageId: string | null;
  readonly status: string;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}

interface ConfirmationState extends MutableFeedbackFlags {
  readonly email: string;
  readonly providerMessageId: string;
}

interface TransactionalState extends MutableFeedbackFlags {
  readonly bccEmails: readonly string[];
  readonly ccEmails: readonly string[];
  readonly id: string;
  readonly recipientFeedback: Map<string, MutableFeedbackFlags>;
  readonly toEmail: string;
}

interface AutomationState extends MutableFeedbackFlags {
  readonly contactId: string;
  readonly email: string;
  readonly providerMessageId: string | null;
  readonly runId: string;
  readonly stepId: string;
}

interface CampaignTotalsDelta {
  bounced: number;
  checkAutoPause: boolean;
  complained: number;
  hardBounced: number;
  softBounced: number;
  trackedDeliveredDecrement: number;
  untrackedDeliveredDecrement: number;
}

interface CampaignIspTotalsDelta {
  bounced: number;
  readonly campaignId: string;
  complained: number;
  hardBounced: number;
  readonly mailboxProvider: MailboxProvider;
  softBounced: number;
}

interface ContactEngagementDelta {
  bouncedCount: number;
  complainedCount: number;
}

const makeFlags = (row: FeedbackTimestamps) =>
  ({
    complained: row.complained_at !== null,
    dirtyComplaint: false,
    dirtyHard: false,
    dirtySoft: false,
    hardBounced: row.hard_bounced_at !== null,
    softBounced: row.soft_bounced_at !== null,
  }) satisfies MutableFeedbackFlags;

// WARNING: delivery-state transitions are strictly monotonic (`soft-bounce` < `hard-bounce` < `complaint`, matching `SUPPRESSION_REASON_RANK`), so out-of-order or duplicate replays never regress state or double-count metrics (ADR 0032).
const alreadyRecordedFlags = (
  flags: MutableFeedbackFlags,
  kind: ProviderFeedbackKind
) => {
  if (kind === "soft-bounce") {
    return flags.softBounced || flags.hardBounced || flags.complained;
  }

  if (kind === "hard-bounce") {
    return flags.hardBounced || flags.complained;
  }

  return flags.complained;
};

const applyFlag = (flags: MutableFeedbackFlags, kind: ProviderFeedbackKind) => {
  if (kind === "hard-bounce") {
    flags.hardBounced = true;
    flags.dirtyHard = true;
  } else if (kind === "soft-bounce") {
    flags.softBounced = true;
    flags.dirtySoft = true;
  } else {
    flags.complained = true;
    flags.dirtyComplaint = true;
  }
};

const isDirtyFlags = (flags: MutableFeedbackFlags) =>
  flags.dirtyHard || flags.dirtySoft || flags.dirtyComplaint;

const pairKey = (a: string, b: string) => `${a}\0${b}`;

const LOOKUP_PRIORITY = [
  "campaign",
  "confirmation",
  "transactional",
  "automation",
] as const;

const deduplicateBatchByMessageId = (
  items: readonly DeliveryFeedbackBatchItem[]
) => {
  const seen = new Set<string>();
  const unique: DeliveryFeedbackBatchItem[] = [];

  for (const item of items) {
    if (!seen.has(item.message.id)) {
      seen.add(item.message.id);
      unique.push(item);
    }
  }

  return unique;
};

const indexLookupRows = (rows: readonly MessageIdLookupRow[]) => {
  const bySource = {
    automation: new Map<string, MessageIdLookupRow>(),
    campaign: new Map<string, MessageIdLookupRow>(),
    confirmation: new Map<string, MessageIdLookupRow>(),
    transactional: new Map<string, MessageIdLookupRow>(),
  };

  for (const row of rows) {
    const map = bySource[row.source];

    if (!map.has(row.provider_message_id)) {
      map.set(row.provider_message_id, row);
    }
  }

  return bySource;
};

const matchByCandidates = (
  candidates: readonly string[],
  bySource: ReturnType<typeof indexLookupRows>
) => {
  for (const source of LOOKUP_PRIORITY) {
    const map = bySource[source];

    for (const candidate of candidates) {
      const hit = map.get(candidate);

      if (hit !== undefined) {
        return hit;
      }
    }
  }
};

interface ConfirmationTargetCandidate {
  readonly complained: boolean;
  readonly hardBounced: boolean;
  readonly providerMessageId: string;
  readonly softBounced: boolean;
}

const isCandidateMarkedForKind = (
  candidate: ConfirmationTargetCandidate,
  kind: ProviderFeedbackKind
) => {
  if (kind === "soft-bounce") {
    return (
      candidate.softBounced || candidate.hardBounced || candidate.complained
    );
  }

  if (kind === "hard-bounce") {
    return candidate.hardBounced || candidate.complained;
  }

  return candidate.complained;
};

const resolveItemList = (
  freshItems: readonly DeliveryFeedbackBatchItem[],
  bySource: ReturnType<typeof indexLookupRows>,
  confirmationTargets: ReadonlyMap<
    string,
    readonly ConfirmationTargetCandidate[]
  >
) => {
  const resolved: ResolvedFeedbackItem[] = [];

  const assignedByMessageId = new Map<
    string,
    {
      complained: boolean;
      hardBounced: boolean;
      softBounced: boolean;
    }
  >();

  const effectiveCandidateState = (candidate: ConfirmationTargetCandidate) => {
    const assigned = assignedByMessageId.get(candidate.providerMessageId);

    return {
      complained: candidate.complained || (assigned?.complained ?? false),
      hardBounced: candidate.hardBounced || (assigned?.hardBounced ?? false),
      providerMessageId: candidate.providerMessageId,
      softBounced: candidate.softBounced || (assigned?.softBounced ?? false),
    };
  };

  for (const { feedback } of freshItems) {
    if ("target" in feedback) {
      const { expectedRecipient, kind, target } = feedback;

      if (target.kind === "campaign") {
        resolved.push({
          campaignId: target.campaignId,
          contactId: target.contactId,
          expectedRecipient,
          kind,
          source: "campaign",
        });
      } else if (target.kind === "automation") {
        resolved.push({
          expectedContactId: target.contactId,
          expectedRecipient,
          kind,
          runId: target.automationRunId,
          source: "automation",
          stepId: target.automationStepId,
        });
      } else if (target.kind === "transactional") {
        resolved.push({
          expectedRecipient,
          id: target.messageId,
          kind,
          source: "transactional",
          unauthenticated: feedback.unauthenticated,
        });
      } else {
        const candidates = confirmationTargets.get(
          pairKey(target.contactId, expectedRecipient.toLowerCase())
        );

        if (candidates !== undefined && candidates.length > 0) {
          const chosen =
            candidates.find(
              (candidate) =>
                !isCandidateMarkedForKind(
                  effectiveCandidateState(candidate),
                  kind
                )
            ) ?? candidates[0];

          if (chosen !== undefined) {
            const state = assignedByMessageId.get(chosen.providerMessageId) ?? {
              complained: false,
              hardBounced: false,
              softBounced: false,
            };

            if (kind === "complaint") {
              state.complained = true;
            } else if (kind === "hard-bounce") {
              state.hardBounced = true;
            } else {
              state.softBounced = true;
            }

            assignedByMessageId.set(chosen.providerMessageId, state);
            resolved.push({
              contactId: target.contactId,
              expectedRecipient,
              kind,
              providerMessageId: chosen.providerMessageId,
              source: "confirmation",
            });
          }
        }
      }

      continue;
    }

    const candidates = messageIdCandidates(feedback.providerMessageId);

    if (candidates.length === 0) {
      continue;
    }

    const hit = matchByCandidates(candidates, bySource);

    if (hit === undefined) {
      continue;
    }

    if (hit.source === "campaign") {
      resolved.push({
        campaignId: hit.k1,
        contactId: hit.k2,
        expectedRecipient: feedback.expectedRecipient,
        kind: feedback.kind,
        source: "campaign",
      });
    } else if (hit.source === "confirmation") {
      resolved.push({
        contactId: hit.k2,
        expectedRecipient: feedback.expectedRecipient,
        kind: feedback.kind,
        providerMessageId: hit.k1,
        source: "confirmation",
      });
    } else if (hit.source === "transactional") {
      resolved.push({
        expectedRecipient: feedback.expectedRecipient,
        id: hit.k1,
        kind: feedback.kind,
        source: "transactional",
        unauthenticated: feedback.unauthenticated,
      });
    } else {
      resolved.push({
        expectedContactId: undefined,
        expectedRecipient: feedback.expectedRecipient,
        kind: feedback.kind,
        lockContactId: hit.k3,
        runId: hit.k1,
        source: "automation",
        stepId: hit.k2,
      });
    }
  }

  return resolved;
};

const addEngagementDelta = (
  map: Map<string, ContactEngagementDelta>,
  contactId: string,
  bouncedDelta: number,
  complainedDelta: number
) => {
  if (bouncedDelta === 0 && complainedDelta === 0) {
    return;
  }

  const existing = map.get(contactId);

  if (existing === undefined) {
    map.set(contactId, {
      bouncedCount: bouncedDelta,
      complainedCount: complainedDelta,
    });
  } else {
    existing.bouncedCount += bouncedDelta;
    existing.complainedCount += complainedDelta;
  }
};

const addCampaignTotalsDelta = (
  map: Map<string, CampaignTotalsDelta>,
  campaignId: string,
  deltas: {
    readonly bounced: number;
    readonly checkAutoPause: boolean;
    readonly complained: number;
    readonly hardBounced: number;
    readonly softBounced: number;
    readonly trackedDeliveredDecrement: number;
    readonly untrackedDeliveredDecrement: number;
  }
) => {
  const existing = map.get(campaignId);

  if (existing === undefined) {
    map.set(campaignId, { ...deltas });
  } else {
    existing.bounced += deltas.bounced;
    existing.hardBounced += deltas.hardBounced;
    existing.softBounced += deltas.softBounced;
    existing.complained += deltas.complained;
    existing.trackedDeliveredDecrement += deltas.trackedDeliveredDecrement;
    existing.untrackedDeliveredDecrement += deltas.untrackedDeliveredDecrement;

    if (deltas.checkAutoPause) {
      existing.checkAutoPause = true;
    }
  }
};

const addCampaignIspTotalsDelta = (
  map: Map<string, CampaignIspTotalsDelta>,
  campaignId: string,
  mailboxProvider: MailboxProvider,
  deltas: {
    readonly bounced: number;
    readonly complained: number;
    readonly hardBounced: number;
    readonly softBounced: number;
  }
) => {
  const key = pairKey(campaignId, mailboxProvider);
  const existing = map.get(key);

  if (existing === undefined) {
    map.set(key, {
      ...deltas,
      campaignId,
      mailboxProvider,
    });
  } else {
    existing.bounced += deltas.bounced;
    existing.hardBounced += deltas.hardBounced;
    existing.softBounced += deltas.softBounced;
    existing.complained += deltas.complained;
  }
};

interface BatchEffectAccumulator {
  readonly automationEvents: {
    readonly contactId: string;
    readonly kind: string;
    readonly providerMessageId: string | null;
    readonly runId: string;
    readonly stepId: string;
  }[];
  readonly campaignEvents: {
    readonly campaignId: string;
    readonly contactId: string;
    readonly kind: string;
    readonly providerMessageId: string | null;
  }[];
  readonly campaignIspTotalsDeltas: Map<string, CampaignIspTotalsDelta>;
  readonly campaignTotalsDeltas: Map<string, CampaignTotalsDelta>;
  readonly contactEngagementDeltas: Map<string, ContactEngagementDelta>;
  readonly erasedSuppressionEntries: {
    readonly emailHash: string;
    readonly kind: ProviderFeedbackKind;
  }[];
  readonly outcomes: AppliedDeliveryFeedbackOutcome[];
  recordedCount: number;
  readonly suppressionEntries: {
    readonly email: string;
    readonly kind: ProviderFeedbackKind;
  }[];
}

const computeDeliveredTrackingDecrements = (
  state: RecipientState,
  bouncedDelta: number
) => {
  if (bouncedDelta !== 1 || state.status !== "sent") {
    return {
      trackedDeliveredDecrement: 0,
      untrackedDeliveredDecrement: 0,
    };
  }

  let wasTracked = true;

  if (state.trackClicks) {
    wasTracked = state.clickTrackingEnabled;
  } else if (state.trackOpens) {
    wasTracked = state.openTrackingEnabled;
  }

  const wasUntracked =
    (state.trackOpens && !state.openTrackingEnabled) ||
    (state.trackClicks && !state.clickTrackingEnabled);

  return {
    trackedDeliveredDecrement: wasTracked ? 1 : 0,
    untrackedDeliveredDecrement: wasUntracked ? 1 : 0,
  };
};

const applyCampaignItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "campaign" }>,
  campaigns: ReadonlyMap<string, RecipientState>,
  orgKey: Uint8Array,
  acc: BatchEffectAccumulator
) => {
  const state = campaigns.get(pairKey(item.campaignId, item.contactId));

  if (
    state === undefined ||
    !matchesCampaignExpectedRecipient(state, item.expectedRecipient, orgKey) ||
    alreadyRecordedFlags(state, item.kind)
  ) {
    return;
  }

  acc.recordedCount += 1;
  acc.outcomes.push({
    campaignId: state.campaignId,
    contactId: state.contactId,
    kind: item.kind,
    recipientEmail: state.email,
    source: "campaign",
  });

  const alreadyBounced = state.hardBounced || state.softBounced;
  const bouncedDelta = item.kind !== "complaint" && !alreadyBounced ? 1 : 0;
  const hardBouncedDelta = item.kind === "hard-bounce" ? 1 : 0;
  const softBouncedDelta = item.kind === "soft-bounce" ? 1 : 0;
  const complainedDelta = item.kind === "complaint" ? 1 : 0;

  const { trackedDeliveredDecrement, untrackedDeliveredDecrement } =
    computeDeliveredTrackingDecrements(state, bouncedDelta);

  applyFlag(state, item.kind);
  acc.campaignEvents.push({
    campaignId: state.campaignId,
    contactId: state.contactId,
    kind: EVENT_KIND[item.kind],
    providerMessageId: state.providerMessageId,
  });
  addCampaignTotalsDelta(acc.campaignTotalsDeltas, state.campaignId, {
    bounced: bouncedDelta,
    checkAutoPause: item.kind === "hard-bounce" || item.kind === "complaint",
    complained: complainedDelta,
    hardBounced: hardBouncedDelta,
    softBounced: softBouncedDelta,
    trackedDeliveredDecrement,
    untrackedDeliveredDecrement,
  });
  addCampaignIspTotalsDelta(
    acc.campaignIspTotalsDeltas,
    state.campaignId,
    classifyMailboxProvider(state.email),
    {
      bounced: bouncedDelta,
      complained: complainedDelta,
      hardBounced: hardBouncedDelta,
      softBounced: softBouncedDelta,
    }
  );
  addEngagementDelta(
    acc.contactEngagementDeltas,
    state.contactId,
    bouncedDelta,
    complainedDelta
  );

  if (state.email !== null) {
    acc.suppressionEntries.push({ email: state.email, kind: item.kind });
  } else if (state.emailHash !== null) {
    acc.erasedSuppressionEntries.push({
      emailHash: state.emailHash,
      kind: item.kind,
    });
  }
};

const applyConfirmationItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "confirmation" }>,
  confirmations: ReadonlyMap<string, ConfirmationState>,
  acc: BatchEffectAccumulator
) => {
  const state = confirmations.get(item.providerMessageId);

  if (
    state === undefined ||
    !matchesExpectedRecipient(state.email, item.expectedRecipient) ||
    alreadyRecordedFlags(state, item.kind)
  ) {
    return;
  }

  acc.recordedCount += 1;
  acc.outcomes.push({
    kind: item.kind,
    providerMessageId: state.providerMessageId,
    recipientEmail: state.email,
    source: "confirmation",
  });

  applyFlag(state, item.kind);
  acc.suppressionEntries.push({ email: state.email, kind: item.kind });
};

const findMatchedTransactionalRecipient = (
  state: TransactionalState,
  expectedRecipient: string
) => {
  const lowered = expectedRecipient.toLowerCase();
  const recipients = [state.toEmail, ...state.ccEmails, ...state.bccEmails];

  return recipients.find((address) => address.toLowerCase() === lowered);
};

const getOrCreateTransactionalRecipientFlags = (
  state: TransactionalState,
  emailLower: string,
  isMultiRecipient: boolean
) => {
  const existing = state.recipientFeedback.get(emailLower);

  if (existing !== undefined) {
    return existing;
  }

  const created: MutableFeedbackFlags = isMultiRecipient
    ? {
        complained: false,
        dirtyComplaint: false,
        dirtyHard: false,
        dirtySoft: false,
        hardBounced: false,
        softBounced: false,
      }
    : {
        complained: state.complained,
        dirtyComplaint: false,
        dirtyHard: false,
        dirtySoft: false,
        hardBounced: state.hardBounced,
        softBounced: state.softBounced,
      };

  state.recipientFeedback.set(emailLower, created);

  return created;
};

const applyTransactionalItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "transactional" }>,
  transactionals: ReadonlyMap<string, TransactionalState>,
  acc: BatchEffectAccumulator
) => {
  const state = transactionals.get(item.id);

  if (state === undefined) {
    return;
  }

  const isMultiRecipient =
    state.ccEmails.length > 0 || state.bccEmails.length > 0;

  // WARNING: Co-recipients on multi-recipient transactional messages share `X-Mailquilt-Feedback`, `Message-ID`, and `Return-Path`, so unauthenticated IMAP DSN/ARF reports must never suppress or mark feedback on them (F4-2).
  if (isMultiRecipient && item.unauthenticated === true) {
    return;
  }

  if (item.expectedRecipient !== undefined) {
    const matchedRecipient = findMatchedTransactionalRecipient(
      state,
      item.expectedRecipient
    );

    if (matchedRecipient === undefined) {
      return;
    }

    const recipientFlags = getOrCreateTransactionalRecipientFlags(
      state,
      matchedRecipient.toLowerCase(),
      isMultiRecipient
    );

    if (alreadyRecordedFlags(recipientFlags, item.kind)) {
      return;
    }

    acc.recordedCount += 1;
    acc.outcomes.push({
      kind: item.kind,
      messageId: state.id,
      recipientEmail: matchedRecipient,
      source: "transactional",
    });
    applyFlag(recipientFlags, item.kind);

    if (!alreadyRecordedFlags(state, item.kind)) {
      applyFlag(state, item.kind);
    }

    acc.suppressionEntries.push({
      email: matchedRecipient,
      kind: item.kind,
    });

    return;
  }

  if (alreadyRecordedFlags(state, item.kind)) {
    return;
  }

  acc.recordedCount += 1;
  acc.outcomes.push({
    kind: item.kind,
    messageId: state.id,
    recipientEmail: state.toEmail,
    source: "transactional",
  });
  applyFlag(state, item.kind);

  if (!isMultiRecipient) {
    const recipientFlags = getOrCreateTransactionalRecipientFlags(
      state,
      state.toEmail.toLowerCase(),
      false
    );

    if (!alreadyRecordedFlags(recipientFlags, item.kind)) {
      applyFlag(recipientFlags, item.kind);
    }

    acc.suppressionEntries.push({ email: state.toEmail, kind: item.kind });
  }
};

const applyAutomationItem = (
  item: Extract<ResolvedFeedbackItem, { readonly source: "automation" }>,
  automations: ReadonlyMap<string, AutomationState>,
  acc: BatchEffectAccumulator
) => {
  const state = automations.get(pairKey(item.runId, item.stepId));

  if (
    state === undefined ||
    (item.expectedContactId !== undefined &&
      state.contactId !== item.expectedContactId) ||
    !matchesExpectedRecipient(state.email, item.expectedRecipient) ||
    alreadyRecordedFlags(state, item.kind)
  ) {
    return;
  }

  acc.recordedCount += 1;
  acc.outcomes.push({
    contactId: state.contactId,
    kind: item.kind,
    recipientEmail: state.email,
    runId: state.runId,
    source: "automation",
    stepId: state.stepId,
  });

  const alreadyBounced = state.hardBounced || state.softBounced;
  const bouncedDelta = item.kind !== "complaint" && !alreadyBounced ? 1 : 0;
  const complainedDelta = item.kind === "complaint" ? 1 : 0;

  applyFlag(state, item.kind);
  acc.automationEvents.push({
    contactId: state.contactId,
    kind: EVENT_KIND[item.kind],
    providerMessageId: state.providerMessageId,
    runId: state.runId,
    stepId: state.stepId,
  });
  addEngagementDelta(
    acc.contactEngagementDeltas,
    state.contactId,
    bouncedDelta,
    complainedDelta
  );
  acc.suppressionEntries.push({ email: state.email, kind: item.kind });
};

const computeBatchEffects = (
  resolved: readonly ResolvedFeedbackItem[],
  locked: {
    readonly automations: ReadonlyMap<string, AutomationState>;
    readonly campaigns: ReadonlyMap<string, RecipientState>;
    readonly confirmations: ReadonlyMap<string, ConfirmationState>;
    readonly transactionals: ReadonlyMap<string, TransactionalState>;
  },
  orgKey: Uint8Array
) => {
  const acc: BatchEffectAccumulator = {
    automationEvents: [],
    campaignEvents: [],
    campaignIspTotalsDeltas: new Map(),
    campaignTotalsDeltas: new Map(),
    contactEngagementDeltas: new Map(),
    erasedSuppressionEntries: [],
    outcomes: [],
    recordedCount: 0,
    suppressionEntries: [],
  };

  for (const item of resolved) {
    if (item.source === "campaign") {
      applyCampaignItem(item, locked.campaigns, orgKey, acc);
    } else if (item.source === "confirmation") {
      applyConfirmationItem(item, locked.confirmations, acc);
    } else if (item.source === "transactional") {
      applyTransactionalItem(item, locked.transactionals, acc);
    } else {
      applyAutomationItem(item, locked.automations, acc);
    }
  }

  return acc;
};

/**
 * Bounces and complaints in Postgres, scoped to the request's
 * `CurrentOrganization`. Each webhook request (single event or batch) is
 * recorded in one transaction: its message ID(s), delivery events, aggregated
 * Campaign totals, Contact engagement, Suppressions, and at-most-once
 * auto-pause evaluation. Expired `sns_messages` rows are reclaimed atomically
 * on conflict and pruned out-of-band by background maintenance. An email has
 * at most one event of each kind, tracked on its delivery row so duplicates
 * stay idempotent even after old `delivery_events` partitions drop.
 */
export const DeliveryFeedbackLive = Layer.effect(
  DeliveryFeedback,
  Effect.gen(function* deliveryFeedbackRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const claimSnsMessage = (
      organization: OrganizationId,
      message: { readonly id: string; readonly expiresAt: DateTime.Utc }
    ) =>
      Effect.gen(function* claimSnsMessageRow() {
        const { rows: fresh } = yield* db.execute(sql`
          insert into sns_messages (organization_id, message_id, expires_at)
          values (${organization}, ${message.id}, ${DateTime.formatIso(message.expiresAt)})
          on conflict (organization_id, message_id) do update
            set expires_at = excluded.expires_at
            where sns_messages.expires_at <= now()
          returning 1
        `);

        return fresh.length > 0;
      });

    const claimSnsMessagesBatch = (
      organization: OrganizationId,
      messages: readonly {
        readonly id: string;
        readonly expiresAt: DateTime.Utc;
      }[]
    ) =>
      Effect.gen(function* claimSnsMessageRows() {
        if (messages.length === 0) {
          return new Set<string>();
        }

        const sorted = [...messages].toSorted((a, b) =>
          compareAscii(a.id, b.id)
        );

        const payload = JSON.stringify(
          sorted.map((message) => ({
            expires_at: DateTime.formatIso(message.expiresAt),
            message_id: message.id,
          }))
        );

        const { rows } = yield* db.execute<{ readonly message_id: string }>(sql`
          insert into sns_messages (organization_id, message_id, expires_at)
          select
            ${organization},
            u.message_id,
            u.expires_at
          from jsonb_to_recordset(${payload}::jsonb) as u(
            message_id text,
            expires_at timestamptz
          )
          on conflict (organization_id, message_id) do update
            set expires_at = excluded.expires_at
            where sns_messages.expires_at <= now()
          returning message_id
        `);

        return new Set(rows.map((row) => row.message_id));
      });

    const lookupMessageIdTargets = (
      organization: OrganizationId,
      candidates: readonly string[]
    ) =>
      Effect.gen(function* lookupTargets() {
        if (candidates.length === 0) {
          return indexLookupRows([]);
        }

        const candidatePayload = JSON.stringify(candidates);

        // WARNING: perform one unlocked UNION ALL probe across all four delivery tables so unknown provider_message_ids never take row locks or issue four sequential probes.
        const { rows } = yield* db.execute<MessageIdLookupRow>(sql`
          with candidates as (
            select value as provider_message_id
            from jsonb_array_elements_text(${candidatePayload}::jsonb) as c(value)
          )
          select
            'campaign' as source,
            cr.provider_message_id,
            cr.campaign_id as k1,
            cr.contact_id as k2,
            '' as k3
          from campaign_recipients as cr
          inner join candidates as c
            on cr.provider_message_id = c.provider_message_id
          where cr.organization_id = ${organization}
            and cr.provider_message_id is not null
          union all
          select
            'confirmation' as source,
            cd.provider_message_id,
            cd.provider_message_id as k1,
            cd.contact_id as k2,
            '' as k3
          from confirmation_deliveries as cd
          inner join candidates as c
            on cd.provider_message_id = c.provider_message_id
          where cd.organization_id = ${organization}
            and cd.provider_message_id not like 'sync-bounce:%'
          union all
          select
            'transactional' as source,
            tm.provider_message_id,
            tm.id as k1,
            '' as k2,
            '' as k3
          from transactional_messages as tm
          inner join candidates as c
            on tm.provider_message_id = c.provider_message_id
          where tm.organization_id = ${organization}
            and tm.provider_message_id is not null
          union all
          select
            'automation' as source,
            ad.provider_message_id,
            ad.run_id as k1,
            ad.step_id as k2,
            ad.contact_id as k3
          from automation_deliveries as ad
          inner join candidates as c
            on ad.provider_message_id = c.provider_message_id
          where ad.organization_id = ${organization}
            and ad.provider_message_id is not null
        `);

        return indexLookupRows(rows);
      });

    const lookupTargetedConfirmations = (
      organization: OrganizationId,
      keys: readonly {
        readonly contactId: string;
        readonly emailLower: string;
      }[]
    ) =>
      Effect.gen(function* lookupConfirmations() {
        const result = new Map<string, ConfirmationTargetCandidate[]>();

        if (keys.length === 0) {
          return result;
        }

        const payload = JSON.stringify(
          keys.map((key) => ({
            contact_id: key.contactId,
            email_lower: key.emailLower,
          }))
        );

        const { rows } = yield* db.execute<{
          readonly complained: boolean;
          readonly contact_id: string;
          readonly email_lower: string;
          readonly hard_bounced: boolean;
          readonly provider_message_id: string;
          readonly soft_bounced: boolean;
        }>(sql`
          select
            d.contact_id,
            lower(d.email) as email_lower,
            d.provider_message_id,
            d.hard_bounced_at is not null as hard_bounced,
            d.soft_bounced_at is not null as soft_bounced,
            d.complained_at is not null as complained
          from confirmation_deliveries as d
          inner join jsonb_to_recordset(${payload}::jsonb) as k(
            contact_id text,
            email_lower text
          )
            on d.contact_id = k.contact_id
           and lower(d.email) = k.email_lower
          where d.organization_id = ${organization}
            and d.provider_message_id not like 'sync-bounce:%'
            and d.provider_message_id not like 'claim:%'
          order by
            d.contact_id asc,
            lower(d.email) asc,
            d.created_at desc,
            d.provider_message_id desc
        `);

        for (const row of rows) {
          const key = pairKey(row.contact_id, row.email_lower);

          const candidate: ConfirmationTargetCandidate = {
            complained: row.complained,
            hardBounced: row.hard_bounced,
            providerMessageId: row.provider_message_id,
            softBounced: row.soft_bounced,
          };

          const existing = result.get(key);

          if (existing === undefined) {
            result.set(key, [candidate]);
          } else {
            existing.push(candidate);
          }
        }

        return result;
      });

    const loadTransactionalRecipientFeedback = (
      organization: OrganizationId,
      sorted: readonly string[],
      transactionals: ReadonlyMap<string, TransactionalState>
    ) =>
      Effect.gen(function* loadRecipientFeedback() {
        const { rows: recipientFeedbackRows } =
          yield* db.execute<TransactionalRecipientFeedbackRow>(sql`
            select
              trf.message_id,
              trf.email_lower,
              trf.hard_bounced_at,
              trf.soft_bounced_at,
              trf.complained_at
            from transactional_recipient_feedback as trf
            inner join jsonb_array_elements_text(${JSON.stringify(sorted)}::jsonb) as k(id)
              on trf.message_id = k.id
            where trf.organization_id = ${organization}
            order by trf.message_id asc, trf.email_lower asc
            for no key update of trf
          `);

        for (const row of recipientFeedbackRows) {
          const state = transactionals.get(row.message_id);

          if (state !== undefined) {
            state.recipientFeedback.set(row.email_lower, makeFlags(row));
          }
        }
      });

    const lockMatchedRows = (
      organization: OrganizationId,
      resolved: readonly ResolvedFeedbackItem[]
    ) =>
      Effect.gen(function* lockRows() {
        const campaignKeyMap = new Map<
          string,
          { readonly campaignId: string; readonly contactId: string }
        >();

        const confirmationIds = new Set<string>();
        const transactionalIds = new Set<string>();

        const automationKeyMap = new Map<
          string,
          { readonly runId: string; readonly stepId: string }
        >();

        const contactIds = new Set<string>();

        for (const item of resolved) {
          if (item.source === "campaign") {
            contactIds.add(item.contactId);
            campaignKeyMap.set(pairKey(item.campaignId, item.contactId), {
              campaignId: item.campaignId,
              contactId: item.contactId,
            });
          } else if (item.source === "confirmation") {
            if (item.contactId.length > 0) {
              contactIds.add(item.contactId);
            }

            confirmationIds.add(item.providerMessageId);
          } else if (item.source === "transactional") {
            transactionalIds.add(item.id);
          } else {
            const contactIdToLock =
              item.lockContactId ?? item.expectedContactId;

            if (contactIdToLock !== undefined && contactIdToLock.length > 0) {
              contactIds.add(contactIdToLock);
            }

            automationKeyMap.set(pairKey(item.runId, item.stepId), {
              runId: item.runId,
              stepId: item.stepId,
            });
          }
        }

        if (contactIds.size > 0) {
          const sortedContactIds = [...contactIds].toSorted(compareAscii);

          // WARNING: lock matched `contacts` rows FOR KEY SHARE in ascending ID order before locking `campaign_recipients` or `automation_deliveries` to match `ContactsLive.remove` (`contacts` FOR UPDATE -> child tables) and prevent AB-BA 40P01 deadlocks when inserting into `contact_engagement`.
          yield* db.execute(sql`
            select c.id
            from contacts as c
            inner join jsonb_array_elements_text(${JSON.stringify(sortedContactIds)}::jsonb) as k(id)
              on c.id = k.id
            where c.organization_id = ${organization}
            order by c.id asc
            for key share of c
          `);
        }

        const campaigns = new Map<string, RecipientState>();

        if (campaignKeyMap.size > 0) {
          const sorted = [...campaignKeyMap.values()].toSorted(
            (a, b) =>
              compareAscii(a.campaignId, b.campaignId) ||
              compareAscii(a.contactId, b.contactId)
          );

          const campaignPayload = JSON.stringify(
            sorted.map((key) => ({
              campaign_id: key.campaignId,
              contact_id: key.contactId,
            }))
          );

          // WARNING: lock matched `campaign_recipients` rows in ascending `(campaign_id, contact_id)` order before updating `campaign_totals` and `campaigns`, matching `recordOutcome` and preventing 40P01 deadlocks. `for no key update of r` intentionally avoids locking the joined `campaigns` row.
          const { rows } = yield* db.execute<RecipientRow>(sql`
            select
              r.campaign_id,
              r.contact_id,
              r.email,
              r.email_hash,
              r.status,
              r.open_tracking_enabled,
              r.click_tracking_enabled,
              c.track_opens,
              c.track_clicks,
              r.provider_message_id,
              r.hard_bounced_at,
              r.soft_bounced_at,
              r.complained_at
            from campaign_recipients as r
            inner join campaigns as c
              on c.organization_id = r.organization_id
             and c.id = r.campaign_id
            inner join jsonb_to_recordset(${campaignPayload}::jsonb) as k(
              campaign_id text,
              contact_id text
            )
              on r.campaign_id = k.campaign_id
             and r.contact_id = k.contact_id
            where r.organization_id = ${organization}
            order by r.campaign_id asc, r.contact_id asc
            for no key update of r
          `);

          for (const row of rows) {
            campaigns.set(pairKey(row.campaign_id, row.contact_id), {
              ...makeFlags(row),
              campaignId: row.campaign_id,
              clickTrackingEnabled: row.click_tracking_enabled,
              contactId: row.contact_id,
              email: row.email,
              emailHash: row.email_hash,
              openTrackingEnabled: row.open_tracking_enabled,
              providerMessageId: row.provider_message_id,
              status: row.status,
              trackClicks: row.track_clicks,
              trackOpens: row.track_opens,
            });
          }
        }

        const confirmations = new Map<string, ConfirmationState>();

        if (confirmationIds.size > 0) {
          const sorted = [...confirmationIds].toSorted(compareAscii);

          const { rows } = yield* db.execute<ConfirmationDeliveryRow>(sql`
            select
              d.provider_message_id,
              d.email,
              d.hard_bounced_at,
              d.soft_bounced_at,
              d.complained_at
            from confirmation_deliveries as d
            inner join jsonb_array_elements_text(${JSON.stringify(sorted)}::jsonb) as k(provider_message_id)
              on d.provider_message_id = k.provider_message_id
            where d.organization_id = ${organization}
            order by d.provider_message_id asc
            for no key update of d
          `);

          for (const row of rows) {
            confirmations.set(row.provider_message_id, {
              ...makeFlags(row),
              email: row.email,
              providerMessageId: row.provider_message_id,
            });
          }
        }

        const transactionals = new Map<string, TransactionalState>();

        if (transactionalIds.size > 0) {
          const sorted = [...transactionalIds].toSorted(compareAscii);

          const { rows } = yield* db.execute<TransactionalMessageRow>(sql`
            select
              t.id,
              t.to_email,
              t.cc_emails,
              t.bcc_emails,
              t.hard_bounced_at,
              t.soft_bounced_at,
              t.complained_at
            from transactional_messages as t
            inner join jsonb_array_elements_text(${JSON.stringify(sorted)}::jsonb) as k(id)
              on t.id = k.id
            where t.organization_id = ${organization}
            order by t.id asc
            for no key update of t
          `);

          for (const row of rows) {
            transactionals.set(row.id, {
              ...makeFlags(row),
              bccEmails: row.bcc_emails ?? [],
              ccEmails: row.cc_emails ?? [],
              id: row.id,
              recipientFeedback: new Map(),
              toEmail: row.to_email,
            });
          }

          yield* loadTransactionalRecipientFeedback(
            organization,
            sorted,
            transactionals
          );
        }

        const automations = new Map<string, AutomationState>();

        if (automationKeyMap.size > 0) {
          const sorted = [...automationKeyMap.values()].toSorted(
            (a, b) =>
              compareAscii(a.runId, b.runId) || compareAscii(a.stepId, b.stepId)
          );

          const automationPayload = JSON.stringify(
            sorted.map((key) => ({
              run_id: key.runId,
              step_id: key.stepId,
            }))
          );

          const { rows } = yield* db.execute<AutomationDeliveryRow>(sql`
            select
              a.run_id,
              a.step_id,
              a.contact_id,
              a.email,
              a.provider_message_id,
              a.hard_bounced_at,
              a.soft_bounced_at,
              a.complained_at
            from automation_deliveries as a
            inner join jsonb_to_recordset(${automationPayload}::jsonb) as k(
              run_id text,
              step_id text
            )
              on a.run_id = k.run_id
             and a.step_id = k.step_id
            where a.organization_id = ${organization}
            order by a.run_id asc, a.step_id asc
            for no key update of a
          `);

          for (const row of rows) {
            automations.set(pairKey(row.run_id, row.step_id), {
              ...makeFlags(row),
              contactId: row.contact_id,
              email: row.email,
              providerMessageId: row.provider_message_id,
              runId: row.run_id,
              stepId: row.step_id,
            });
          }
        }

        return { automations, campaigns, confirmations, transactionals };
      });

    const persistDirtyDeliveryTimestamps = (
      organization: OrganizationId,
      locked: {
        readonly automations: ReadonlyMap<string, AutomationState>;
        readonly campaigns: ReadonlyMap<string, RecipientState>;
        readonly confirmations: ReadonlyMap<string, ConfirmationState>;
        readonly transactionals: ReadonlyMap<string, TransactionalState>;
      }
    ) =>
      Effect.gen(function* updateTimestamps() {
        const dirtyCampaigns = [...locked.campaigns.values()].filter(
          isDirtyFlags
        );

        if (dirtyCampaigns.length > 0) {
          const payload = JSON.stringify(
            dirtyCampaigns.map((row) => ({
              campaign_id: row.campaignId,
              contact_id: row.contactId,
              set_complaint: row.dirtyComplaint,
              set_hard: row.dirtyHard,
              set_soft: row.dirtySoft,
            }))
          );

          yield* db.execute(sql`
            update campaign_recipients as r
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(r.hard_bounced_at, now())
                else r.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(r.soft_bounced_at, now())
                else r.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(r.complained_at, now())
                else r.complained_at
              end
            from jsonb_to_recordset(${payload}::jsonb) as u(
              campaign_id text,
              contact_id text,
              set_hard boolean,
              set_soft boolean,
              set_complaint boolean
            )
            where r.organization_id = ${organization}
              and r.campaign_id = u.campaign_id
              and r.contact_id = u.contact_id
          `);
        }

        const dirtyConfirmations = [...locked.confirmations.values()].filter(
          isDirtyFlags
        );

        if (dirtyConfirmations.length > 0) {
          const payload = JSON.stringify(
            dirtyConfirmations.map((row) => ({
              provider_message_id: row.providerMessageId,
              set_complaint: row.dirtyComplaint,
              set_hard: row.dirtyHard,
              set_soft: row.dirtySoft,
            }))
          );

          yield* db.execute(sql`
            update confirmation_deliveries as d
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(d.hard_bounced_at, now())
                else d.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(d.soft_bounced_at, now())
                else d.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(d.complained_at, now())
                else d.complained_at
              end
            from jsonb_to_recordset(${payload}::jsonb) as u(
              provider_message_id text,
              set_hard boolean,
              set_soft boolean,
              set_complaint boolean
            )
            where d.organization_id = ${organization}
              and d.provider_message_id = u.provider_message_id
          `);
        }

        const dirtyTransactionals = [...locked.transactionals.values()].filter(
          isDirtyFlags
        );

        if (dirtyTransactionals.length > 0) {
          const payload = JSON.stringify(
            dirtyTransactionals.map((row) => ({
              id: row.id,
              set_complaint: row.dirtyComplaint,
              set_hard: row.dirtyHard,
              set_soft: row.dirtySoft,
            }))
          );

          yield* db.execute(sql`
            update transactional_messages as t
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(t.hard_bounced_at, now())
                else t.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(t.soft_bounced_at, now())
                else t.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(t.complained_at, now())
                else t.complained_at
              end,
              updated_at = now()
            from jsonb_to_recordset(${payload}::jsonb) as u(
              id text,
              set_hard boolean,
              set_soft boolean,
              set_complaint boolean
            )
            where t.organization_id = ${organization}
              and t.id = u.id
          `);
        }

        const dirtyTransactionalRecipients: {
          readonly email_lower: string;
          readonly message_id: string;
          readonly set_complaint: boolean;
          readonly set_hard: boolean;
          readonly set_soft: boolean;
        }[] = [];

        for (const state of locked.transactionals.values()) {
          for (const [emailLower, flags] of state.recipientFeedback) {
            if (isDirtyFlags(flags)) {
              dirtyTransactionalRecipients.push({
                email_lower: emailLower,
                message_id: state.id,
                set_complaint: flags.dirtyComplaint,
                set_hard: flags.dirtyHard,
                set_soft: flags.dirtySoft,
              });
            }
          }
        }

        if (dirtyTransactionalRecipients.length > 0) {
          dirtyTransactionalRecipients.sort(
            (a, b) =>
              compareAscii(a.message_id, b.message_id) ||
              compareAscii(a.email_lower, b.email_lower)
          );

          yield* db.execute(sql`
            insert into transactional_recipient_feedback (
              organization_id,
              message_id,
              email_lower,
              hard_bounced_at,
              soft_bounced_at,
              complained_at
            )
            select
              ${organization},
              u.message_id,
              u.email_lower,
              case when u.set_hard then now() else null end,
              case when u.set_soft then now() else null end,
              case when u.set_complaint then now() else null end
            from jsonb_to_recordset(${JSON.stringify(dirtyTransactionalRecipients)}::jsonb) as u(
              message_id text,
              email_lower text,
              set_hard boolean,
              set_soft boolean,
              set_complaint boolean
            )
            order by u.message_id asc, u.email_lower asc
            on conflict (organization_id, message_id, email_lower) do update
              set
                hard_bounced_at = case
                  when excluded.hard_bounced_at is not null
                    then coalesce(transactional_recipient_feedback.hard_bounced_at, excluded.hard_bounced_at)
                  else transactional_recipient_feedback.hard_bounced_at
                end,
                soft_bounced_at = case
                  when excluded.soft_bounced_at is not null
                    then coalesce(transactional_recipient_feedback.soft_bounced_at, excluded.soft_bounced_at)
                  else transactional_recipient_feedback.soft_bounced_at
                end,
                complained_at = case
                  when excluded.complained_at is not null
                    then coalesce(transactional_recipient_feedback.complained_at, excluded.complained_at)
                  else transactional_recipient_feedback.complained_at
                end
          `);
        }

        const dirtyAutomations = [...locked.automations.values()].filter(
          isDirtyFlags
        );

        if (dirtyAutomations.length > 0) {
          const payload = JSON.stringify(
            dirtyAutomations.map((row) => ({
              run_id: row.runId,
              set_complaint: row.dirtyComplaint,
              set_hard: row.dirtyHard,
              set_soft: row.dirtySoft,
              step_id: row.stepId,
            }))
          );

          yield* db.execute(sql`
            update automation_deliveries as a
            set
              hard_bounced_at = case
                when u.set_hard then coalesce(a.hard_bounced_at, now())
                else a.hard_bounced_at
              end,
              soft_bounced_at = case
                when u.set_soft then coalesce(a.soft_bounced_at, now())
                else a.soft_bounced_at
              end,
              complained_at = case
                when u.set_complaint then coalesce(a.complained_at, now())
                else a.complained_at
              end
            from jsonb_to_recordset(${payload}::jsonb) as u(
              run_id text,
              step_id text,
              set_hard boolean,
              set_soft boolean,
              set_complaint boolean
            )
            where a.organization_id = ${organization}
              and a.run_id = u.run_id
              and a.step_id = u.step_id
          `);
        }
      });

    const persistDeliveryEvents = (
      organization: OrganizationId,
      campaignEvents: readonly {
        readonly campaignId: string;
        readonly contactId: string;
        readonly kind: string;
        readonly providerMessageId: string | null;
      }[],
      automationEvents: readonly {
        readonly contactId: string;
        readonly kind: string;
        readonly providerMessageId: string | null;
        readonly runId: string;
        readonly stepId: string;
      }[]
    ) =>
      Effect.gen(function* insertEvents() {
        if (campaignEvents.length > 0) {
          const payload = JSON.stringify(
            campaignEvents.map((event) => ({
              campaign_id: event.campaignId,
              contact_id: event.contactId,
              kind: event.kind,
              provider_message_id: event.providerMessageId,
            }))
          );

          yield* db.execute(sql`
            insert into delivery_events (
              organization_id,
              campaign_id,
              contact_id,
              kind,
              provider_message_id
            )
            select
              ${organization},
              u.campaign_id,
              u.contact_id,
              u.kind,
              u.provider_message_id
            from jsonb_to_recordset(${payload}::jsonb) as u(
              campaign_id text,
              contact_id text,
              kind text,
              provider_message_id text
            )
          `);
        }

        if (automationEvents.length > 0) {
          const payload = JSON.stringify(
            automationEvents.map((event) => ({
              contact_id: event.contactId,
              kind: event.kind,
              provider_message_id: event.providerMessageId,
              run_id: event.runId,
              step_id: event.stepId,
            }))
          );

          yield* db.execute(sql`
            insert into delivery_events (
              organization_id,
              automation_run_id,
              automation_step_id,
              contact_id,
              kind,
              provider_message_id
            )
            select
              ${organization},
              u.run_id,
              u.step_id,
              u.contact_id,
              u.kind,
              u.provider_message_id
            from jsonb_to_recordset(${payload}::jsonb) as u(
              run_id text,
              step_id text,
              contact_id text,
              kind text,
              provider_message_id text
            )
          `);
        }
      });

    const persistAggregatesAndAutoPause = (
      organization: OrganizationId,
      orgKey: Uint8Array,
      campaignTotalsDeltas: ReadonlyMap<string, CampaignTotalsDelta>,
      campaignIspTotalsDeltas: ReadonlyMap<string, CampaignIspTotalsDelta>,
      contactEngagementDeltas: ReadonlyMap<string, ContactEngagementDelta>,
      suppressionEntries: readonly {
        readonly email: string;
        readonly kind: ProviderFeedbackKind;
      }[],
      erasedSuppressionEntries: readonly {
        readonly emailHash: string;
        readonly kind: ProviderFeedbackKind;
      }[]
    ) =>
      Effect.gen(function* upsertAggregates() {
        const sortedTotals = [...campaignTotalsDeltas.entries()].toSorted(
          ([a], [b]) => compareAscii(a, b)
        );

        let updatedTotalsRows: readonly {
          readonly campaign_id: string;
          readonly complained: number;
          readonly hard_bounced: number;
          readonly sent: number;
          readonly sync_bounced: number;
        }[] = [];

        if (sortedTotals.length > 0) {
          const payload = JSON.stringify(
            sortedTotals.map(([campaignId, delta]) => ({
              bounced: delta.bounced,
              campaign_id: campaignId,
              complained: delta.complained,
              hard_bounced: delta.hardBounced,
              soft_bounced: delta.softBounced,
              tracked_delivered_decrement: delta.trackedDeliveredDecrement,
              untracked_delivered_decrement: delta.untrackedDeliveredDecrement,
            }))
          );

          const { rows } = yield* db.execute<{
            readonly campaign_id: string;
            readonly complained: number;
            readonly hard_bounced: number;
            readonly sent: number;
            readonly sync_bounced: number;
          }>(sql`
with input as (
select u.campaign_id, u.bounced, u.hard_bounced, u.soft_bounced, u.complained, u.tracked_delivered_decrement, u.untracked_delivered_decrement
from jsonb_to_recordset(${payload}::jsonb) as u(campaign_id text, bounced int, hard_bounced int, soft_bounced int, complained int, tracked_delivered_decrement int, untracked_delivered_decrement int)
order by u.campaign_id asc)
insert into campaign_totals (organization_id, campaign_id, bounced, hard_bounced, soft_bounced, complained, tracked_delivered, untracked_delivered)
select ${organization}, i.campaign_id, i.bounced, i.hard_bounced, i.soft_bounced, i.complained, 0, 0 from input i
on conflict (campaign_id) do update
set bounced = campaign_totals.bounced + excluded.bounced,
hard_bounced = campaign_totals.hard_bounced + excluded.hard_bounced,
soft_bounced = campaign_totals.soft_bounced + excluded.soft_bounced,
complained = campaign_totals.complained + excluded.complained,
tracked_delivered = greatest(0, campaign_totals.tracked_delivered - coalesce((select i.tracked_delivered_decrement from input i where i.campaign_id = campaign_totals.campaign_id), 0)),
untracked_delivered = greatest(0, campaign_totals.untracked_delivered - coalesce((select i.untracked_delivered_decrement from input i where i.campaign_id = campaign_totals.campaign_id), 0)),
updated_at = now()
returning campaign_id, sent, sync_bounced, hard_bounced, complained`);

          updatedTotalsRows = rows;
        }

        const sortedIspTotals = [...campaignIspTotalsDeltas.values()].toSorted(
          (a, b) =>
            compareAscii(a.campaignId, b.campaignId) ||
            compareAscii(a.mailboxProvider, b.mailboxProvider)
        );

        if (sortedIspTotals.length > 0) {
          const ispPayload = JSON.stringify(
            sortedIspTotals.map((delta) => ({
              bounced: delta.bounced,
              campaign_id: delta.campaignId,
              complained: delta.complained,
              hard_bounced: delta.hardBounced,
              mailbox_provider: delta.mailboxProvider,
              soft_bounced: delta.softBounced,
            }))
          );

          yield* db.execute(sql`
            insert into campaign_isp_totals (
              organization_id,
              campaign_id,
              mailbox_provider,
              bounced,
              hard_bounced,
              soft_bounced,
              complained
            )
            select
              ${organization},
              u.campaign_id,
              u.mailbox_provider,
              u.bounced,
              u.hard_bounced,
              u.soft_bounced,
              u.complained
            from jsonb_to_recordset(${ispPayload}::jsonb) as u(
              campaign_id text,
              mailbox_provider text,
              bounced int,
              hard_bounced int,
              soft_bounced int,
              complained int
            )
            order by u.campaign_id asc, u.mailbox_provider asc
            on conflict (organization_id, campaign_id, mailbox_provider) do update
              set bounced = campaign_isp_totals.bounced + excluded.bounced,
                hard_bounced = campaign_isp_totals.hard_bounced + excluded.hard_bounced,
                soft_bounced = campaign_isp_totals.soft_bounced + excluded.soft_bounced,
                complained = campaign_isp_totals.complained + excluded.complained,
                updated_at = now()
          `);
        }

        const sortedEngagement = [
          ...contactEngagementDeltas.entries(),
        ].toSorted(([a], [b]) => compareAscii(a, b));

        if (sortedEngagement.length > 0) {
          const payload = JSON.stringify(
            sortedEngagement.map(([contactId, delta]) => ({
              bounced_count: delta.bouncedCount,
              complained_count: delta.complainedCount,
              contact_id: contactId,
            }))
          );

          yield* db.execute(sql`
            insert into contact_engagement (
              organization_id,
              contact_id,
              bounced_count,
              complained_count
            )
            select
              ${organization},
              c.id,
              u.bounced_count,
              u.complained_count
            from jsonb_to_recordset(${payload}::jsonb) as u(
              contact_id text,
              bounced_count int,
              complained_count int
            )
            inner join contacts as c
              on c.organization_id = ${organization}
             and c.id = u.contact_id
            order by c.id asc
            on conflict (contact_id) do update
              set bounced_count = contact_engagement.bounced_count + excluded.bounced_count,
                complained_count = contact_engagement.complained_count + excluded.complained_count,
                updated_at = now()
          `);
        }

        const autoPaused: AutoPausedCampaign[] = [];

        const sortedUpdatedTotals = [...updatedTotalsRows].toSorted((a, b) =>
          compareAscii(a.campaign_id, b.campaign_id)
        );

        for (const totals of sortedUpdatedTotals) {
          const delta = campaignTotalsDeltas.get(totals.campaign_id);

          if (delta === undefined || !delta.checkAutoPause) {
            continue;
          }

          const breach = evaluateDeliveryHealth({
            complained: totals.complained,
            enforceMinSent: true,
            hardBounced: totals.hard_bounced,
            sent: totals.sent + totals.sync_bounced,
          });

          if (breach === null) {
            continue;
          }

          // WARNING: the conditional update locks the Campaign row so concurrent feedback events can transition `sending` -> `paused` at most once and never send duplicate owner alerts. Campaigns currently in a 30-minute sample hold (`sample_evaluate_at is not null and sample_evaluated_at is null`) have no in-flight sends and are evaluated with `sample-failed` by `EvaluateCampaignSample`.
          const { rows: pausedRows } = yield* db.execute<{
            readonly id: string;
            readonly recipients_failed: number;
            readonly recipients_sent: number;
            readonly recipients_total: number;
            readonly subject: string;
          }>(sql`
            update campaigns
            set status = 'paused',
              pause_reason = ${breach.reason},
              pause_detail = ${breach.detail},
              updated_at = now()
            where organization_id = ${organization}
              and id = ${totals.campaign_id}
              and status = 'sending'
              and auto_pause_overridden_at is null
              and (sample_evaluate_at is null or sample_evaluated_at is not null)
              and recipients_sent + recipients_failed < recipients_total
            returning id, subject, recipients_total, recipients_sent, recipients_failed
          `);

          const [paused] = pausedRows;

          if (paused !== undefined) {
            autoPaused.push({
              campaignId: CampaignIdSchema.make(paused.id),
              campaignSubject: paused.subject,
              detail: breach.detail,
              reason: breach.reason,
              remaining: Math.max(
                0,
                paused.recipients_total -
                  paused.recipients_sent -
                  paused.recipients_failed
              ),
            });
          }
        }

        yield* suppressAddressesForFeedbackBatch(
          db,
          orgKey,
          random,
          organization,
          suppressionEntries
        );

        yield* suppressErasedHashesForFeedbackBatch(
          db,
          random,
          organization,
          erasedSuppressionEntries
        );

        return autoPaused;
      });

    const confirmSesBouncePreflights = (
      organization: OrganizationId,
      bounceCandidates: readonly string[]
    ) =>
      Effect.gen(function* confirmPreflights() {
        if (bounceCandidates.length === 0) {
          return 0;
        }

        const candidatePayload = JSON.stringify(bounceCandidates);

        // WARNING: preflight probes target AWS's mailbox simulator (`bounce@simulator.amazonses.com`), so confirming them updates the connection's preflight and SNS status without polluting Contacts or adding an unremovable Suppression (ADR 0032).
        const { rows } = yield* db.execute<{ readonly id: string }>(sql`
          update provider_connections as pc
          set
            ses_bounce_preflight_status = 'passed',
            ses_bounce_preflight_confirmed_at = coalesce(
              pc.ses_bounce_preflight_confirmed_at,
              now()
            ),
            settings = jsonb_set(
              pc.settings,
              '{snsConfirmedAt}',
              to_jsonb(
                coalesce(
                  pc.settings->>'snsConfirmedAt',
                  to_char(
                    now() at time zone 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
                  )
                )
              )
            ),
            updated_at = now()
          where pc.organization_id = ${organization}
            and pc.provider = 'ses'
            and pc.ses_bounce_preflight_status = 'pending'
            and pc.ses_bounce_preflight_message_id in (
              select value
              from jsonb_array_elements_text(${candidatePayload}::jsonb) as c(value)
            )
          returning pc.id
        `);

        return rows.length;
      });

    const recordBatchInTx = (
      organization: OrganizationId,
      orgKey: Uint8Array,
      items: readonly DeliveryFeedbackBatchItem[],
      additionalClaims?: readonly {
        readonly id: string;
        readonly expiresAt: DateTime.Utc;
      }[]
    ) =>
      Effect.gen(function* recordFeedbackBatch() {
        const uniqueItems = deduplicateBatchByMessageId(items);

        if (uniqueItems.length === 0) {
          return { autoPaused: [], outcomes: [], recordedCount: 0 };
        }

        if (additionalClaims !== undefined && additionalClaims.length > 0) {
          const uniqueClaims = [
            ...new Map(
              additionalClaims.map((claim) => [claim.id, claim])
            ).values(),
          ];

          const claimedExtraIds = yield* claimSnsMessagesBatch(
            organization,
            uniqueClaims
          );

          if (uniqueClaims.some((claim) => !claimedExtraIds.has(claim.id))) {
            if (claimedExtraIds.size > 0) {
              const claimPayload = JSON.stringify([...claimedExtraIds]);

              yield* db.execute(sql`
                delete from sns_messages
                where organization_id = ${organization}
                  and message_id in (
                    select value
                    from jsonb_array_elements_text(${claimPayload}::jsonb) as c(value)
                  )
              `);
            }

            return { autoPaused: [], outcomes: [], recordedCount: 0 };
          }
        }

        const claimedIds = yield* claimSnsMessagesBatch(
          organization,
          uniqueItems.map((item) => item.message)
        );

        const freshItems = uniqueItems.filter((item) =>
          claimedIds.has(item.message.id)
        );

        if (freshItems.length === 0) {
          return { autoPaused: [], outcomes: [], recordedCount: 0 };
        }

        const candidateSet = new Set<string>();
        const bouncePreflightCandidates = new Set<string>();

        const confirmationKeyMap = new Map<
          string,
          { readonly contactId: string; readonly emailLower: string }
        >();

        for (const { feedback } of freshItems) {
          if ("target" in feedback) {
            if (feedback.target.kind === "confirmation") {
              const emailLower = feedback.expectedRecipient.toLowerCase();

              confirmationKeyMap.set(
                pairKey(feedback.target.contactId, emailLower),
                {
                  contactId: feedback.target.contactId,
                  emailLower,
                }
              );
            }
          } else {
            for (const candidate of messageIdCandidates(
              feedback.providerMessageId
            )) {
              candidateSet.add(candidate);

              if (
                feedback.kind === "hard-bounce" ||
                feedback.kind === "soft-bounce"
              ) {
                bouncePreflightCandidates.add(candidate);
              }
            }
          }
        }

        const confirmedPreflights = yield* confirmSesBouncePreflights(
          organization,
          [...bouncePreflightCandidates]
        );

        const bySource = yield* lookupMessageIdTargets(organization, [
          ...candidateSet,
        ]);

        const confirmationTargets = yield* lookupTargetedConfirmations(
          organization,
          [...confirmationKeyMap.values()]
        );

        const resolved = resolveItemList(
          freshItems,
          bySource,
          confirmationTargets
        );

        if (resolved.length === 0) {
          return {
            autoPaused: [],
            outcomes: [],
            recordedCount: confirmedPreflights,
          };
        }

        const locked = yield* lockMatchedRows(organization, resolved);
        const effects = computeBatchEffects(resolved, locked, orgKey);

        yield* persistDirtyDeliveryTimestamps(organization, locked);
        yield* persistDeliveryEvents(
          organization,
          effects.campaignEvents,
          effects.automationEvents
        );

        const autoPaused = yield* persistAggregatesAndAutoPause(
          organization,
          orgKey,
          effects.campaignTotalsDeltas,
          effects.campaignIspTotalsDeltas,
          effects.contactEngagementDeltas,
          effects.suppressionEntries,
          effects.erasedSuppressionEntries
        );

        return {
          autoPaused,
          outcomes: effects.outcomes,
          recordedCount: effects.recordedCount + confirmedPreflights,
        };
      });

    const lockContactForUpdate = (
      organization: OrganizationId,
      contactId: string
    ) =>
      db.execute<{ readonly id: string }>(sql`
        select id
        from contacts
        where organization_id = ${organization}
          and id = ${contactId}
        for no key update
      `);

    const optOutContactById = (
      organization: OrganizationId,
      contactId: string
    ) =>
      Effect.gen(function* optOutContact() {
        const { rows } = yield* db.execute<{ readonly id: string }>(sql`
          update contacts
          set opted_out_at = now(),
              updated_at = now()
          where organization_id = ${organization}
            and id = ${contactId}
            and opted_out_at is null
          returning id
        `);

        if (rows.length > 0) {
          yield* db.insert(contactConsentEvents).values({
            action: "opted_out",
            contactId,
            ipAddress: null,
            listId: null,
            organizationId: organization,
            source: "incoming-webhook",
            userAgent: null,
          });

          return true;
        }

        return false;
      });

    const insertUnsubscribedSuppression = (
      organization: OrganizationId,
      orgKey: Uint8Array,
      email: string
    ) =>
      Effect.gen(function* suppressUnsubscribedAddress() {
        const normalizedEmail = email.trim();

        if (normalizedEmail === "") {
          return false;
        }

        const upsertedIds = yield* upsertSuppression(
          db,
          orgKey,
          random,
          organization,
          {
            email: normalizedEmail,
            reason: "unsubscribed",
          }
        );

        return upsertedIds.length > 0;
      });

    const resolveExistingContactId = (
      organization: OrganizationId,
      contactId: string,
      recipientEmail: string
    ) =>
      Effect.gen(function* resolveContact() {
        const { rows: lockedContacts } = yield* lockContactForUpdate(
          organization,
          contactId
        );

        if (lockedContacts.length > 0) {
          return contactId;
        }

        if (recipientEmail === "") {
          return;
        }

        const { rows: contactRows } = yield* db.execute<{
          readonly id: string;
        }>(sql`
          select id
          from contacts
          where organization_id = ${organization}
            and lower(email) = lower(${recipientEmail})
          limit 1
          for no key update
        `);

        return contactRows[0]?.id;
      });

    const recordUnsubscribeForCampaign = (
      organization: OrganizationId,
      orgKey: Uint8Array,
      recipient: UnsubscribeRecipientRow,
      resolvedContactId: string | undefined,
      recipientEmail: string
    ) =>
      Effect.gen(function* recordCampaignUnsubscribe() {
        if (recipient.unsubscribed_at === null) {
          yield* db.execute(sql`
            update campaign_recipients
            set unsubscribed_at = now()
            where organization_id = ${organization}
              and campaign_id = ${recipient.campaign_id}
              and contact_id = ${recipient.contact_id}
          `);

          yield* db.execute(sql`
            insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id)
            values (${organization}, ${recipient.campaign_id}, ${recipient.contact_id}, 'unsubscribed', ${recipient.provider_message_id})
          `);

          yield* db.execute(sql`
            insert into campaign_totals (organization_id, campaign_id, unsubscribed)
            values (${organization}, ${recipient.campaign_id}, 1)
            on conflict (campaign_id) do update
              set unsubscribed = campaign_totals.unsubscribed + 1,
                updated_at = now()
          `);

          yield* db.execute(sql`
            insert into contact_engagement (organization_id, contact_id, unsubscribed_count)
            select ${organization}, c.id, 1
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${recipient.contact_id}
            on conflict (contact_id) do update
              set unsubscribed_count = contact_engagement.unsubscribed_count + 1,
                updated_at = now()
          `);
        }

        const recordedRecipient = recipient.unsubscribed_at === null;

        const appliedOptOut = yield* resolvedContactId === undefined
          ? insertUnsubscribedSuppression(organization, orgKey, recipientEmail)
          : optOutContactById(organization, resolvedContactId);

        return recordedRecipient || appliedOptOut;
      });

    const recordUnsubscribeForAutomation = (
      organization: OrganizationId,
      orgKey: Uint8Array,
      delivery: UnsubscribeAutomationDeliveryRow,
      resolvedContactId: string | undefined,
      recipientEmail: string
    ) =>
      Effect.gen(function* recordAutomationUnsubscribe() {
        if (delivery.unsubscribed_at === null) {
          yield* db.execute(sql`
            update automation_deliveries
            set unsubscribed_at = now()
            where organization_id = ${organization}
              and run_id = ${delivery.run_id}
              and step_id = ${delivery.step_id}
          `);

          yield* db.execute(sql`
            insert into delivery_events (
              organization_id,
              automation_run_id,
              automation_step_id,
              contact_id,
              kind,
              provider_message_id
            )
            values (
              ${organization},
              ${delivery.run_id},
              ${delivery.step_id},
              ${delivery.contact_id},
              'unsubscribed',
              ${delivery.provider_message_id}
            )
          `);

          yield* db.execute(sql`
            insert into contact_engagement (organization_id, contact_id, unsubscribed_count)
            select ${organization}, c.id, 1
            from contacts as c
            where c.organization_id = ${organization}
              and c.id = ${delivery.contact_id}
            on conflict (contact_id) do update
              set unsubscribed_count = contact_engagement.unsubscribed_count + 1,
                updated_at = now()
          `);
        }

        const recordedDelivery = delivery.unsubscribed_at === null;

        const appliedOptOut = yield* resolvedContactId === undefined
          ? insertUnsubscribedSuppression(organization, orgKey, recipientEmail)
          : optOutContactById(organization, resolvedContactId);

        return recordedDelivery || appliedOptOut;
      });

    const recordSingleInTx = (
      organization: OrganizationId,
      orgKey: Uint8Array,
      message: { readonly id: string; readonly expiresAt: DateTime.Utc },
      feedback: DeliveryFeedbackBatchItem["feedback"],
      additionalClaims?: readonly {
        readonly id: string;
        readonly expiresAt: DateTime.Utc;
      }[]
    ) =>
      Effect.gen(function* recordSingleWithClaims() {
        const { autoPaused, outcomes } = yield* recordBatchInTx(
          organization,
          orgKey,
          [{ feedback, message }],
          additionalClaims
        );

        return {
          autoPaused: Option.fromUndefinedOr(autoPaused[0]),
          outcomes,
        };
      });

    const recordUnsubscribeInTx = (
      organization: OrganizationId,
      orgKey: Uint8Array,
      message: { readonly id: string; readonly expiresAt: DateTime.Utc },
      unsubscribe: {
        readonly providerMessageId: string | null;
        readonly recipient: string;
      }
    ) =>
      Effect.gen(function* recordProviderUnsubscribe() {
        const recipientEmail = unsubscribe.recipient.trim();

        const providerMessageId = unsubscribe.providerMessageId?.trim() ?? "";

        // WARNING: Postmark sends synchronous verification probes with this all-zero MessageID and dummy `john@example.com`; never fall through to contact lookup or suppression inserts for it.
        if (
          normalizeMessageId(providerMessageId) ===
          POSTMARK_TEST_PROBE_MESSAGE_ID
        ) {
          return {
            optedOut: false,
            recipientEmail,
          } satisfies AppliedUnsubscribeOutcome;
        }

        const fresh = yield* claimSnsMessage(organization, message);

        if (!fresh) {
          return {
            optedOut: false,
            recipientEmail,
          } satisfies AppliedUnsubscribeOutcome;
        }

        const providerMessageCandidates =
          messageIdCandidates(providerMessageId);

        if (providerMessageCandidates.length > 0) {
          const candidatePayload = JSON.stringify(providerMessageCandidates);

          // WARNING: look up the immutable contact_id unlocked first, then lock contacts before campaign_recipients/automation_deliveries to match UnsubscribesLive and prevent 40P01 deadlocks.
          const { rows: campaignMatches } = yield* db.execute<{
            readonly campaign_id: string;
            readonly contact_id: string;
          }>(sql`
            select cr.campaign_id, cr.contact_id
            from campaign_recipients as cr
            inner join jsonb_array_elements_text(${candidatePayload}::jsonb) as c(value)
              on cr.provider_message_id = c.value
            where cr.organization_id = ${organization}
              and cr.provider_message_id is not null
            limit 1
          `);

          const [campaignMatch] = campaignMatches;

          if (campaignMatch !== undefined) {
            const resolvedContactId = yield* resolveExistingContactId(
              organization,
              campaignMatch.contact_id,
              recipientEmail
            );

            const { rows: recipients } =
              yield* db.execute<UnsubscribeRecipientRow>(sql`
                select
                  campaign_id,
                  contact_id,
                  provider_message_id,
                  unsubscribed_at
                from campaign_recipients
                where organization_id = ${organization}
                  and campaign_id = ${campaignMatch.campaign_id}
                  and contact_id = ${campaignMatch.contact_id}
                limit 1
                for no key update
              `);

            const [recipient] = recipients;

            if (recipient !== undefined) {
              const optedOut = yield* recordUnsubscribeForCampaign(
                organization,
                orgKey,
                recipient,
                resolvedContactId,
                recipientEmail
              );

              return {
                optedOut,
                recipientEmail,
              } satisfies AppliedUnsubscribeOutcome;
            }

            return {
              optedOut: false,
              recipientEmail,
            } satisfies AppliedUnsubscribeOutcome;
          }

          const { rows: automationMatches } = yield* db.execute<{
            readonly run_id: string;
            readonly step_id: string;
            readonly contact_id: string;
          }>(sql`
            select ad.run_id, ad.step_id, ad.contact_id
            from automation_deliveries as ad
            inner join jsonb_array_elements_text(${candidatePayload}::jsonb) as c(value)
              on ad.provider_message_id = c.value
            where ad.organization_id = ${organization}
              and ad.provider_message_id is not null
            limit 1
          `);

          const [automationMatch] = automationMatches;

          if (automationMatch !== undefined) {
            const resolvedContactId = yield* resolveExistingContactId(
              organization,
              automationMatch.contact_id,
              recipientEmail
            );

            const { rows: automationRows } =
              yield* db.execute<UnsubscribeAutomationDeliveryRow>(sql`
                select
                  run_id,
                  step_id,
                  contact_id,
                  provider_message_id,
                  unsubscribed_at
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${automationMatch.run_id}
                  and step_id = ${automationMatch.step_id}
                limit 1
                for no key update
              `);

            const [delivery] = automationRows;

            if (delivery !== undefined) {
              const optedOut = yield* recordUnsubscribeForAutomation(
                organization,
                orgKey,
                delivery,
                resolvedContactId,
                recipientEmail
              );

              return {
                optedOut,
                recipientEmail,
              } satisfies AppliedUnsubscribeOutcome;
            }

            return {
              optedOut: false,
              recipientEmail,
            } satisfies AppliedUnsubscribeOutcome;
          }
        }

        if (recipientEmail === "") {
          return {
            optedOut: false,
            recipientEmail,
          } satisfies AppliedUnsubscribeOutcome;
        }

        const { rows: contactRows } = yield* db.execute<ContactOptOutRow>(sql`
          select id, opted_out_at
          from contacts
          where organization_id = ${organization}
            and lower(email) = lower(${recipientEmail})
          limit 1
          for no key update
        `);

        const [contact] = contactRows;

        if (contact === undefined) {
          return {
            optedOut: false,
            recipientEmail,
          } satisfies AppliedUnsubscribeOutcome;
        }

        if (contact.opted_out_at === null) {
          yield* db.execute(sql`
            update contacts
            set opted_out_at = now(),
                updated_at = now()
            where organization_id = ${organization}
              and id = ${contact.id}
              and opted_out_at is null
          `);

          yield* db.insert(contactConsentEvents).values({
            action: "opted_out",
            contactId: contact.id,
            ipAddress: null,
            listId: null,
            organizationId: organization,
            source: "incoming-webhook",
            userAgent: null,
          });

          return {
            optedOut: true,
            recipientEmail,
          } satisfies AppliedUnsubscribeOutcome;
        }

        return {
          optedOut: false,
          recipientEmail,
        } satisfies AppliedUnsubscribeOutcome;
      });

    return {
      claimMessage: (message) =>
        db
          .transaction(() =>
            Effect.gen(function* claimInTransaction() {
              const organization = yield* currentOrganizationId;

              return yield* claimSnsMessage(organization, message);
            })
          )
          .pipe(Effect.orDie),

      pruneExpiredMessages: (now) =>
        Effect.gen(function* pruneSnsMessages() {
          const cutoff = DateTime.formatIso(now);
          let totalDeleted = 0;

          for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
            const { rows } = yield* db
              .execute<{ readonly deleted: number }>(sql`
                with doomed as (
                  select organization_id, message_id
                  from sns_messages
                  where expires_at <= ${cutoff}::timestamptz
                  order by expires_at asc, organization_id asc, message_id asc
                  limit ${SNS_EXPIRY_DELETE_BATCH_SIZE}
                  for update skip locked
                ),
                removed as (
                  delete from sns_messages as s
                  using doomed as d
                  where s.organization_id = d.organization_id
                    and s.message_id = d.message_id
                  returning 1
                )
                select count(*)::int as deleted from removed
              `)
              .pipe(Effect.orDie);

            const deleted = rows[0]?.deleted ?? 0;
            totalDeleted += deleted;

            if (deleted < SNS_EXPIRY_DELETE_BATCH_SIZE) {
              break;
            }
          }

          return totalDeleted;
        }),

      record: (message, feedback, additionalClaims) =>
        Effect.gen(function* recordSingleFeedbackOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          return yield* db
            .transaction(() =>
              recordSingleInTx(
                organization,
                orgKey,
                message,
                feedback,
                additionalClaims
              ).pipe(Effect.map(({ autoPaused }) => autoPaused))
            )
            .pipe(Effect.orDie);
        }),

      recordBatch: (items, additionalClaims) =>
        items.length === 0
          ? Effect.succeed([])
          : Effect.gen(function* recordBatchFeedbackOuter() {
              const organization = yield* currentOrganizationId;

              const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
                db,
                cipher,
                random,
                organization
              );

              return yield* db
                .transaction(() =>
                  recordBatchInTx(
                    organization,
                    orgKey,
                    items,
                    additionalClaims
                  ).pipe(Effect.map(({ autoPaused }) => autoPaused))
                )
                .pipe(Effect.orDie);
            }),

      recordBatchWithCount: (items, additionalClaims) =>
        items.length === 0
          ? Effect.succeed({ autoPaused: [], recordedCount: 0 })
          : Effect.gen(function* recordBatchFeedbackWithCountOuter() {
              const organization = yield* currentOrganizationId;

              const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
                db,
                cipher,
                random,
                organization
              );

              return yield* db
                .transaction(() =>
                  recordBatchInTx(
                    organization,
                    orgKey,
                    items,
                    additionalClaims
                  ).pipe(
                    Effect.map(({ autoPaused, recordedCount }) => ({
                      autoPaused,
                      recordedCount,
                    }))
                  )
                )
                .pipe(Effect.orDie);
            }),

      recordBatchWithOutcomes: (items, additionalClaims) =>
        items.length === 0
          ? Effect.succeed({ autoPaused: [], outcomes: [], recordedCount: 0 })
          : Effect.gen(function* recordBatchFeedbackWithOutcomesOuter() {
              const organization = yield* currentOrganizationId;

              const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
                db,
                cipher,
                random,
                organization
              );

              return yield* db
                .transaction(() =>
                  recordBatchInTx(organization, orgKey, items, additionalClaims)
                )
                .pipe(Effect.orDie);
            }),

      recordUnsubscribe: (message, unsubscribe) =>
        Effect.gen(function* recordProviderUnsubscribeVoidOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          yield* db
            .transaction(() =>
              recordUnsubscribeInTx(organization, orgKey, message, unsubscribe)
            )
            .pipe(Effect.orDie);
        }),

      recordUnsubscribeWithOutcome: (message, unsubscribe) =>
        Effect.gen(function* recordProviderUnsubscribeOutcomeOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          return yield* db
            .transaction(() =>
              recordUnsubscribeInTx(organization, orgKey, message, unsubscribe)
            )
            .pipe(Effect.orDie);
        }),

      recordWithOutcomes: (message, feedback, additionalClaims) =>
        Effect.gen(function* recordSingleFeedbackWithOutcomesOuter() {
          const organization = yield* currentOrganizationId;

          const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          );

          return yield* db
            .transaction(() =>
              recordSingleInTx(
                organization,
                orgKey,
                message,
                feedback,
                additionalClaims
              )
            )
            .pipe(Effect.orDie);
        }),

      releaseMessage: (messageId) =>
        Effect.gen(function* releaseSnsMessage() {
          const organization = yield* currentOrganizationId;

          yield* db.execute(sql`
            delete from sns_messages
            where organization_id = ${organization}
              and message_id = ${messageId}
          `);
        }).pipe(Effect.orDie),
    };
  })
);
