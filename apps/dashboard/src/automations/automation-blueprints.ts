import {
  CampaignHtml,
  CampaignSubject,
  EventName,
  ListIdSchema,
  MailAddress,
  TagIdSchema,
  validateAutomationDefinition,
} from "@repo/domain";
import type {
  AutomationDefinition,
  AutomationDraft,
  List,
  ProviderConnection,
  Tag,
} from "@repo/domain";
import { Option, Schema } from "effect";

type AutomationBlueprintGroupId = "audience" | "lifecycle";

export type AutomationBlueprintId =
  | "product-onboarding"
  | "reengagement"
  | "single-welcome"
  | "welcome-series";

type AutomationBlueprintTriggerKind =
  | "event_recorded"
  | "list_joined"
  | "tag_added";

export interface AutomationBlueprintMeta {
  readonly group: AutomationBlueprintGroupId;
  readonly id: AutomationBlueprintId;
  readonly name: string;
  readonly railSummary: string;
  readonly stepCount: number;
  readonly triggerKind: AutomationBlueprintTriggerKind;
  readonly triggerLabel: string;
}

export interface AutomationBlueprintGroup {
  readonly id: AutomationBlueprintGroupId;
  readonly items: readonly AutomationBlueprintMeta[];
  readonly label: string;
}

export const DEFAULT_ONBOARDING_EVENT_NAME = "signed_up";

const FALLBACK_FROM_EMAIL = MailAddress.make("hello@example.com");

const WELCOME_SERIES_META: AutomationBlueprintMeta = {
  group: "audience",
  id: "welcome-series",
  name: "Welcome series",
  railSummary: "3 emails over 6 days on list join",
  stepCount: 5,
  triggerKind: "list_joined",
  triggerLabel: "Joins a list",
};

const SINGLE_WELCOME_META: AutomationBlueprintMeta = {
  group: "audience",
  id: "single-welcome",
  name: "Single welcome email",
  railSummary: "1 immediate email on list join",
  stepCount: 1,
  triggerKind: "list_joined",
  triggerLabel: "Joins a list",
};

const REENGAGEMENT_META: AutomationBlueprintMeta = {
  group: "lifecycle",
  id: "reengagement",
  name: "Re-engagement check-in",
  railSummary: "Check in and tag non-openers",
  stepCount: 5,
  triggerKind: "tag_added",
  triggerLabel: "Tag added",
};

const PRODUCT_ONBOARDING_META: AutomationBlueprintMeta = {
  group: "lifecycle",
  id: "product-onboarding",
  name: "Product onboarding drip",
  railSummary: "3 event-triggered emails after signup",
  stepCount: 5,
  triggerKind: "event_recorded",
  triggerLabel: "Event recorded",
};

export const AUTOMATION_BLUEPRINT_GROUPS: readonly AutomationBlueprintGroup[] =
  [
    {
      id: "audience",
      items: [WELCOME_SERIES_META, SINGLE_WELCOME_META],
      label: "Audience",
    },
    {
      id: "lifecycle",
      items: [REENGAGEMENT_META, PRODUCT_ONBOARDING_META],
      label: "Lifecycle",
    },
  ];

export const FLAT_AUTOMATION_BLUEPRINTS: readonly AutomationBlueprintMeta[] =
  AUTOMATION_BLUEPRINT_GROUPS.flatMap((group) => group.items);

export const findAutomationBlueprint = (id: AutomationBlueprintId) =>
  FLAT_AUTOMATION_BLUEPRINTS.find((item) => item.id === id) ??
  WELCOME_SERIES_META;

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const MAX_SUBJECT_LENGTH = 200;

const toSubject = (value: string) => {
  const trimmed = value.trim();

  const safe =
    trimmed.length <= MAX_SUBJECT_LENGTH
      ? trimmed
      : trimmed.slice(0, MAX_SUBJECT_LENGTH).trimEnd();

  return CampaignSubject.make(safe === "" ? "Hello" : safe);
};

