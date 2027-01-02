import { createHash } from "node:crypto";

import {
  currentOrganizationId,
  makeClickBurstTracker,
  TrackingEvents,
} from "@repo/core";
import type {
  ClickTrackingContext,
  OpenTrackingContext,
  RecordedClickResult,
  RecordedOpenResult,
  RecordedTrackingEvent,
  TrackingEventInput,
} from "@repo/core";
import {
  canonicalizeTrackedClickUrl,
  classifyClickEvent,
  classifyMailboxProvider,
  ContactIdSchema,
  isLikelyMachineOpen,
} from "@repo/domain";
import type {
  AutomationRunId,
  CampaignId,
  ClickBotReason,
  ClickClassification,
  ClickRequestSignals,
  ContactId,
  MailboxProvider,
  OrganizationId,
  StepId,
} from "@repo/domain";
import { sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer } from "effect";

import { Database } from "../database.ts";

interface TrackingRecipientRow {
  readonly email: string | null;
  readonly provider_message_id: string | null;
  readonly opened_at: Date | null;
  readonly clicked_at: Date | null;
  readonly human_clicked_at: Date | null;
  readonly processed_at: Date | null;
}

interface BatchCampaignRecipientRow {
  readonly campaign_id: string;
  readonly clicked_at: Date | null;
  readonly contact_id: string;
  readonly email: string | null;
  readonly human_clicked_at: Date | null;
  readonly opened_at: Date | null;
  readonly processed_at: Date | null;
  readonly provider_message_id: string | null;
}

interface CampaignRecipientFlagUpdate {
  readonly campaign_id: CampaignId;
  readonly contact_id: ContactId;
  want_click: boolean;
  want_human_click: boolean;
  want_human_open: boolean;
  want_open: boolean;
}

interface TrackingAutomationDeliveryRow {
  readonly delivery_id: string | null;
  readonly provider_message_id: string | null;
  readonly opened_at: Date | null;
  readonly human_opened_at: Date | null;
  readonly clicked_at: Date | null;
  readonly human_clicked_at: Date | null;
  readonly sent_at: Date;
}

interface BatchAutomationDeliveryRow {
  readonly clicked_at: Date | null;
  readonly contact_id: string;
  readonly delivery_id: string | null;
  readonly human_clicked_at: Date | null;
  readonly human_opened_at: Date | null;
  readonly opened_at: Date | null;
  readonly provider_message_id: string | null;
  readonly run_id: string;
  readonly sent_at: Date;
  readonly step_id: string;
}

interface AutomationDeliveryFlagUpdate {
  readonly click_url_hashes: Set<string>;
  readonly contact_id: ContactId;
  readonly human_click_url_hashes: Set<string>;
  readonly run_id: AutomationRunId;
  readonly step_id: StepId;
  want_click: boolean;
  want_human_click: boolean;
  want_human_open: boolean;
  want_open: boolean;
}

const MAX_STORED_CLICKED_URL_HASHES = 100;

interface InsertedLinkClickRow {
  readonly inserted_human: boolean;
  readonly inserted_raw: boolean;
}

interface ContactEngagementDelta {
  clickedDelta: number;
  humanClickedDelta: number;
  humanOpenedDelta: number;
  openedDelta: number;
  touchedClick: boolean;
  touchedHumanClick: boolean;
  touchedHumanOpen: boolean;
  touchedOpen: boolean;
}

interface CampaignTotalsDelta {
  botClicks: number;
  clicked: number;
  humanClicked: number;
  opened: number;
  reviewClicks: number;
}

interface CampaignIspClickDelta {
  readonly campaignId: string;
  clicked: number;
  readonly mailboxProvider: MailboxProvider;
}

interface LinkClickTotals {
  botClicks: number;
  readonly campaignId: CampaignId;
  humanClicks: number;
  reviewClicks: number;
  totalClicks: number;
  uniqueClicks: number;
  uniqueHumanClicks: number;
  readonly url: string;
  readonly urlHash: string;
}

type CampaignTrackingEvent =
  | {
      readonly kind: "open";
      readonly receivedAt: DateTime.Utc;
      readonly target: {
        readonly campaignId: CampaignId;
        readonly contactId: ContactId;
        readonly organizationId: OrganizationId;
      };
      readonly userAgent: string | null;
    }
  | {
      readonly canaryCorrelated?: boolean | undefined;
      readonly kind: "click";
      readonly receivedAt: DateTime.Utc;
      readonly recentDistinctLinkCount?: number | undefined;
      readonly sequentialDomOrder?: boolean | undefined;
      readonly signals?: ClickRequestSignals | undefined;
      readonly target: {
        readonly campaignId: CampaignId;
        readonly canary?: boolean | undefined;
        readonly contactId: ContactId;
        readonly linkIndex?: number | undefined;
        readonly organizationId: OrganizationId;
        readonly url: string;
      };
    };

type AutomationTrackingEvent =
  | {
      readonly kind: "open";
      readonly receivedAt: DateTime.Utc;
      readonly target: {
        readonly automationRunId: AutomationRunId;
        readonly automationStepId: StepId;
        readonly contactId: ContactId;
        readonly organizationId: OrganizationId;
      };
      readonly userAgent: string | null;
    }
  | {
      readonly canaryCorrelated?: boolean | undefined;
      readonly kind: "click";
      readonly receivedAt: DateTime.Utc;
      readonly recentDistinctLinkCount?: number | undefined;
      readonly sequentialDomOrder?: boolean | undefined;
      readonly signals?: ClickRequestSignals | undefined;
      readonly target: {
        readonly automationRunId: AutomationRunId;
        readonly automationStepId: StepId;
        readonly canary?: boolean | undefined;
        readonly contactId: ContactId;
        readonly linkIndex?: number | undefined;
        readonly organizationId: OrganizationId;
        readonly url: string;
      };
    };

const hashTrackedUrl = (url: string) =>
  createHash("sha256").update(url, "utf-8").digest("hex");

const trackedUrlHashes = (url: string) => {
  const rawHash = hashTrackedUrl(url);
  const canonical = canonicalizeTrackedClickUrl(url);

  if (canonical === null || canonical === url) {
    return [rawHash] as const;
  }

  return [rawHash, hashTrackedUrl(canonical)] as const;
};

const compareStrings = (left: string, right: string) => {
  if (left < right) {
    return -1;
  }

  return left > right ? 1 : 0;
};

const lockContactsForKeyShare = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  contactIds: Iterable<ContactId>
) => {
  const sortedContactIds = [...new Set(contactIds)].toSorted(compareStrings);

  if (sortedContactIds.length === 0) {
    return Effect.void;
  }

  // WARNING: lock matched `contacts` rows FOR KEY SHARE in ascending ID order before locking `campaign_recipients` or `automation_deliveries` to match `ContactsLive.remove` (`contacts` FOR UPDATE -> child tables) and prevent AB-BA 40P01 deadlocks when inserting into `contact_engagement`.
  return db
    .execute(sql`
      select c.id
      from contacts as c
      inner join jsonb_array_elements_text(${JSON.stringify(sortedContactIds)}::jsonb) as k(id)
        on c.id = k.id
      where c.organization_id = ${organization}
      order by c.id asc
      for key share of c
    `)
    .pipe(Effect.asVoid);
};

const getOrCreateEngagementDelta = (
  map: Map<ContactId, ContactEngagementDelta>,
  contactId: ContactId
) => {
  const existing = map.get(contactId);

  if (existing !== undefined) {
    return existing;
  }

  const fresh: ContactEngagementDelta = {
    clickedDelta: 0,
    humanClickedDelta: 0,
    humanOpenedDelta: 0,
    openedDelta: 0,
    touchedClick: false,
    touchedHumanClick: false,
    touchedHumanOpen: false,
    touchedOpen: false,
  };

  map.set(contactId, fresh);

  return fresh;
};

const getOrCreateCampaignDelta = (
  map: Map<string, CampaignTotalsDelta>,
  campaignId: string
) => {
  const existing = map.get(campaignId);

  if (existing !== undefined) {
    return existing;
  }

  const fresh: CampaignTotalsDelta = {
    botClicks: 0,
    clicked: 0,
    humanClicked: 0,
    opened: 0,
    reviewClicks: 0,
  };

  map.set(campaignId, fresh);

  return fresh;
};

const markCampaignRecipientFlag = (
  updates: Map<string, CampaignRecipientFlagUpdate>,
  key: string,
  campaignId: CampaignId,
  contactId: ContactId,
  flag:
    | { readonly human: boolean; readonly kind: "open" }
    | { readonly human: boolean; readonly kind: "click" }
) => {
  const existing = updates.get(key);

  if (existing !== undefined) {
    if (flag.kind === "open") {
      existing.want_open = true;

      if (flag.human) {
        existing.want_human_open = true;
      }
    } else {
      existing.want_click = true;

      if (flag.human) {
        existing.want_human_click = true;
      }
    }

    return;
  }

  updates.set(key, {
    campaign_id: campaignId,
    contact_id: contactId,
    want_click: flag.kind === "click",
    want_human_click: flag.kind === "click" && flag.human,
    want_human_open: flag.kind === "open" && flag.human,
    want_open: flag.kind === "open",
  });
};