const toHtml = (body: string) => CampaignHtml.make(body);

const resolveOrgName = (organizationName: string) => {
  const trimmed = organizationName.trim();

  return trimmed === "" ? "our team" : trimmed;
};

/** One-line summary shown beneath the blueprint title in the preview header. */
export const getBlueprintDescription = (
  blueprintId: AutomationBlueprintId,
  organizationName: string,
  eventName: string
) => {
  const org = resolveOrgName(organizationName);

  const resolvedEvent =
    eventName.trim() === "" ? DEFAULT_ONBOARDING_EVENT_NAME : eventName.trim();

  if (blueprintId === "welcome-series") {
    return `Introduce new subscribers to ${org} with three paced emails after signup.`;
  }

  if (blueprintId === "single-welcome") {
    return `Send a single welcoming email from ${org} right after someone joins a list.`;
  }

  if (blueprintId === "reengagement") {
    return "Send a check-in email when a tag is added, wait 5 days, and tag contacts who did not open.";
  }

  return `Guide new accounts through setup after your app records the ${resolvedEvent} event.`;
};

/** Picks sensible initial selections for trigger pickers and provider summary. */
export const resolveBlueprintDefaults = ({
  connections,
  lists,
  tags,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly lists: readonly List[];
  readonly tags: readonly Tag[];
}) => {
  const defaultProvider =
    connections.find((item) => item.defaultForCampaigns) ??
    connections.at(0) ??
    null;

  return {
    defaultListId: lists.at(0)?.id ?? "",
    defaultProvider,
    defaultTargetTagId: tags.at(1)?.id ?? tags.at(0)?.id ?? "",
    defaultTriggerTagId: tags.at(0)?.id ?? "",
  };
};

export interface BlueprintPreviewCard {
  readonly kicker: string;
  readonly kind: "add_tag" | "branch" | "exit" | "send" | "trigger" | "wait";
  readonly subline?: string;
  readonly title: string;
}

export interface BlueprintPreviewModel {
  readonly branch?: {
    readonly noStep: BlueprintPreviewCard;
    readonly yesStep: BlueprintPreviewCard;
  };
  readonly steps: readonly BlueprintPreviewCard[];
  readonly trigger: BlueprintPreviewCard;
}

/** Builds the declarative step sequence displayed inside the blueprint preview canvas. */
export const buildBlueprintPreview = ({
  blueprintId,
  eventName,
  listName,
  organizationName,
  tagName,
  targetTagName,
}: {
  readonly blueprintId: AutomationBlueprintId;
  readonly eventName: string;
  readonly listName: string | undefined;
  readonly organizationName: string;
  readonly tagName: string | undefined;
  readonly targetTagName: string | undefined;
}) => {
  const org = resolveOrgName(organizationName);

  const resolvedEvent =
    eventName.trim() === "" ? DEFAULT_ONBOARDING_EVENT_NAME : eventName.trim();

  if (blueprintId === "welcome-series") {
    return {
      steps: [
        { kicker: "Send email", kind: "send", title: `Welcome to ${org}` },
        { kicker: "Wait", kind: "wait", title: "2 days" },
        {
          kicker: "Send email",
          kind: "send",
          title: `How to get the most out of ${org}`,
        },
        { kicker: "Wait", kind: "wait", title: "4 days" },
        {
          kicker: "Send email",
          kind: "send",
          title: `A quick check-in from ${org}`,
        },
      ],
      trigger: {
        kicker: "Trigger · Joins a list",
        kind: "trigger",
        subline: "Enters once",
        title: listName ?? "No list selected yet",
      },
    } satisfies BlueprintPreviewModel;
  }

  if (blueprintId === "single-welcome") {
    return {
      steps: [
        { kicker: "Send email", kind: "send", title: `Welcome to ${org}` },
      ],
      trigger: {
        kicker: "Trigger · Joins a list",
        kind: "trigger",
        subline: "Enters once",
        title: listName ?? "No list selected yet",
      },
    } satisfies BlueprintPreviewModel;
  }

  if (blueprintId === "reengagement") {
    return {
      branch: {
        noStep: {
          kicker: "Add tag",
          kind: "add_tag",
          title:
            targetTagName === undefined
              ? "No tag selected yet"
              : `Apply ${targetTagName}`,
        },
        yesStep: {
          kicker: "Exit",
          kind: "exit",
          title: "Keep contact subscribed",
        },
      },
      steps: [
        {
          kicker: "Send email",
          kind: "send",
          title: "Still want updates from us?",
        },
        { kicker: "Wait", kind: "wait", title: "5 days" },
        {
          kicker: "Branch",
          kind: "branch",
          subline: "Excludes automatic opens",
          title: "Opened previous email",
        },
      ],
      trigger: {
        kicker: "Trigger · Tag added",
        kind: "trigger",
        subline: "Enters once",
        title: tagName ?? "No tag selected yet",
      },
    } satisfies BlueprintPreviewModel;
  }

  return {
    steps: [
      { kicker: "Send email", kind: "send", title: "Your account is ready" },
      { kicker: "Wait", kind: "wait", title: "1 day" },
      { kicker: "Send email", kind: "send", title: "Three quick setup wins" },
      { kicker: "Wait", kind: "wait", title: "3 days" },
      {
        kicker: "Send email",
        kind: "send",
        title: "Need a hand getting started?",
      },
    ],
    trigger: {
      kicker: "Trigger · Event recorded",
      kind: "trigger",
      subline: "Enters once",
      title: resolvedEvent,
    },
  } satisfies BlueprintPreviewModel;
};

const decodeEventName = Schema.decodeUnknownOption(EventName);
const decodeListId = Schema.decodeUnknownOption(ListIdSchema);
const decodeTagId = Schema.decodeUnknownOption(TagIdSchema);

const makeSendStep = ({
  fromEmail,
  fromName,
  html,
  id,
  nextStepId,
  subject,
  trackOpens = false,
}: {
  readonly fromEmail: typeof MailAddress.Type;
  readonly fromName: string | null;
  readonly html: string;
  readonly id: AutomationDefinition["steps"][number]["id"];
  readonly nextStepId: AutomationDefinition["steps"][number]["id"] | null;
  readonly subject: string;
  readonly trackOpens?: boolean;
}) =>
  ({
    document: null,
    fromEmail,
    fromName,
    html: toHtml(html),
    id,
    kind: "send",
    nextStepId,
    providerConnectionId: null,
    replyTo: null,
    subject: toSubject(subject),
    text: null,
    trackClicks: false,
    trackOpens,
  }) satisfies Extract<
    AutomationDefinition["steps"][number],
    { readonly kind: "send" }
  >;