const computeCampaignRecipientFlagUpdates = (
  lockedRows: readonly BatchCampaignRecipientRow[],
  recipientUpdates: Map<string, CampaignRecipientFlagUpdate>,
  campaignDeltas: Map<string, CampaignTotalsDelta>,
  campaignIspClickDeltas: Map<string, CampaignIspClickDelta>,
  engagementByContact: Map<ContactId, ContactEngagementDelta>
) => {
  const toUpdate: {
    readonly campaign_id: string;
    readonly contact_id: string;
    readonly set_click: boolean;
    readonly set_human_click: boolean;
    readonly set_open: boolean;
  }[] = [];

  if (recipientUpdates.size === 0) {
    return toUpdate;
  }

  for (const row of lockedRows) {
    const target = recipientUpdates.get(`${row.campaign_id}:${row.contact_id}`);

    if (target === undefined) {
      continue;
    }

    const setOpen = target.want_open && row.opened_at === null;
    const setClick = target.want_click && row.clicked_at === null;

    const setHumanClick =
      target.want_human_click && row.human_clicked_at === null;

    if (!setOpen && !setClick && !setHumanClick) {
      continue;
    }

    toUpdate.push({
      campaign_id: row.campaign_id,
      contact_id: row.contact_id,
      set_click: setClick,
      set_human_click: setHumanClick,
      set_open: setOpen,
    });

    const campaignDelta = getOrCreateCampaignDelta(
      campaignDeltas,
      row.campaign_id
    );

    const engagementDelta = getOrCreateEngagementDelta(
      engagementByContact,
      ContactIdSchema.make(row.contact_id)
    );

    if (setOpen) {
      campaignDelta.opened += 1;
      engagementDelta.openedDelta += 1;

      if (target.want_human_open) {
        engagementDelta.humanOpenedDelta += 1;
      }
    }

    if (setClick) {
      campaignDelta.clicked += 1;
      engagementDelta.clickedDelta += 1;
    }

    if (setHumanClick) {
      campaignDelta.humanClicked += 1;
      engagementDelta.humanClickedDelta += 1;

      const provider = classifyMailboxProvider(row.email);
      const ispKey = `${row.campaign_id}:${provider}`;
      const existingIsp = campaignIspClickDeltas.get(ispKey);

      if (existingIsp === undefined) {
        campaignIspClickDeltas.set(ispKey, {
          campaignId: row.campaign_id,
          clicked: 1,
          mailboxProvider: provider,
        });
      } else {
        existingIsp.clicked += 1;
      }
    }
  }

  return toUpdate;
};

const markAutomationDeliveryFlag = (
  updates: Map<string, AutomationDeliveryFlagUpdate>,
  key: string,
  runId: AutomationRunId,
  stepId: StepId,
  contactId: ContactId,
  flag:
    | { readonly kind: "open"; readonly human: boolean }
    | {
        readonly human: boolean;
        readonly kind: "click";
        readonly urlHash: string;
      }
) => {
  const existing = updates.get(key);

  if (existing !== undefined) {
    if (flag.kind === "open") {
      existing.want_open = true;

      if (flag.human) {
        existing.want_human_open = true;
      }
    } else {
      existing.want_click = true;
      existing.click_url_hashes.add(flag.urlHash);

      if (flag.human) {
        existing.want_human_click = true;
        existing.human_click_url_hashes.add(flag.urlHash);
      }
    }

    return;
  }

  updates.set(key, {
    click_url_hashes:
      flag.kind === "click" ? new Set([flag.urlHash]) : new Set(),
    contact_id: contactId,
    human_click_url_hashes:
      flag.kind === "click" && flag.human ? new Set([flag.urlHash]) : new Set(),
    run_id: runId,
    step_id: stepId,
    want_click: flag.kind === "click",
    want_human_click: flag.kind === "click" && flag.human,
    want_human_open: flag.kind === "open" && flag.human,
    want_open: flag.kind === "open",
  });
};

const computeAutomationDeliveryFlagUpdates = (
  lockedRows: readonly BatchAutomationDeliveryRow[],
  deliveryUpdates: Map<string, AutomationDeliveryFlagUpdate>,
  engagementByContact: Map<ContactId, ContactEngagementDelta>
) => {
  const toUpdate: {
    readonly click_url_hashes: readonly string[];
    readonly contact_id: string;
    readonly human_click_url_hashes: readonly string[];
    readonly run_id: string;
    readonly set_click: boolean;
    readonly set_human_click: boolean;
    readonly set_human_open: boolean;
    readonly set_open: boolean;
    readonly step_id: string;
  }[] = [];

  if (deliveryUpdates.size === 0) {
    return toUpdate;
  }

  for (const row of lockedRows) {
    const target = deliveryUpdates.get(
      `${row.run_id}:${row.step_id}:${row.contact_id}`
    );

    if (target === undefined) {
      continue;
    }

    const setOpen = target.want_open && row.opened_at === null;
    const setHumanOpen = target.want_human_open && row.human_opened_at === null;
    const setClick = target.want_click && row.clicked_at === null;

    const setHumanClick =
      target.want_human_click && row.human_clicked_at === null;

    const hasUrlHashes = target.click_url_hashes.size > 0;
    const hasHumanUrlHashes = target.human_click_url_hashes.size > 0;

    if (
      !setOpen &&
      !setHumanOpen &&
      !setClick &&
      !setHumanClick &&
      !hasUrlHashes &&
      !hasHumanUrlHashes
    ) {
      continue;
    }

    toUpdate.push({
      click_url_hashes: [...target.click_url_hashes],
      contact_id: row.contact_id,
      human_click_url_hashes: [...target.human_click_url_hashes],
      run_id: row.run_id,
      set_click: setClick,
      set_human_click: setHumanClick,
      set_human_open: setHumanOpen,
      set_open: setOpen,
      step_id: row.step_id,
    });

    const engagementDelta = getOrCreateEngagementDelta(
      engagementByContact,
      ContactIdSchema.make(row.contact_id)
    );

    if (setOpen) {
      engagementDelta.openedDelta += 1;
    }

    if (setHumanOpen) {
      engagementDelta.humanOpenedDelta += 1;
    }

    if (setClick) {
      engagementDelta.clickedDelta += 1;
    }

    if (setHumanClick) {
      engagementDelta.humanClickedDelta += 1;
    }
  }

  return toUpdate;
};

const accumulateBatchLinkClick = (
  recipientLinkPairs: Map<
    string,
    {
      readonly campaign_id: CampaignId;
      readonly contact_id: ContactId;
      readonly url_hash: string;
      want_human: boolean;
    }
  >,
  linkTotalsByKey: Map<string, LinkClickTotals>,
  input: {
    readonly campaignId: CampaignId;
    readonly classification: ClickClassification;
    readonly contactId: ContactId;
    readonly url: string;
  }
) => {
  const isHuman = input.classification === "human";
  const urlHash = hashTrackedUrl(input.url);
  const recipientLinkKey = `${input.campaignId}:${input.contactId}:${urlHash}`;
  const existingPair = recipientLinkPairs.get(recipientLinkKey);

  if (existingPair === undefined) {
    recipientLinkPairs.set(recipientLinkKey, {
      campaign_id: input.campaignId,
      contact_id: input.contactId,
      url_hash: urlHash,
      want_human: isHuman,
    });
  } else if (isHuman) {
    existingPair.want_human = true;
  }

  const linkKey = `${input.campaignId}:${urlHash}`;
  const existingLink = linkTotalsByKey.get(linkKey);

  if (existingLink === undefined) {
    linkTotalsByKey.set(linkKey, {
      botClicks: input.classification === "bot" ? 1 : 0,
      campaignId: input.campaignId,
      humanClicks: isHuman ? 1 : 0,
      reviewClicks: input.classification === "review" ? 1 : 0,
      totalClicks: 1,
      uniqueClicks: 0,
      uniqueHumanClicks: 0,
      url: input.url,
      urlHash,
    });

    return;
  }

  existingLink.totalClicks += 1;

  if (isHuman) {
    existingLink.humanClicks += 1;
  } else if (input.classification === "bot") {
    existingLink.botClicks += 1;
  } else {
    existingLink.reviewClicks += 1;
  }
};

const addClassificationTotalsDelta = (
  campaignDeltas: Map<string, CampaignTotalsDelta>,
  campaignId: CampaignId,
  classification: ClickClassification
) => {
  if (classification === "bot") {
    getOrCreateCampaignDelta(campaignDeltas, campaignId).botClicks += 1;
  } else if (classification === "review") {
    getOrCreateCampaignDelta(campaignDeltas, campaignId).reviewClicks += 1;
  }
};

const buildContactEngagementCte = (
  organization: OrganizationId,
  engagementByContact: Map<ContactId, ContactEngagementDelta>
) => {
  if (engagementByContact.size === 0) {
    return null;
  }

  const sortedEntries = [...engagementByContact.entries()].toSorted(
    ([left], [right]) => compareStrings(left, right)
  );

  const sortedEngagement = sortedEntries.map(([contact_id, delta]) => ({
    clicked_delta: delta.clickedDelta,
    contact_id,
    human_clicked_delta: delta.humanClickedDelta,
    human_opened_delta: delta.humanOpenedDelta,
    opened_delta: delta.openedDelta,
    touched_click: delta.touchedClick,
    touched_human_click: delta.touchedHumanClick,
    touched_human_open: delta.touchedHumanOpen,
    touched_open: delta.touchedOpen,
  }));

  const humanClickedContactIds: ContactId[] = [];

  for (const [contactId, delta] of sortedEntries) {
    if (delta.touchedHumanClick) {
      humanClickedContactIds.push(contactId);
    }
  }

  const upsertCte = sql`
    upserted_contact_engagement as (
      insert into contact_engagement (
        organization_id,
        contact_id,
        opened_count,
        clicked_count,
        human_opened_count,
        human_clicked_count,
        last_opened_at,
        last_clicked_at,
        last_human_opened_at,
        last_human_clicked_at
      )
      select
        ${organization},
        c.id,
        x.opened_delta,
        x.clicked_delta,
        x.human_opened_delta,
        x.human_clicked_delta,
        case when x.touched_open then now() else null end,
        case when x.touched_click then now() else null end,
        case when x.touched_human_open then now() else null end,
        case when x.touched_human_click then now() else null end
      from jsonb_to_recordset(${JSON.stringify(sortedEngagement)}::jsonb) as x(
        contact_id text,
        opened_delta int,
        clicked_delta int,
        human_opened_delta int,
        human_clicked_delta int,
        touched_open boolean,
        touched_click boolean,
        touched_human_open boolean,
        touched_human_click boolean
      )
      join contacts c
        on c.organization_id = ${organization}
        and c.id = x.contact_id
      order by c.id asc
      on conflict (contact_id) do update
        set opened_count = contact_engagement.opened_count + excluded.opened_count,
          clicked_count = contact_engagement.clicked_count + excluded.clicked_count,
          human_opened_count = contact_engagement.human_opened_count + excluded.human_opened_count,
          human_clicked_count = contact_engagement.human_clicked_count + excluded.human_clicked_count,
          last_opened_at = case
            when excluded.last_opened_at is not null
              then greatest(
                coalesce(contact_engagement.last_opened_at, excluded.last_opened_at),
                excluded.last_opened_at
              )
            else contact_engagement.last_opened_at
          end,
          last_clicked_at = case
            when excluded.last_clicked_at is not null
              then greatest(
                coalesce(contact_engagement.last_clicked_at, excluded.last_clicked_at),
                excluded.last_clicked_at
              )
            else contact_engagement.last_clicked_at
          end,
          last_human_opened_at = case
            when excluded.last_human_opened_at is not null
              then greatest(
                coalesce(contact_engagement.last_human_opened_at, excluded.last_human_opened_at),
                excluded.last_human_opened_at
              )
            else contact_engagement.last_human_opened_at
          end,
          last_human_clicked_at = case
            when excluded.last_human_clicked_at is not null
              then greatest(
                coalesce(contact_engagement.last_human_clicked_at, excluded.last_human_clicked_at),
                excluded.last_human_clicked_at
              )
            else contact_engagement.last_human_clicked_at
          end,
          updated_at = now()
    )
  `;

  if (humanClickedContactIds.length === 0) {
    return upsertCte;
  }

  return sql`${upsertCte},
    doomed_sunset_warnings as (
      select contact_id
      from contact_sunset_warnings
      where organization_id = ${organization}
        and contact_id in (
          select value
          from jsonb_array_elements_text(${JSON.stringify(humanClickedContactIds)}::jsonb) as t(value)
        )
      order by contact_id asc
      for update
    ),
    cleared_sunset_warnings as (
      delete from contact_sunset_warnings as csw
      using doomed_sunset_warnings as d
      where csw.organization_id = ${organization}
        and csw.contact_id = d.contact_id
    )
  `;
};