const buildBlueprintDefinition = ({
  blueprintId,
  eventName,
  fromEmail,
  fromName,
  listId,
  organizationName,
  tagId,
  targetTagId,
}: {
  readonly blueprintId: AutomationBlueprintId;
  readonly eventName: string;
  readonly fromEmail: typeof MailAddress.Type;
  readonly fromName: string | null;
  readonly listId: string;
  readonly organizationName: string;
  readonly tagId: string;
  readonly targetTagId: string;
}) => {
  const org = resolveOrgName(organizationName);
  const safeOrg = escapeHtml(org);

  if (blueprintId === "welcome-series") {
    const parsedList = decodeListId(listId);

    if (Option.isNone(parsedList)) {
      return {
        error: "Choose a list for this trigger before creating the draft.",
        field: "target" as const,
        ok: false as const,
      };
    }

    const definition: AutomationDefinition = {
      entryStepId: "send_1",
      steps: [
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h1>Welcome to ${safeOrg}</h1><p>Thanks for joining us. Over the next few days we will share a quick guide to help you get the most value from our updates.</p><p>If you have any questions, just reply to this email.</p>`,
          id: "send_1",
          nextStepId: "wait_1",
          subject: `Welcome to ${org}`,
        }),
        {
          id: "wait_1",
          kind: "wait",
          nextStepId: "send_2",
          schedule: { amount: 2, kind: "duration", unit: "days" },
        },
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h2>How to get the most out of ${safeOrg}</h2><p>Here are two easy ways to settle in: reply with what you are hoping to learn, and check our latest updates whenever you have a spare minute.</p><p>We keep every email focused and useful.</p>`,
          id: "send_2",
          nextStepId: "wait_2",
          subject: `How to get the most out of ${org}`,
        }),
        {
          id: "wait_2",
          kind: "wait",
          nextStepId: "send_3",
          schedule: { amount: 4, kind: "duration", unit: "days" },
        },
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h2>A quick check-in from ${safeOrg}</h2><p>You have been subscribed for about a week now. Is there a topic you would like us to cover next?</p><p>Hit reply anytime—we read every note.</p>`,
          id: "send_3",
          nextStepId: null,
          subject: `A quick check-in from ${org}`,
        }),
      ],
      trigger: {
        kind: "list_joined",
        listId: parsedList.value,
        reEntry: "once",
      },
    };

    return { definition, ok: true as const };
  }

  if (blueprintId === "single-welcome") {
    const parsedList = decodeListId(listId);

    if (Option.isNone(parsedList)) {
      return {
        error: "Choose a list for this trigger before creating the draft.",
        field: "target" as const,
        ok: false as const,
      };
    }

    const definition: AutomationDefinition = {
      entryStepId: "send_1",
      steps: [
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h1>Welcome to ${safeOrg}</h1><p>Thanks for subscribing. You are all set to receive future updates directly in your inbox.</p><p>Reply anytime if you have a question.</p>`,
          id: "send_1",
          nextStepId: null,
          subject: `Welcome to ${org}`,
        }),
      ],
      trigger: {
        kind: "list_joined",
        listId: parsedList.value,
        reEntry: "once",
      },
    };

    return { definition, ok: true as const };
  }

  if (blueprintId === "reengagement") {
    const parsedTriggerTag = decodeTagId(tagId);

    if (Option.isNone(parsedTriggerTag)) {
      return {
        error: "Choose a trigger tag before creating the draft.",
        field: "target" as const,
        ok: false as const,
      };
    }

    const parsedTargetTag = decodeTagId(targetTagId);

    if (Option.isNone(parsedTargetTag)) {
      return {
        error: "Choose a tag to apply to non-openers.",
        field: "targetTag" as const,
        ok: false as const,
      };
    }

    const definition: AutomationDefinition = {
      entryStepId: "send_1",
      steps: [
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h1>Still want updates from ${safeOrg}?</h1><p>We noticed you have not opened our recent emails in a while. If you would like to stay on the list, no action is needed—just read along.</p><p>If these updates are no longer helpful, feel free to unsubscribe using the link below.</p>`,
          id: "send_1",
          nextStepId: "wait_1",
          subject: "Still want updates from us?",
          trackOpens: true,
        }),
        {
          id: "wait_1",
          kind: "wait",
          nextStepId: "branch_1",
          schedule: { amount: 5, kind: "duration", unit: "days" },
        },
        {
          condition: {
            excludeMachineOpens: true,
            kind: "opened_step",
            stepId: "send_1",
          },
          id: "branch_1",
          kind: "branch",
          noStepId: "add_tag_1",
          yesStepId: "exit_1",
        },
        {
          id: "exit_1",
          kind: "exit",
        },
        {
          id: "add_tag_1",
          kind: "add_tag",
          nextStepId: null,
          tagId: parsedTargetTag.value,
        },
      ],
      trigger: {
        kind: "tag_added",
        reEntry: "once",
        tagId: parsedTriggerTag.value,
      },
    };

    return { definition, ok: true as const };
  }

  const parsedEvent = decodeEventName(eventName.trim());

  if (Option.isNone(parsedEvent)) {
    return {
      error:
        "Enter an event name using lowercase letters, numbers, dots, underscores, or hyphens.",
      field: "target" as const,
      ok: false as const,
    };
  }

  const definition: AutomationDefinition = {
    entryStepId: "send_1",
    steps: [
      makeSendStep({
        fromEmail,
        fromName,
        html: `<h1>Your ${safeOrg} account is ready</h1><p>Welcome aboard. Your account is set up and ready to use whenever you are.</p><p>Over the next few days we will send a couple of short tips to help you finish onboarding.</p>`,
        id: "send_1",
        nextStepId: "wait_1",
        subject: "Your account is ready",
      }),
      {
        id: "wait_1",
        kind: "wait",
        nextStepId: "send_2",
        schedule: { amount: 1, kind: "duration", unit: "days" },
      },
      makeSendStep({
        fromEmail,
        fromName,
        html: `<h2>Three quick setup wins</h2><p>Take five minutes to finish these basics in ${safeOrg}:</p><ul><li>Review your workspace settings</li><li>Complete your first workflow</li><li>Invite a teammate if you are working together</li></ul>`,
        id: "send_2",
        nextStepId: "wait_2",
        subject: "Three quick setup wins",
      }),
      {
        id: "wait_2",
        kind: "wait",
        nextStepId: "send_3",
        schedule: { amount: 3, kind: "duration", unit: "days" },
      },
      makeSendStep({
        fromEmail,
        fromName,
        html: `<h2>Need a hand getting started?</h2><p>If anything feels unclear as you explore ${safeOrg}, just reply to this email and let us know what you are trying to do.</p>`,
        id: "send_3",
        nextStepId: null,
        subject: "Need a hand getting started?",
      }),
    ],
    trigger: {
      eventName: parsedEvent.value,
      kind: "event_recorded",
      reEntry: "once",
    },
  };

  return { definition, ok: true as const };
};

/**
 * Validates setup inputs and constructs a complete `AutomationDraft` payload
 * from the chosen starter blueprint. Every generated definition passes
 * `AutomationDefinitionSchema` and `validateAutomationDefinition`.
 */
export const buildAutomationBlueprintDraft = ({
  blueprintId,
  eventName,
  listId,
  name,
  organizationName,
  providerConnection,
  tagId,
  targetTagId,
}: {
  readonly blueprintId: AutomationBlueprintId;
  readonly eventName: string;
  readonly listId: string;
  readonly name: string;
  readonly organizationName: string;
  readonly providerConnection: ProviderConnection | null;
  readonly tagId: string;
  readonly targetTagId: string;
}) => {
  const trimmedName = name.trim();

  if (trimmedName === "") {
    return {
      error: "Enter an automation name.",
      field: "name" as const,
      ok: false as const,
    };
  }

  if (trimmedName.length > 100) {
    return {
      error: "Use at most 100 characters.",
      field: "name" as const,
      ok: false as const,
    };
  }

  const fromEmail = providerConnection?.from.email ?? FALLBACK_FROM_EMAIL;
  const fromName = providerConnection?.from.name ?? null;

  const built = buildBlueprintDefinition({
    blueprintId,
    eventName,
    fromEmail,
    fromName,
    listId,
    organizationName,
    tagId,
    targetTagId,
  });

  if (!built.ok) {
    return built;
  }

  const valid = validateAutomationDefinition(built.definition, {
    requireSteps: true,
  });

  if (!valid.ok) {
    return {
      error: valid.message,
      field: "name" as const,
      ok: false as const,
    };
  }

  return {
    draft: {
      definition: built.definition,
      name: trimmedName,
      providerConnectionId: providerConnection?.id ?? null,
    } satisfies AutomationDraft,
    ok: true as const,
  };
};