const buildCampaignTotalsCtes = (
  organization: OrganizationId,
  campaignDeltas: Map<string, CampaignTotalsDelta>
) => {
  if (campaignDeltas.size === 0) {
    return null;
  }

  const sortedTotals = [...campaignDeltas.entries()]
    .toSorted(([left], [right]) => compareStrings(left, right))
    .map(([campaign_id, delta]) => ({
      bot_clicks: delta.botClicks,
      campaign_id,
      clicked: delta.clicked,
      human_clicked: delta.humanClicked,
      opened: delta.opened,
      review_clicks: delta.reviewClicks,
    }));

  return sql`
    totals_deltas as (
      select
        x.campaign_id,
        x.opened,
        x.clicked,
        x.human_clicked,
        x.bot_clicks,
        x.review_clicks
      from jsonb_to_recordset(${JSON.stringify(sortedTotals)}::jsonb) as x(
        campaign_id text,
        opened int,
        clicked int,
        human_clicked int,
        bot_clicks int,
        review_clicks int
      )
      order by x.campaign_id asc
    ),
    updated_totals as (
      update campaign_totals as ct
      set opened = ct.opened + d.opened,
        clicked = ct.clicked + d.clicked,
        human_clicked = ct.human_clicked + d.human_clicked,
        bot_clicks = ct.bot_clicks + d.bot_clicks,
        review_clicks = ct.review_clicks + d.review_clicks,
        updated_at = now()
      from totals_deltas as d
      where ct.organization_id = ${organization}
        and ct.campaign_id = d.campaign_id
      returning ct.campaign_id
    ),
    inserted_totals as (
      insert into campaign_totals (
        organization_id,
        campaign_id,
        opened,
        clicked,
        human_clicked,
        bot_clicks,
        review_clicks
      )
      select
        ${organization},
        d.campaign_id,
        d.opened,
        greatest(d.clicked, d.human_clicked),
        d.human_clicked,
        d.bot_clicks,
        d.review_clicks
      from totals_deltas as d
      where not exists (
        select 1 from updated_totals as u where u.campaign_id = d.campaign_id
      )
      order by d.campaign_id asc
      on conflict (campaign_id) do update
        set opened = campaign_totals.opened + excluded.opened,
          clicked = campaign_totals.clicked + coalesce(
            (
              select d.clicked
              from totals_deltas as d
              where d.campaign_id = campaign_totals.campaign_id
            ),
            0
          ),
          human_clicked = campaign_totals.human_clicked + excluded.human_clicked,
          bot_clicks = campaign_totals.bot_clicks + excluded.bot_clicks,
          review_clicks = campaign_totals.review_clicks + excluded.review_clicks,
          updated_at = now()
    )
  `;
};

const buildCampaignIspTotalsCte = (
  organization: OrganizationId,
  campaignIspClickDeltas: Map<string, CampaignIspClickDelta>
) => {
  if (campaignIspClickDeltas.size === 0) {
    return null;
  }

  const sortedIspClicks = [...campaignIspClickDeltas.values()]
    .toSorted(
      (left, right) =>
        compareStrings(left.campaignId, right.campaignId) ||
        compareStrings(left.mailboxProvider, right.mailboxProvider)
    )
    .map((delta) => ({
      campaign_id: delta.campaignId,
      clicked: delta.clicked,
      mailbox_provider: delta.mailboxProvider,
    }));

  return sql`
    upserted_isp_totals as (
      insert into campaign_isp_totals (
        organization_id,
        campaign_id,
        mailbox_provider,
        clicked
      )
      select ${organization}, x.campaign_id, x.mailbox_provider, x.clicked
      from jsonb_to_recordset(${JSON.stringify(sortedIspClicks)}::jsonb) as x(
        campaign_id text,
        mailbox_provider text,
        clicked int
      )
      order by x.campaign_id asc, x.mailbox_provider asc
      on conflict (organization_id, campaign_id, mailbox_provider) do update
        set clicked = campaign_isp_totals.clicked + excluded.clicked,
          updated_at = now()
    )
  `;
};

const buildCampaignLinkClicksCtes = (
  organization: OrganizationId,
  recipientLinkPairs: Map<
    string,
    {
      readonly campaign_id: CampaignId;
      readonly contact_id: ContactId;
      readonly url_hash: string;
      want_human: boolean;
    }
  >,
  linkTotalsByKey: Map<string, LinkClickTotals>
) => {
  if (recipientLinkPairs.size === 0) {
    return null;
  }

  const sortedRecipientLinks = [...recipientLinkPairs.values()].toSorted(
    (left, right) =>
      compareStrings(left.campaign_id, right.campaign_id) ||
      compareStrings(left.contact_id, right.contact_id) ||
      compareStrings(left.url_hash, right.url_hash)
  );

  const sortedLinkTotals = [...linkTotalsByKey.values()]
    .toSorted(
      (left, right) =>
        compareStrings(left.campaignId, right.campaignId) ||
        compareStrings(left.urlHash, right.urlHash)
    )
    .map((entry) => ({
      bot_clicks: entry.botClicks,
      campaign_id: entry.campaignId,
      human_clicks: entry.humanClicks,
      review_clicks: entry.reviewClicks,
      total_clicks: entry.totalClicks,
      url: entry.url,
      url_hash: entry.urlHash,
    }));

  return sql`
    inserted_recipient_links as (
      insert into campaign_recipient_link_clicks (
        organization_id,
        campaign_id,
        contact_id,
        url_hash,
        first_human_clicked_at
      )
      select
        ${organization},
        x.campaign_id,
        x.contact_id,
        x.url_hash,
        case when x.want_human then now() else null end
      from jsonb_to_recordset(${JSON.stringify(sortedRecipientLinks)}::jsonb) as x(
        campaign_id text,
        contact_id text,
        url_hash text,
        want_human boolean
      )
      order by x.campaign_id asc, x.contact_id asc, x.url_hash asc
      on conflict (organization_id, campaign_id, contact_id, url_hash) do update
        set first_human_clicked_at = coalesce(
          campaign_recipient_link_clicks.first_human_clicked_at,
          excluded.first_human_clicked_at
        )
        where campaign_recipient_link_clicks.first_human_clicked_at is null
          and excluded.first_human_clicked_at is not null
      returning
        campaign_id,
        url_hash,
        (xmax = 0) as inserted_raw,
        (first_human_clicked_at is not null) as inserted_human
    ),
    link_dedup as (
      select
        campaign_id,
        url_hash,
        count(*) filter (where inserted_raw)::int as unique_clicks,
        count(*) filter (where inserted_human)::int as unique_human_clicks
      from inserted_recipient_links
      group by campaign_id, url_hash
    ),
    link_deltas as (
      select
        x.campaign_id,
        x.url_hash,
        x.url,
        x.total_clicks,
        coalesce(ld.unique_clicks, 0) as unique_clicks,
        x.human_clicks,
        coalesce(ld.unique_human_clicks, 0) as unique_human_clicks,
        x.bot_clicks,
        x.review_clicks
      from jsonb_to_recordset(${JSON.stringify(sortedLinkTotals)}::jsonb) as x(
        campaign_id text,
        url_hash text,
        url text,
        total_clicks int,
        human_clicks int,
        bot_clicks int,
        review_clicks int
      )
      left join link_dedup as ld
        on ld.campaign_id = x.campaign_id
        and ld.url_hash = x.url_hash
      order by x.campaign_id asc, x.url_hash asc
    ),
    updated_link_totals as (
      update campaign_link_clicks as clc
      set total_clicks = clc.total_clicks + d.total_clicks,
        unique_clicks = clc.unique_clicks + d.unique_clicks,
        human_clicks = clc.human_clicks + d.human_clicks,
        unique_human_clicks = clc.unique_human_clicks + d.unique_human_clicks,
        bot_clicks = clc.bot_clicks + d.bot_clicks,
        review_clicks = clc.review_clicks + d.review_clicks,
        updated_at = now()
      from link_deltas as d
      where clc.organization_id = ${organization}
        and clc.campaign_id = d.campaign_id
        and clc.url_hash = d.url_hash
      returning clc.campaign_id, clc.url_hash
    ),
    inserted_link_totals as (
      insert into campaign_link_clicks (
        organization_id,
        campaign_id,
        url_hash,
        url,
        total_clicks,
        unique_clicks,
        human_clicks,
        unique_human_clicks,
        bot_clicks,
        review_clicks
      )
      select
        ${organization},
        d.campaign_id,
        d.url_hash,
        d.url,
        greatest(d.total_clicks, d.unique_clicks, d.human_clicks, d.unique_human_clicks),
        greatest(d.unique_clicks, d.unique_human_clicks),
        greatest(d.human_clicks, d.unique_human_clicks),
        d.unique_human_clicks,
        d.bot_clicks,
        d.review_clicks
      from link_deltas as d
      where not exists (
        select 1
        from updated_link_totals as u
        where u.campaign_id = d.campaign_id
          and u.url_hash = d.url_hash
      )
      order by d.campaign_id asc, d.url_hash asc
      on conflict (organization_id, campaign_id, url_hash) do update
        set total_clicks = campaign_link_clicks.total_clicks + coalesce(
            (
              select d.total_clicks
              from link_deltas as d
              where d.campaign_id = campaign_link_clicks.campaign_id
                and d.url_hash = campaign_link_clicks.url_hash
            ),
            0
          ),
          unique_clicks = campaign_link_clicks.unique_clicks + coalesce(
            (
              select d.unique_clicks
              from link_deltas as d
              where d.campaign_id = campaign_link_clicks.campaign_id
                and d.url_hash = campaign_link_clicks.url_hash
            ),
            0
          ),
          human_clicks = campaign_link_clicks.human_clicks + coalesce(
            (
              select d.human_clicks
              from link_deltas as d
              where d.campaign_id = campaign_link_clicks.campaign_id
                and d.url_hash = campaign_link_clicks.url_hash
            ),
            0
          ),
          unique_human_clicks = campaign_link_clicks.unique_human_clicks + excluded.unique_human_clicks,
          bot_clicks = campaign_link_clicks.bot_clicks + excluded.bot_clicks,
          review_clicks = campaign_link_clicks.review_clicks + excluded.review_clicks,
          updated_at = now()
    )
  `;
};

const buildCampaignBatchWriteSql = (input: {
  readonly campaignDeltas: Map<string, CampaignTotalsDelta>;
  readonly campaignIspClickDeltas: Map<string, CampaignIspClickDelta>;
  readonly deliveryRows: readonly {
    readonly bot_reasons: readonly ClickBotReason[] | null;
    readonly bot_score: number | null;
    readonly campaign_id: CampaignId;
    readonly click_classification: ClickClassification | null;
    readonly contact_id: ContactId;
    readonly kind: "opened" | "clicked";
    readonly likely_machine_open: boolean | null;
    readonly provider_message_id: string | null;
    readonly url: string | null;
  }[];
  readonly engagementByContact: Map<ContactId, ContactEngagementDelta>;
  readonly inlineEngagement: boolean;
  readonly linkTotalsByKey: Map<string, LinkClickTotals>;
  readonly organization: OrganizationId;
  readonly recipientFlagUpdates: readonly {
    readonly campaign_id: string;
    readonly contact_id: string;
    readonly set_click: boolean;
    readonly set_human_click: boolean;
    readonly set_open: boolean;
  }[];
  readonly recipientLinkPairs: Map<
    string,
    {
      readonly campaign_id: CampaignId;
      readonly contact_id: ContactId;
      readonly url_hash: string;
      want_human: boolean;
    }
  >;
}) => {
  const ctes = [
    sql`
      inserted_delivery_events as (
        insert into delivery_events (
          organization_id,
          campaign_id,
          contact_id,
          kind,
          provider_message_id,
          url,
          likely_machine_open,
          click_classification,
          bot_score,
          bot_reasons
        )
        select
          ${input.organization},
          x.campaign_id,
          x.contact_id,
          x.kind,
          x.provider_message_id,
          x.url,
          x.likely_machine_open,
          x.click_classification,
          x.bot_score,
          x.bot_reasons
        from jsonb_to_recordset(${JSON.stringify(input.deliveryRows)}::jsonb) as x(
          campaign_id text,
          contact_id text,
          kind text,
          provider_message_id text,
          url text,
          likely_machine_open boolean,
          click_classification text,
          bot_score int,
          bot_reasons jsonb
        )
      )
    `,
  ];

  if (input.recipientFlagUpdates.length > 0) {
    ctes.push(sql`
      updated_recipients as (
        update campaign_recipients cr
        set
          opened_at = case when t.set_open then coalesce(cr.opened_at, now()) else cr.opened_at end,
          clicked_at = case when t.set_click then coalesce(cr.clicked_at, now()) else cr.clicked_at end,
          human_clicked_at = case when t.set_human_click then coalesce(cr.human_clicked_at, now()) else cr.human_clicked_at end
        from jsonb_to_recordset(${JSON.stringify(input.recipientFlagUpdates)}::jsonb) as t(
          campaign_id text,
          contact_id text,
          set_open boolean,
          set_click boolean,
          set_human_click boolean
        )
        where cr.organization_id = ${input.organization}
          and cr.campaign_id = t.campaign_id
          and cr.contact_id = t.contact_id
      )
    `);
  }

  const optionalCtes = [
    buildCampaignTotalsCtes(input.organization, input.campaignDeltas),
    buildCampaignIspTotalsCte(input.organization, input.campaignIspClickDeltas),
    buildCampaignLinkClicksCtes(
      input.organization,
      input.recipientLinkPairs,
      input.linkTotalsByKey
    ),
    input.inlineEngagement
      ? buildContactEngagementCte(input.organization, input.engagementByContact)
      : null,
  ];

  for (const cte of optionalCtes) {
    if (cte !== null) {
      ctes.push(cte);
    }
  }

  return sql`with ${sql.join(ctes, sql`, `)} select 1`;
};

const persistCampaignBatch = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  events: readonly CampaignTrackingEvent[],
  engagementByContact: Map<ContactId, ContactEngagementDelta>,
  recorded: RecordedTrackingEvent[],
  inlineEngagement: boolean
) =>
  Effect.gen(function* runCampaignBatch() {
    const recipientPairs = new Map<
      string,
      { readonly campaign_id: CampaignId; readonly contact_id: ContactId }
    >();

    for (const event of events) {
      const key = `${event.target.campaignId}:${event.target.contactId}`;

      if (!recipientPairs.has(key)) {
        recipientPairs.set(key, {
          campaign_id: event.target.campaignId,
          contact_id: event.target.contactId,
        });
      }
    }

    const sortedRecipients = [...recipientPairs.values()].toSorted(
      (left, right) =>
        compareStrings(left.campaign_id, right.campaign_id) ||
        compareStrings(left.contact_id, right.contact_id)
    );

    // WARNING: lock matched `campaign_recipients` rows in ascending PK order here (strictly after `lockContactsForKeyShare`) so we avoid a second read and prevent AB-BA deadlocks across concurrent tracking batches.
    const { rows: foundRecipients } =
      yield* db.execute<BatchCampaignRecipientRow>(sql`
        select
          cr.campaign_id,
          cr.contact_id,
          cr.email,
          cr.provider_message_id,
          cr.processed_at,
          cr.opened_at,
          cr.clicked_at,
          cr.human_clicked_at
        from campaign_recipients cr
        join organizations o
          on o.id = cr.organization_id
          and o.deleting_at is null
        join jsonb_to_recordset(${JSON.stringify(sortedRecipients)}::jsonb) as t(
          campaign_id text,
          contact_id text
        )
          on cr.campaign_id = t.campaign_id
          and cr.contact_id = t.contact_id
        where cr.organization_id = ${organization}
        order by cr.campaign_id asc, cr.contact_id asc
        for no key update of cr
      `);

    if (foundRecipients.length === 0) {
      return;
    }

    const recipientByKey = new Map(
      foundRecipients.map((row) => [
        `${row.campaign_id}:${row.contact_id}`,
        row,
      ])
    );

    const deliveryRows: {
      readonly bot_reasons: readonly ClickBotReason[] | null;
      readonly bot_score: number | null;
      readonly campaign_id: CampaignId;
      readonly click_classification: ClickClassification | null;
      readonly contact_id: ContactId;
      readonly kind: "opened" | "clicked";
      readonly likely_machine_open: boolean | null;
      readonly provider_message_id: string | null;
      readonly url: string | null;
    }[] = [];

    const recipientUpdates = new Map<string, CampaignRecipientFlagUpdate>();
    const campaignDeltas = new Map<string, CampaignTotalsDelta>();

    const recipientLinkPairs = new Map<
      string,
      {
        readonly campaign_id: CampaignId;
        readonly contact_id: ContactId;
        readonly url_hash: string;
        want_human: boolean;
      }
    >();

    const linkTotalsByKey = new Map<string, LinkClickTotals>();

    for (const event of events) {
      const recipientKey = `${event.target.campaignId}:${event.target.contactId}`;
      const recipient = recipientByKey.get(recipientKey);

      if (recipient === undefined) {
        continue;
      }

      if (event.kind === "open") {
        const engagement = getOrCreateEngagementDelta(
          engagementByContact,
          event.target.contactId
        );

        const likelyMachineOpen = isLikelyMachineOpen({
          openedAt: event.receivedAt,
          sentAt:
            recipient.processed_at === null
              ? null
              : DateTime.fromDateUnsafe(recipient.processed_at),
          userAgent: event.userAgent,
        });

        deliveryRows.push({
          bot_reasons: null,
          bot_score: null,
          campaign_id: event.target.campaignId,
          click_classification: null,
          contact_id: event.target.contactId,
          kind: "opened",
          likely_machine_open: likelyMachineOpen,
          provider_message_id: recipient.provider_message_id,
          url: null,
        });

        if (recipient.opened_at === null) {
          markCampaignRecipientFlag(
            recipientUpdates,
            recipientKey,
            event.target.campaignId,
            event.target.contactId,
            { human: !likelyMachineOpen, kind: "open" }
          );
        }

        engagement.touchedOpen = true;

        if (!likelyMachineOpen) {
          engagement.touchedHumanOpen = true;
        }

        recorded.push({
          campaignId: event.target.campaignId,
          contactId: event.target.contactId,
          kind: "open",
          likelyMachineOpen,
        });

        continue;
      }

      const isCanary = event.target.canary === true;

      const classified = classifyClickEvent({
        canaryCorrelated: event.canaryCorrelated,
        clickedAt: event.receivedAt,
        isCanaryLink: isCanary,
        recentDistinctLinkCount: event.recentDistinctLinkCount,
        sentAt:
          recipient.processed_at === null
            ? null
            : DateTime.fromDateUnsafe(recipient.processed_at),
        sequentialDomOrder: event.sequentialDomOrder,
        signals: event.signals,
      });

      const isHuman = classified.classification === "human";

      deliveryRows.push({
        bot_reasons: classified.botReasons,
        bot_score: classified.botScore,
        campaign_id: event.target.campaignId,
        click_classification: classified.classification,
        contact_id: event.target.contactId,
        kind: "clicked",
        likely_machine_open: null,
        provider_message_id: recipient.provider_message_id,
        url: event.target.url,
      });

      addClassificationTotalsDelta(
        campaignDeltas,
        event.target.campaignId,
        classified.classification
      );

      if (!isCanary) {
        if (
          recipient.clicked_at === null ||
          (isHuman && recipient.human_clicked_at === null)
        ) {
          markCampaignRecipientFlag(
            recipientUpdates,
            recipientKey,
            event.target.campaignId,
            event.target.contactId,
            { human: isHuman, kind: "click" }
          );
        }

        accumulateBatchLinkClick(recipientLinkPairs, linkTotalsByKey, {
          campaignId: event.target.campaignId,
          classification: classified.classification,
          contactId: event.target.contactId,
          url: event.target.url,
        });

        const engagement = getOrCreateEngagementDelta(
          engagementByContact,
          event.target.contactId
        );

        engagement.touchedClick = true;

        if (isHuman) {
          engagement.touchedHumanClick = true;
        }
      }

      recorded.push({
        botReasons: classified.botReasons,
        botScore: classified.botScore,
        campaignId: event.target.campaignId,
        classification: classified.classification,
        contactId: event.target.contactId,
        kind: "click",
        url: event.target.url,
      });
    }

    if (deliveryRows.length === 0) {
      return;
    }

    const campaignIspClickDeltas = new Map<string, CampaignIspClickDelta>();

    const recipientFlagUpdates = computeCampaignRecipientFlagUpdates(
      foundRecipients,
      recipientUpdates,
      campaignDeltas,
      campaignIspClickDeltas,
      engagementByContact
    );

    yield* db.execute(
      buildCampaignBatchWriteSql({
        campaignDeltas,
        campaignIspClickDeltas,
        deliveryRows,
        engagementByContact,
        inlineEngagement,
        linkTotalsByKey,
        organization,
        recipientFlagUpdates,
        recipientLinkPairs,
      })
    );
  });

const persistAutomationBatch = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  events: readonly AutomationTrackingEvent[],
  engagementByContact: Map<ContactId, ContactEngagementDelta>,
  recorded: RecordedTrackingEvent[],
  inlineEngagement: boolean
) =>
  Effect.gen(function* runAutomationBatch() {
    const deliveryKeys = new Map<
      string,
      {
        readonly contact_id: ContactId;
        readonly run_id: AutomationRunId;
        readonly step_id: StepId;
      }
    >();

    for (const event of events) {
      const key = `${event.target.automationRunId}:${event.target.automationStepId}:${event.target.contactId}`;

      if (!deliveryKeys.has(key)) {
        deliveryKeys.set(key, {
          contact_id: event.target.contactId,
          run_id: event.target.automationRunId,
          step_id: event.target.automationStepId,
        });
      }
    }

    const sortedKeys = [...deliveryKeys.values()].toSorted(
      (left, right) =>
        compareStrings(left.run_id, right.run_id) ||
        compareStrings(left.step_id, right.step_id) ||
        compareStrings(left.contact_id, right.contact_id)
    );

    // WARNING: lock matched `automation_deliveries` rows in ascending PK order here (strictly after `lockContactsForKeyShare`) so we avoid a second read and prevent AB-BA deadlocks across concurrent tracking batches.
    const { rows: foundDeliveries } =
      yield* db.execute<BatchAutomationDeliveryRow>(sql`
        select
          ad.run_id,
          ad.step_id,
          ad.contact_id,
          ad.delivery_id,
          ad.provider_message_id,
          ad.sent_at,
          ad.opened_at,
          ad.human_opened_at,
          ad.clicked_at,
          ad.human_clicked_at
        from automation_deliveries ad
        join organizations o
          on o.id = ad.organization_id
          and o.deleting_at is null
        join jsonb_to_recordset(${JSON.stringify(sortedKeys)}::jsonb) as t(
          run_id text,
          step_id text,
          contact_id text
        )
          on ad.run_id = t.run_id
          and ad.step_id = t.step_id
          and ad.contact_id = t.contact_id
        where ad.organization_id = ${organization}
        order by ad.run_id asc, ad.step_id asc, ad.contact_id asc
        for no key update of ad
      `);

    if (foundDeliveries.length === 0) {
      return;
    }

    const deliveryByKey = new Map(
      foundDeliveries.map((row) => [
        `${row.run_id}:${row.step_id}:${row.contact_id}`,
        row,
      ])
    );

    const deliveryRows: {
      readonly automation_run_id: AutomationRunId;
      readonly automation_step_id: StepId;
      readonly bot_reasons: readonly ClickBotReason[] | null;
      readonly bot_score: number | null;
      readonly click_classification: ClickClassification | null;
      readonly contact_id: ContactId;
      readonly kind: "opened" | "clicked";
      readonly likely_machine_open: boolean | null;
      readonly provider_message_id: string | null;
      readonly url: string | null;
    }[] = [];

    const deliveryUpdates = new Map<string, AutomationDeliveryFlagUpdate>();

    for (const event of events) {
      const deliveryKey = `${event.target.automationRunId}:${event.target.automationStepId}:${event.target.contactId}`;
      const delivery = deliveryByKey.get(deliveryKey);

      if (delivery === undefined) {
        continue;
      }

      if (event.kind === "open") {
        const engagement = getOrCreateEngagementDelta(
          engagementByContact,
          event.target.contactId
        );

        const likelyMachineOpen = isLikelyMachineOpen({
          openedAt: event.receivedAt,
          sentAt: DateTime.fromDateUnsafe(delivery.sent_at),
          userAgent: event.userAgent,
        });

        deliveryRows.push({
          automation_run_id: event.target.automationRunId,
          automation_step_id: event.target.automationStepId,
          bot_reasons: null,
          bot_score: null,
          click_classification: null,
          contact_id: event.target.contactId,
          kind: "opened",
          likely_machine_open: likelyMachineOpen,
          provider_message_id: delivery.provider_message_id,
          url: null,
        });

        if (
          delivery.opened_at === null ||
          (!likelyMachineOpen && delivery.human_opened_at === null)
        ) {
          markAutomationDeliveryFlag(
            deliveryUpdates,
            deliveryKey,
            event.target.automationRunId,
            event.target.automationStepId,
            event.target.contactId,
            { human: !likelyMachineOpen, kind: "open" }
          );
        }

        engagement.touchedOpen = true;

        if (!likelyMachineOpen) {
          engagement.touchedHumanOpen = true;
        }

        recorded.push({
          automationRunId: event.target.automationRunId,
          automationStepId: event.target.automationStepId,
          contactId: event.target.contactId,
          deliveryId: delivery.delivery_id,
          kind: "open",
          likelyMachineOpen,
        });

        continue;
      }

      const isCanary = event.target.canary === true;

      const classified = classifyClickEvent({
        canaryCorrelated: event.canaryCorrelated,
        clickedAt: event.receivedAt,
        isCanaryLink: isCanary,
        recentDistinctLinkCount: event.recentDistinctLinkCount,
        sentAt: DateTime.fromDateUnsafe(delivery.sent_at),
        sequentialDomOrder: event.sequentialDomOrder,
        signals: event.signals,
      });

      const isHuman = classified.classification === "human";

      deliveryRows.push({
        automation_run_id: event.target.automationRunId,
        automation_step_id: event.target.automationStepId,
        bot_reasons: classified.botReasons,
        bot_score: classified.botScore,
        click_classification: classified.classification,
        contact_id: event.target.contactId,
        kind: "clicked",
        likely_machine_open: null,
        provider_message_id: delivery.provider_message_id,
        url: event.target.url,
      });

      if (!isCanary) {
        for (const urlHash of trackedUrlHashes(event.target.url)) {
          markAutomationDeliveryFlag(
            deliveryUpdates,
            deliveryKey,
            event.target.automationRunId,
            event.target.automationStepId,
            event.target.contactId,
            {
              human: isHuman,
              kind: "click",
              urlHash,
            }
          );
        }

        const engagement = getOrCreateEngagementDelta(
          engagementByContact,
          event.target.contactId
        );

        engagement.touchedClick = true;

        if (isHuman) {
          engagement.touchedHumanClick = true;
        }
      }

      recorded.push({
        automationRunId: event.target.automationRunId,
        automationStepId: event.target.automationStepId,
        botReasons: classified.botReasons,
        botScore: classified.botScore,
        classification: classified.classification,
        contactId: event.target.contactId,
        deliveryId: delivery.delivery_id,
        kind: "click",
        url: event.target.url,
      });
    }

    if (deliveryRows.length === 0) {
      return;
    }

    const deliveryFlagUpdates = computeAutomationDeliveryFlagUpdates(
      foundDeliveries,
      deliveryUpdates,
      engagementByContact
    );

    const ctes = [
      sql`
        inserted_delivery_events as (
          insert into delivery_events (
            organization_id,
            automation_run_id,
            automation_step_id,
            contact_id,
            kind,
            provider_message_id,
            url,
            likely_machine_open,
            click_classification,
            bot_score,
            bot_reasons
          )
          select
            ${organization},
            x.automation_run_id,
            x.automation_step_id,
            x.contact_id,
            x.kind,
            x.provider_message_id,
            x.url,
            x.likely_machine_open,
            x.click_classification,
            x.bot_score,
            x.bot_reasons
          from jsonb_to_recordset(${JSON.stringify(deliveryRows)}::jsonb) as x(
            automation_run_id text,
            automation_step_id text,
            contact_id text,
            kind text,
            provider_message_id text,
            url text,
            likely_machine_open boolean,
            click_classification text,
            bot_score int,
            bot_reasons jsonb
          )
        )
      `,
    ];

    if (deliveryFlagUpdates.length > 0) {
      ctes.push(sql`
        updated_deliveries as (
          update automation_deliveries ad
          set
            opened_at = case when t.set_open then coalesce(ad.opened_at, now()) else ad.opened_at end,
            human_opened_at = case when t.set_human_open then coalesce(ad.human_opened_at, now()) else ad.human_opened_at end,
            clicked_at = case when t.set_click then coalesce(ad.clicked_at, now()) else ad.clicked_at end,
            human_clicked_at = case when t.set_human_click then coalesce(ad.human_clicked_at, now()) else ad.human_clicked_at end,
            clicked_url_hashes = case
              when array_length(t.click_url_hashes, 1) > 0
                and coalesce(cardinality(ad.clicked_url_hashes), 0) < ${MAX_STORED_CLICKED_URL_HASHES}
              then array(
                select h
                from (
                  select h, min(ord) as first_ord
                  from unnest(ad.clicked_url_hashes || t.click_url_hashes) with ordinality as u(h, ord)
                  group by h
                  order by first_ord asc
                  limit ${MAX_STORED_CLICKED_URL_HASHES}
                ) deduped
              )
              else ad.clicked_url_hashes
            end,
            human_clicked_url_hashes = case
              when array_length(t.human_click_url_hashes, 1) > 0
                and coalesce(cardinality(ad.human_clicked_url_hashes), 0) < ${MAX_STORED_CLICKED_URL_HASHES}
              then array(
                select h
                from (
                  select h, min(ord) as first_ord
                  from unnest(ad.human_clicked_url_hashes || t.human_click_url_hashes) with ordinality as u(h, ord)
                  group by h
                  order by first_ord asc
                  limit ${MAX_STORED_CLICKED_URL_HASHES}
                ) deduped
              )
              else ad.human_clicked_url_hashes
            end
          from jsonb_to_recordset(${JSON.stringify(deliveryFlagUpdates)}::jsonb) as t(
            run_id text,
            step_id text,
            contact_id text,
            set_open boolean,
            set_human_open boolean,
            set_click boolean,
            set_human_click boolean,
            click_url_hashes text[],
            human_click_url_hashes text[]
          )
          where ad.organization_id = ${organization}
            and ad.run_id = t.run_id
            and ad.step_id = t.step_id
            and ad.contact_id = t.contact_id
        )
      `);
    }

    if (inlineEngagement) {
      const engagementCte = buildContactEngagementCte(
        organization,
        engagementByContact
      );

      if (engagementCte !== null) {
        ctes.push(engagementCte);
      }
    }

    yield* db.execute(sql`with ${sql.join(ctes, sql`, `)} select 1`);
  });

const upsertContactEngagementBatch = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  engagementByContact: Map<ContactId, ContactEngagementDelta>
) => {
  const engagementCte = buildContactEngagementCte(
    organization,
    engagementByContact
  );

  if (engagementCte === null) {
    return Effect.void;
  }

  return db.execute(sql`with ${engagementCte} select 1`).pipe(Effect.asVoid);
};

/**
 * Records open and click tracking events in Postgres for both Campaigns and
 * Automations, scoped to `CurrentOrganization`. Supports both single-event
 * writes and set-based micro-batched writes via `recordBatch`, classifying
 * `likely_machine_open` on opens using known image-proxy User-Agents and
 * sub-2-second post-send timing (ADR 0026).
 */
export const TrackingEventsLive = Layer.effect(
  TrackingEvents,
  Effect.gen(function* trackingEventsRepository() {
    const db = yield* Database;

    const recordCampaignOpen = (
      organization: OrganizationId,
      campaignId: CampaignId,
      contactId: ContactId,
      context?: OpenTrackingContext
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordCampaignOpenTx() {
            const openedAt = context?.receivedAt ?? (yield* DateTime.now);

            yield* lockContactsForKeyShare(db, organization, [contactId]);

            // WARNING: locked so concurrent pixel loads only increment `campaign_totals` and `contact_engagement` counts once per recipient.
            const { rows } = yield* db.execute<TrackingRecipientRow>(sql`
              select email, provider_message_id, opened_at, clicked_at, processed_at
              from campaign_recipients
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
                and contact_id = ${contactId}
                and exists (
                  select 1 from organizations o
                  where o.id = ${organization}
                    and o.deleting_at is null
                )
              for no key update
            `);

            const [recipient] = rows;

            if (recipient === undefined) {
              return {
                likelyMachineOpen: false,
                recorded: false,
              } satisfies RecordedOpenResult;
            }

            const likelyMachineOpen = isLikelyMachineOpen({
              openedAt,
              sentAt:
                recipient.processed_at === null
                  ? null
                  : DateTime.fromDateUnsafe(recipient.processed_at),
              userAgent: context?.userAgent ?? null,
            });

            yield* db.execute(sql`
              insert into delivery_events (
                organization_id,
                campaign_id,
                contact_id,
                kind,
                provider_message_id,
                likely_machine_open
              )
              values (
                ${organization},
                ${campaignId},
                ${contactId},
                'opened',
                ${recipient.provider_message_id},
                ${likelyMachineOpen}
              )
            `);

            const firstOpen = recipient.opened_at === null;

            if (firstOpen) {
              yield* db.execute(sql`
                update campaign_recipients
                set opened_at = now()
                where organization_id = ${organization}
                  and campaign_id = ${campaignId}
                  and contact_id = ${contactId}
              `);

              yield* db.execute(sql`
                insert into campaign_totals (organization_id, campaign_id, opened)
                values (${organization}, ${campaignId}, 1)
                on conflict (campaign_id) do update
                  set opened = campaign_totals.opened + 1,
                    updated_at = now()
              `);
            }

            const delta = firstOpen ? 1 : 0;
            const isHumanOpen = !likelyMachineOpen;
            const humanDelta = firstOpen && isHumanOpen ? 1 : 0;

            yield* db.execute(sql`
              insert into contact_engagement (
                organization_id,
                contact_id,
                opened_count,
                human_opened_count,
                last_opened_at,
                last_human_opened_at
              )
              select
                ${organization},
                c.id,
                ${delta},
                ${humanDelta},
                now(),
                ${isHumanOpen ? sql`now()` : sql`null`}
              from contacts as c
              where c.organization_id = ${organization}
                and c.id = ${contactId}
              on conflict (contact_id) do update
                set opened_count = contact_engagement.opened_count + ${delta},
                  human_opened_count = contact_engagement.human_opened_count + ${humanDelta},
                  last_opened_at = greatest(
                    coalesce(contact_engagement.last_opened_at, now()),
                    now()
                  ),
                  last_human_opened_at = case
                    when ${isHumanOpen}
                      then greatest(
                        coalesce(contact_engagement.last_human_opened_at, now()),
                        now()
                      )
                    else contact_engagement.last_human_opened_at
                  end,
                  updated_at = now()
            `);

            return {
              likelyMachineOpen,
              recorded: true,
            } satisfies RecordedOpenResult;
          })
        )
        .pipe(Effect.orDie);

    const recordSingleCampaignLinkClick = (input: {
      readonly botDelta: number;
      readonly campaignId: CampaignId;
      readonly contactId: ContactId;
      readonly isHuman: boolean;
      readonly organization: OrganizationId;
      readonly reviewDelta: number;
      readonly url: string;
    }) =>
      Effect.gen(function* upsertSingleLinkClick() {
        const urlHash = hashTrackedUrl(input.url);

        const { rows: insertedLinkClicks } =
          yield* db.execute<InsertedLinkClickRow>(sql`
            insert into campaign_recipient_link_clicks (
              organization_id,
              campaign_id,
              contact_id,
              url_hash,
              first_human_clicked_at
            )
            values (
              ${input.organization},
              ${input.campaignId},
              ${input.contactId},
              ${urlHash},
              ${input.isHuman ? sql`now()` : sql`null`}
            )
            on conflict (organization_id, campaign_id, contact_id, url_hash) do update
              set first_human_clicked_at = coalesce(
                campaign_recipient_link_clicks.first_human_clicked_at,
                excluded.first_human_clicked_at
              )
              where campaign_recipient_link_clicks.first_human_clicked_at is null
                and excluded.first_human_clicked_at is not null
            returning
              (xmax = 0) as inserted_raw,
              (first_human_clicked_at is not null) as inserted_human
          `);

        const uniqueLinkDelta =
          insertedLinkClicks[0]?.inserted_raw === true ? 1 : 0;

        const uniqueHumanLinkDelta =
          insertedLinkClicks[0]?.inserted_human === true ? 1 : 0;

        const humanLinkDelta = input.isHuman ? 1 : 0;

        const initialUniqueClicks = Math.max(
          uniqueLinkDelta,
          uniqueHumanLinkDelta
        );

        const initialHumanClicks = Math.max(
          humanLinkDelta,
          uniqueHumanLinkDelta
        );

        yield* db.execute(sql`
          insert into campaign_link_clicks (
            organization_id,
            campaign_id,
            url_hash,
            url,
            total_clicks,
            unique_clicks,
            human_clicks,
            unique_human_clicks,
            bot_clicks,
            review_clicks
          )
          values (
            ${input.organization},
            ${input.campaignId},
            ${urlHash},
            ${input.url},
            1,
            ${initialUniqueClicks},
            ${initialHumanClicks},
            ${uniqueHumanLinkDelta},
            ${input.botDelta},
            ${input.reviewDelta}
          )
          on conflict (organization_id, campaign_id, url_hash) do update
            set total_clicks = campaign_link_clicks.total_clicks + 1,
              unique_clicks = campaign_link_clicks.unique_clicks + ${uniqueLinkDelta},
              human_clicks = campaign_link_clicks.human_clicks + ${humanLinkDelta},
              unique_human_clicks = campaign_link_clicks.unique_human_clicks + ${uniqueHumanLinkDelta},
              bot_clicks = campaign_link_clicks.bot_clicks + ${input.botDelta},
              review_clicks = campaign_link_clicks.review_clicks + ${input.reviewDelta},
              updated_at = now()
        `);
      });

    const applySingleCampaignClickCounters = (input: {
      readonly botDelta: number;
      readonly campaignId: CampaignId;
      readonly contactId: ContactId;
      readonly email: string | null;
      readonly firstClick: boolean;
      readonly firstHumanClick: boolean;
      readonly organization: OrganizationId;
      readonly reviewDelta: number;
    }) =>
      Effect.gen(function* updateSingleRecipientAndTotals() {
        if (input.firstClick || input.firstHumanClick) {
          yield* db.execute(sql`
            update campaign_recipients
            set clicked_at = coalesce(clicked_at, now()),
              human_clicked_at = case
                when ${input.firstHumanClick} then coalesce(human_clicked_at, now())
                else human_clicked_at
              end
            where organization_id = ${input.organization}
              and campaign_id = ${input.campaignId}
              and contact_id = ${input.contactId}
          `);
        }

        const clickedDelta = input.firstClick ? 1 : 0;
        const humanClickedDelta = input.firstHumanClick ? 1 : 0;

        if (
          clickedDelta > 0 ||
          humanClickedDelta > 0 ||
          input.botDelta > 0 ||
          input.reviewDelta > 0
        ) {
          const initialClicked = Math.max(clickedDelta, humanClickedDelta);

          yield* db.execute(sql`
            insert into campaign_totals (
              organization_id,
              campaign_id,
              clicked,
              human_clicked,
              bot_clicks,
              review_clicks
            )
            values (
              ${input.organization},
              ${input.campaignId},
              ${initialClicked},
              ${humanClickedDelta},
              ${input.botDelta},
              ${input.reviewDelta}
            )
            on conflict (campaign_id) do update
              set clicked = campaign_totals.clicked + ${clickedDelta},
                human_clicked = campaign_totals.human_clicked + ${humanClickedDelta},
                bot_clicks = campaign_totals.bot_clicks + ${input.botDelta},
                review_clicks = campaign_totals.review_clicks + ${input.reviewDelta},
                updated_at = now()
          `);
        }

        if (input.firstHumanClick) {
          const provider = classifyMailboxProvider(input.email);

          yield* db.execute(sql`
            insert into campaign_isp_totals (
              organization_id,
              campaign_id,
              mailbox_provider,
              clicked
            )
            values (${input.organization}, ${input.campaignId}, ${provider}, 1)
            on conflict (organization_id, campaign_id, mailbox_provider) do update
              set clicked = campaign_isp_totals.clicked + 1,
                updated_at = now()
          `);
        }
      });

    const recordCampaignClick = (
      organization: OrganizationId,
      campaignId: CampaignId,
      contactId: ContactId,
      url: string,
      context?: ClickTrackingContext
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordCampaignClickTx() {
            const clickedAt = context?.receivedAt ?? (yield* DateTime.now);

            yield* lockContactsForKeyShare(db, organization, [contactId]);

            // WARNING: locked so concurrent clicks only increment `campaign_totals`, `campaign_isp_totals`, `campaign_link_clicks.unique_clicks`, and `contact_engagement` counts once per recipient.
            const { rows } = yield* db.execute<TrackingRecipientRow>(sql`
              select email, provider_message_id, opened_at, clicked_at, human_clicked_at, processed_at
              from campaign_recipients
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
                and contact_id = ${contactId}
                and exists (
                  select 1 from organizations o
                  where o.id = ${organization}
                    and o.deleting_at is null
                )
              for no key update
            `);

            const [recipient] = rows;

            if (recipient === undefined) {
              return {
                botReasons: [],
                botScore: 0,
                classification: "human",
                recorded: false,
              } satisfies RecordedClickResult;
            }

            const isCanary = context?.canary === true;

            const classified = classifyClickEvent({
              canaryCorrelated: context?.canaryCorrelated,
              clickedAt,
              isCanaryLink: isCanary,
              recentDistinctLinkCount: context?.recentDistinctLinkCount,
              sentAt:
                recipient.processed_at === null
                  ? null
                  : DateTime.fromDateUnsafe(recipient.processed_at),
              sequentialDomOrder: context?.sequentialDomOrder,
              signals: context?.signals,
            });

            const isHuman = classified.classification === "human";
            const botDelta = classified.classification === "bot" ? 1 : 0;
            const reviewDelta = classified.classification === "review" ? 1 : 0;

            yield* db.execute(sql`
              insert into delivery_events (
                organization_id,
                campaign_id,
                contact_id,
                kind,
                provider_message_id,
                url,
                click_classification,
                bot_score,
                bot_reasons
              )
              values (
                ${organization},
                ${campaignId},
                ${contactId},
                'clicked',
                ${recipient.provider_message_id},
                ${url},
                ${classified.classification},
                ${classified.botScore},
                ${JSON.stringify(classified.botReasons)}::jsonb
              )
            `);

            if (isCanary) {
              if (botDelta > 0) {
                yield* db.execute(sql`
                  insert into campaign_totals (organization_id, campaign_id, bot_clicks)
                  values (${organization}, ${campaignId}, ${botDelta})
                  on conflict (campaign_id) do update
                    set bot_clicks = campaign_totals.bot_clicks + ${botDelta},
                      updated_at = now()
                `);
              }

              return {
                botReasons: classified.botReasons,
                botScore: classified.botScore,
                classification: classified.classification,
                recorded: true,
              } satisfies RecordedClickResult;
            }

            const firstClick = recipient.clicked_at === null;

            const firstHumanClick =
              isHuman && recipient.human_clicked_at === null;

            yield* applySingleCampaignClickCounters({
              botDelta,
              campaignId,
              contactId,
              email: recipient.email,
              firstClick,
              firstHumanClick,
              organization,
              reviewDelta,
            });

            yield* recordSingleCampaignLinkClick({
              botDelta,
              campaignId,
              contactId,
              isHuman,
              organization,
              reviewDelta,
              url,
            });

            const delta = firstClick ? 1 : 0;
            const humanDelta = firstHumanClick ? 1 : 0;

            yield* db.execute(sql`
              insert into contact_engagement (
                organization_id,
                contact_id,
                clicked_count,
                human_clicked_count,
                last_clicked_at,
                last_human_clicked_at
              )
              select
                ${organization},
                c.id,
                ${delta},
                ${humanDelta},
                now(),
                ${isHuman ? sql`now()` : sql`null`}
              from contacts as c
              where c.organization_id = ${organization}
                and c.id = ${contactId}
              on conflict (contact_id) do update
                set clicked_count = contact_engagement.clicked_count + ${delta},
                  human_clicked_count = contact_engagement.human_clicked_count + ${humanDelta},
                  last_clicked_at = greatest(
                    coalesce(contact_engagement.last_clicked_at, now()),
                    now()
                  ),
                  last_human_clicked_at = case
                    when ${isHuman}
                      then greatest(
                        coalesce(contact_engagement.last_human_clicked_at, now()),
                        now()
                      )
                    else contact_engagement.last_human_clicked_at
                  end,
                  updated_at = now()
            `);

            if (isHuman) {
              yield* db.execute(sql`
                delete from contact_sunset_warnings
                where organization_id = ${organization}
                  and contact_id = ${contactId}
              `);
            }

            return {
              botReasons: classified.botReasons,
              botScore: classified.botScore,
              classification: classified.classification,
              recorded: true,
            } satisfies RecordedClickResult;
          })
        )
        .pipe(Effect.orDie);

    const recordAutomationOpen = (
      organization: OrganizationId,
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      context?: OpenTrackingContext
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordAutomationOpenTx() {
            const openedAt = context?.receivedAt ?? (yield* DateTime.now);

            yield* lockContactsForKeyShare(db, organization, [contactId]);

            const { rows } =
              yield* db.execute<TrackingAutomationDeliveryRow>(sql`
                select delivery_id, provider_message_id, opened_at, human_opened_at, clicked_at, sent_at
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${runId}
                  and step_id = ${stepId}
                  and contact_id = ${contactId}
                  and exists (
                    select 1 from organizations o
                    where o.id = ${organization}
                      and o.deleting_at is null
                  )
                for no key update
              `);

            const [delivery] = rows;

            if (delivery === undefined) {
              return {
                likelyMachineOpen: false,
                recorded: false,
              } satisfies RecordedOpenResult;
            }

            const likelyMachineOpen = isLikelyMachineOpen({
              openedAt,
              sentAt: DateTime.fromDateUnsafe(delivery.sent_at),
              userAgent: context?.userAgent ?? null,
            });

            yield* db.execute(sql`
              insert into delivery_events (
                organization_id,
                automation_run_id,
                automation_step_id,
                contact_id,
                kind,
                provider_message_id,
                likely_machine_open
              )
              values (
                ${organization},
                ${runId},
                ${stepId},
                ${contactId},
                'opened',
                ${delivery.provider_message_id},
                ${likelyMachineOpen}
              )
            `);

            const firstOpen = delivery.opened_at === null;

            const firstHumanOpen =
              !likelyMachineOpen && delivery.human_opened_at === null;

            if (firstOpen || firstHumanOpen) {
              yield* db.execute(sql`
                update automation_deliveries
                set opened_at = coalesce(opened_at, now()),
                  human_opened_at = case
                    when ${firstHumanOpen} then coalesce(human_opened_at, now())
                    else human_opened_at
                  end
                where organization_id = ${organization}
                  and run_id = ${runId}
                  and step_id = ${stepId}
              `);
            }

            const delta = firstOpen ? 1 : 0;
            const isHumanOpen = !likelyMachineOpen;
            const humanDelta = firstHumanOpen ? 1 : 0;

            yield* db.execute(sql`
              insert into contact_engagement (
                organization_id,
                contact_id,
                opened_count,
                human_opened_count,
                last_opened_at,
                last_human_opened_at
              )
              select
                ${organization},
                c.id,
                ${delta},
                ${humanDelta},
                now(),
                ${isHumanOpen ? sql`now()` : sql`null`}
              from contacts as c
              where c.organization_id = ${organization}
                and c.id = ${contactId}
              on conflict (contact_id) do update
                set opened_count = contact_engagement.opened_count + ${delta},
                  human_opened_count = contact_engagement.human_opened_count + ${humanDelta},
                  last_opened_at = greatest(
                    coalesce(contact_engagement.last_opened_at, now()),
                    now()
                  ),
                  last_human_opened_at = case
                    when ${isHumanOpen}
                      then greatest(
                        coalesce(contact_engagement.last_human_opened_at, now()),
                        now()
                      )
                    else contact_engagement.last_human_opened_at
                  end,
                  updated_at = now()
            `);

            return {
              deliveryId: delivery.delivery_id,
              likelyMachineOpen,
              recorded: true,
            } satisfies RecordedOpenResult;
          })
        )
        .pipe(Effect.orDie);

    const recordAutomationClick = (
      organization: OrganizationId,
      runId: AutomationRunId,
      stepId: StepId,
      contactId: ContactId,
      url: string,
      context?: ClickTrackingContext
    ) =>
      db
        .transaction(() =>
          Effect.gen(function* recordAutomationClickTx() {
            const clickedAt = context?.receivedAt ?? (yield* DateTime.now);

            yield* lockContactsForKeyShare(db, organization, [contactId]);

            const { rows } =
              yield* db.execute<TrackingAutomationDeliveryRow>(sql`
                select delivery_id, provider_message_id, opened_at, human_opened_at, clicked_at, human_clicked_at, sent_at
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${runId}
                  and step_id = ${stepId}
                  and contact_id = ${contactId}
                  and exists (
                    select 1 from organizations o
                    where o.id = ${organization}
                      and o.deleting_at is null
                  )
                for no key update
              `);

            const [delivery] = rows;

            if (delivery === undefined) {
              return {
                botReasons: [],
                botScore: 0,
                classification: "human",
                recorded: false,
              } satisfies RecordedClickResult;
            }

            const isCanary = context?.canary === true;

            const classified = classifyClickEvent({
              canaryCorrelated: context?.canaryCorrelated,
              clickedAt,
              isCanaryLink: isCanary,
              recentDistinctLinkCount: context?.recentDistinctLinkCount,
              sentAt: DateTime.fromDateUnsafe(delivery.sent_at),
              sequentialDomOrder: context?.sequentialDomOrder,
              signals: context?.signals,
            });

            const isHuman = classified.classification === "human";

            yield* db.execute(sql`
              insert into delivery_events (
                organization_id,
                automation_run_id,
                automation_step_id,
                contact_id,
                kind,
                provider_message_id,
                url,
                click_classification,
                bot_score,
                bot_reasons
              )
              values (
                ${organization},
                ${runId},
                ${stepId},
                ${contactId},
                'clicked',
                ${delivery.provider_message_id},
                ${url},
                ${classified.classification},
                ${classified.botScore},
                ${JSON.stringify(classified.botReasons)}::jsonb
              )
            `);

            if (isCanary) {
              return {
                botReasons: classified.botReasons,
                botScore: classified.botScore,
                classification: classified.classification,
                deliveryId: delivery.delivery_id,
                recorded: true,
              } satisfies RecordedClickResult;
            }

            const firstClick = delivery.clicked_at === null;

            const firstHumanClick =
              isHuman && delivery.human_clicked_at === null;

            const urlHashes = trackedUrlHashes(url);

            yield* db.execute(sql`
              update automation_deliveries
              set clicked_at = coalesce(clicked_at, now()),
                human_clicked_at = case
                  when ${firstHumanClick} then coalesce(human_clicked_at, now())
                  else human_clicked_at
                end,
                clicked_url_hashes = (
                  select coalesce(array_agg(h order by ord), '{}'::text[])
                  from (
                    select h, min(ord) as ord
                    from unnest(clicked_url_hashes || ${sql.param([...urlHashes])}::text[]) with ordinality as t(h, ord)
                    group by h
                    order by min(ord)
                    limit ${MAX_STORED_CLICKED_URL_HASHES}
                  ) dedup
                ),
                human_clicked_url_hashes = case
                  when ${isHuman} then (
                    select coalesce(array_agg(h order by ord), '{}'::text[])
                    from (
                      select h, min(ord) as ord
                      from unnest(human_clicked_url_hashes || ${sql.param([...urlHashes])}::text[]) with ordinality as t(h, ord)
                      group by h
                      order by min(ord)
                      limit ${MAX_STORED_CLICKED_URL_HASHES}
                    ) dedup
                  )
                  else human_clicked_url_hashes
                end
              where organization_id = ${organization}
                and run_id = ${runId}
                and step_id = ${stepId}
            `);

            const delta = firstClick ? 1 : 0;
            const humanDelta = firstHumanClick ? 1 : 0;

            yield* db.execute(sql`
              insert into contact_engagement (
                organization_id,
                contact_id,
                clicked_count,
                human_clicked_count,
                last_clicked_at,
                last_human_clicked_at
              )
              select
                ${organization},
                c.id,
                ${delta},
                ${humanDelta},
                now(),
                ${isHuman ? sql`now()` : sql`null`}
              from contacts as c
              where c.organization_id = ${organization}
                and c.id = ${contactId}
              on conflict (contact_id) do update
                set clicked_count = contact_engagement.clicked_count + ${delta},
                  human_clicked_count = contact_engagement.human_clicked_count + ${humanDelta},
                  last_clicked_at = greatest(
                    coalesce(contact_engagement.last_clicked_at, now()),
                    now()
                  ),
                  last_human_clicked_at = case
                    when ${isHuman}
                      then greatest(
                        coalesce(contact_engagement.last_human_clicked_at, now()),
                        now()
                      )
                    else contact_engagement.last_human_clicked_at
                  end,
                  updated_at = now()
            `);

            if (isHuman) {
              yield* db.execute(sql`
                delete from contact_sunset_warnings
                where organization_id = ${organization}
                  and contact_id = ${contactId}
              `);
            }

            return {
              botReasons: classified.botReasons,
              botScore: classified.botScore,
              classification: classified.classification,
              deliveryId: delivery.delivery_id,
              recorded: true,
            } satisfies RecordedClickResult;
          })
        )
        .pipe(Effect.orDie);

    const recordOrganizationBatch = (
      organization: OrganizationId,
      rawEvents: readonly TrackingEventInput[]
    ) => {
      const events = makeClickBurstTracker().annotateBatch(rawEvents);
      const campaignEvents: CampaignTrackingEvent[] = [];
      const automationEvents: AutomationTrackingEvent[] = [];

      for (const event of events) {
        if (event.target.organizationId !== organization) {
          continue;
        }

        if (event.kind === "open") {
          if ("campaignId" in event.target) {
            campaignEvents.push({
              kind: "open",
              receivedAt: event.receivedAt,
              target: event.target,
              userAgent: event.userAgent,
            });
          } else {
            automationEvents.push({
              kind: "open",
              receivedAt: event.receivedAt,
              target: event.target,
              userAgent: event.userAgent,
            });
          }
        } else if ("campaignId" in event.target) {
          campaignEvents.push({
            canaryCorrelated: event.canaryCorrelated,
            kind: "click",
            receivedAt: event.receivedAt,
            recentDistinctLinkCount: event.recentDistinctLinkCount,
            sequentialDomOrder: event.sequentialDomOrder,
            signals: event.signals,
            target: event.target,
          });
        } else {
          automationEvents.push({
            canaryCorrelated: event.canaryCorrelated,
            kind: "click",
            receivedAt: event.receivedAt,
            recentDistinctLinkCount: event.recentDistinctLinkCount,
            sequentialDomOrder: event.sequentialDomOrder,
            signals: event.signals,
            target: event.target,
          });
        }
      }

      if (campaignEvents.length === 0 && automationEvents.length === 0) {
        return Effect.succeed<readonly RecordedTrackingEvent[]>([]);
      }

      return db
        .transaction(() =>
          Effect.gen(function* recordBatchTx() {
            const engagementByContact = new Map<
              ContactId,
              ContactEngagementDelta
            >();

            const recorded: RecordedTrackingEvent[] = [];

            const contactIds = [
              ...campaignEvents.map((event) => event.target.contactId),
              ...automationEvents.map((event) => event.target.contactId),
            ];

            yield* lockContactsForKeyShare(db, organization, contactIds);

            const hasBothEventKinds =
              campaignEvents.length > 0 && automationEvents.length > 0;

            if (campaignEvents.length > 0) {
              yield* persistCampaignBatch(
                db,
                organization,
                campaignEvents,
                engagementByContact,
                recorded,
                !hasBothEventKinds
              );
            }

            if (automationEvents.length > 0) {
              yield* persistAutomationBatch(
                db,
                organization,
                automationEvents,
                engagementByContact,
                recorded,
                !hasBothEventKinds
              );
            }

            if (hasBothEventKinds) {
              yield* upsertContactEngagementBatch(
                db,
                organization,
                engagementByContact
              );
            }

            return recorded;
          })
        )
        .pipe(Effect.orDie);
    };

    return {
      recordAutomationClick: (runId, stepId, contactId, url, context) =>
        Effect.gen(function* recordAutoClick() {
          const organization = yield* currentOrganizationId;

          return yield* recordAutomationClick(
            organization,
            runId,
            stepId,
            contactId,
            url,
            context
          );
        }),

      recordAutomationOpen: (runId, stepId, contactId, context) =>
        Effect.gen(function* recordAutoOpen() {
          const organization = yield* currentOrganizationId;

          return yield* recordAutomationOpen(
            organization,
            runId,
            stepId,
            contactId,
            context
          );
        }),

      recordBatch: (events) =>
        Effect.gen(function* recordBatchForOrganization() {
          const organization = yield* currentOrganizationId;

          return yield* recordOrganizationBatch(organization, events);
        }),

      recordClick: (campaignId, contactId, url, context) =>
        Effect.gen(function* recordClick() {
          const organization = yield* currentOrganizationId;

          return yield* recordCampaignClick(
            organization,
            campaignId,
            contactId,
            url,
            context
          );
        }),

      recordOpen: (campaignId, contactId, context) =>
        Effect.gen(function* recordOpen() {
          const organization = yield* currentOrganizationId;

          return yield* recordCampaignOpen(
            organization,
            campaignId,
            contactId,
            context
          );
        }),
    };
  })
);
