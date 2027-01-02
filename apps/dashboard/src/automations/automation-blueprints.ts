import type { BrandTokens, TemplateStarterEmail } from "@mailquilt/templates";
import {
  AutomationDraftSchema,
  AutomationTriggerSchema,
  CampaignHtml,
  CampaignPreheader,
  CampaignSubject,
  escapeHtml,
  EventName,
  ListIdSchema,
  MailAddress,
  resolveBrandKitStyles,
  TagIdSchema,
  TemplateDocument,
  validateAutomationDefinition,
} from "@repo/domain";
import type {
  AutomationDefinition,
  AutomationDraft,
  BrandKit,
  List,
  ProviderConnection,
  Tag,
} from "@repo/domain";
import { Option, Result, Schema } from "effect";

const decodeAutomationName = Schema.decodeUnknownResult(
  AutomationDraftSchema.fields.name
);

const decodeTemplateDocument = Schema.decodeUnknownSync(TemplateDocument);
const decodePreheader = Schema.decodeUnknownOption(CampaignPreheader);

type AutomationBlueprintGroupId = "audience" | "lifecycle";

export type AutomationBlueprintId =
  | "cancellation-winback"
  | "dunning-recovery"
  | "link-trigger"
  | "product-onboarding"
  | "reengagement"
  | "single-welcome"
  | "trial-onboarding"
  | "welcome-series";

type AutomationBlueprintTriggerKind =
  | "event_recorded"
  | "link_clicked"
  | "list_joined"
  | "tag_added";

export interface AutomationBlueprintMeta {
  readonly defaultEventName?: string;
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

interface RenderedBlueprintStarterEmail {
  readonly document: typeof TemplateDocument.Type;
  readonly html: string;
  readonly preheader: string | null;
  readonly subject: string;
  readonly text: string;
}

export interface BlueprintStarterEmails {
  readonly paymentFailed?: RenderedBlueprintStarterEmail;
  readonly trialEnding?: RenderedBlueprintStarterEmail;
  readonly welcomeEmail?: RenderedBlueprintStarterEmail;
  readonly winbackCheckIn?: RenderedBlueprintStarterEmail;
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

const LINK_TRIGGER_META: AutomationBlueprintMeta = {
  group: "audience",
  id: "link-trigger",
  name: "Link trigger",
  railSummary: "Tag contacts when they click a link",
  stepCount: 1,
  triggerKind: "link_clicked",
  triggerLabel: "Clicks a link",
};

const TRIAL_ONBOARDING_META: AutomationBlueprintMeta = {
  defaultEventName: "trial_started",
  group: "lifecycle",
  id: "trial-onboarding",
  name: "Trial onboarding sequence",
  railSummary: "3 emails from trial start to expiry",
  stepCount: 5,
  triggerKind: "event_recorded",
  triggerLabel: "Event recorded",
};

const DUNNING_RECOVERY_META: AutomationBlueprintMeta = {
  defaultEventName: "payment_failed",
  group: "lifecycle",
  id: "dunning-recovery",
  name: "Failed-payment dunning recovery",
  railSummary: "3 recovery emails, exits on invoice_paid",
  stepCount: 5,
  triggerKind: "event_recorded",
  triggerLabel: "Event recorded",
};

const CANCELLATION_WINBACK_META: AutomationBlueprintMeta = {
  defaultEventName: "subscription_canceled",
  group: "lifecycle",
  id: "cancellation-winback",
  name: "Cancellation win-back",
  railSummary: "Wait 14 days, then 2 check-in emails",
  stepCount: 4,
  triggerKind: "event_recorded",
  triggerLabel: "Event recorded",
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
  defaultEventName: DEFAULT_ONBOARDING_EVENT_NAME,
  group: "lifecycle",
  id: "product-onboarding",
  name: "Product onboarding drip",
  railSummary: "3 event-triggered emails",
  stepCount: 5,
  triggerKind: "event_recorded",
  triggerLabel: "Event recorded",
};

export const AUTOMATION_BLUEPRINT_GROUPS: readonly AutomationBlueprintGroup[] =
  [
    {
      id: "audience",
      items: [WELCOME_SERIES_META, SINGLE_WELCOME_META, LINK_TRIGGER_META],
      label: "Audience",
    },
    {
      id: "lifecycle",
      items: [
        TRIAL_ONBOARDING_META,
        DUNNING_RECOVERY_META,
        CANCELLATION_WINBACK_META,
        REENGAGEMENT_META,
        PRODUCT_ONBOARDING_META,
      ],
      label: "Lifecycle",
    },
  ];

export const FLAT_AUTOMATION_BLUEPRINTS: readonly AutomationBlueprintMeta[] =
  AUTOMATION_BLUEPRINT_GROUPS.flatMap((group) => group.items);

export const findAutomationBlueprint = (id: AutomationBlueprintId) =>
  FLAT_AUTOMATION_BLUEPRINTS.find((item) => item.id === id) ??
  WELCOME_SERIES_META;

const MAX_SUBJECT_LENGTH = 200;

const toSubject = (value: string) => {
  const trimmed = value.trim();

  const safe =
    trimmed.length <= MAX_SUBJECT_LENGTH
      ? trimmed
      : trimmed.slice(0, MAX_SUBJECT_LENGTH).trimEnd();

  return CampaignSubject.make(safe === "" ? "Hello" : safe);
};

const toPreheader = (value: string | null | undefined) => {
  if (value === undefined || value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (trimmed === "") {
    return null;
  }

  const decoded = decodePreheader(trimmed.slice(0, 200));

  return Option.isSome(decoded) ? decoded.value : null;
};

const toHtml = (body: string) => CampaignHtml.make(body);

const resolveOrgName = (organizationName: string) => {
  const trimmed = organizationName.trim();

  return trimmed === "" ? "our team" : trimmed;
};

const SAAS_STARTER_BLUEPRINT_IDS = new Set<AutomationBlueprintId>([
  "cancellation-winback",
  "dunning-recovery",
  "trial-onboarding",
]);

interface LoadedBlueprintStarterRuntime {
  readonly applyBrand: (
    starter: TemplateStarterEmail,
    brand: BrandTokens
  ) => TemplateStarterEmail;
  readonly paymentFailed: TemplateStarterEmail;
  readonly renderEmail: (
    document: TemplateStarterEmail["email"]
  ) => Promise<string>;
  readonly renderText: (document: TemplateStarterEmail["email"]) => string;
  readonly trialEnding: TemplateStarterEmail;
  readonly welcomeEmail: TemplateStarterEmail;
  readonly winbackCheckIn: TemplateStarterEmail;
}

let cachedBlueprintStarterRuntime:
  | Promise<LoadedBlueprintStarterRuntime>
  | undefined;

const fetchBlueprintStarterRuntime = async () => {
  const [templates, renderer] = await Promise.all([
    import("@mailquilt/templates"),
    import("@mailquilt/renderer"),
  ]);

  return {
    applyBrand: templates.applyBrand,
    paymentFailed: templates.paymentFailed,
    renderEmail: renderer.renderEmail,
    renderText: renderer.renderText,
    trialEnding: templates.trialEnding,
    welcomeEmail: templates.welcomeEmail,
    winbackCheckIn: templates.winbackCheckIn,
  } satisfies LoadedBlueprintStarterRuntime;
};

const loadBlueprintStarterRuntime = async () => {
  cachedBlueprintStarterRuntime ??= fetchBlueprintStarterRuntime();

  try {
    return await cachedBlueprintStarterRuntime;
  } catch (error) {
    cachedBlueprintStarterRuntime = undefined;
    throw error;
  }
};

const buildBlueprintBrandTokens = (
  orgName: string,
  brandKit: BrandKit | null | undefined
) => {
  const styles = resolveBrandKitStyles(brandKit);

  return {
    accentColor: styles.accentColor,
    canvasBackgroundColor: styles.backgroundColor,
    darkSurfaceColor: styles.primaryColor,
    fontFamily: styles.fontStack,
    textColor: styles.textColor,
    values: { company_name: orgName },
  } satisfies BrandTokens;
};

const renderStarterForBlueprint = async (
  runtime: LoadedBlueprintStarterRuntime,
  starter: TemplateStarterEmail,
  orgName: string,
  brandKit: BrandKit | null | undefined
) => {
  const branded = runtime.applyBrand(
    starter,
    buildBlueprintBrandTokens(orgName, brandKit)
  );

  const html = await runtime.renderEmail(branded.email);
  const text = runtime.renderText(branded.email);
  const document = decodeTemplateDocument(branded.email);

  return {
    document,
    html,
    preheader: branded.email.settings.preheader ?? null,
    subject: branded.subject,
    text,
  } satisfies RenderedBlueprintStarterEmail;
};

const loadBlueprintStarterEmails = async (
  blueprintId: AutomationBlueprintId,
  organizationName: string,
  brandKit: BrandKit | null | undefined
) => {
  if (!SAAS_STARTER_BLUEPRINT_IDS.has(blueprintId)) {
    return {} satisfies BlueprintStarterEmails;
  }

  const runtime = await loadBlueprintStarterRuntime();
  const org = resolveOrgName(organizationName);

  if (blueprintId === "trial-onboarding") {
    const [welcomeEmail, trialEnding] = await Promise.all([
      renderStarterForBlueprint(runtime, runtime.welcomeEmail, org, brandKit),
      renderStarterForBlueprint(runtime, runtime.trialEnding, org, brandKit),
    ]);

    return { trialEnding, welcomeEmail } satisfies BlueprintStarterEmails;
  }

  if (blueprintId === "dunning-recovery") {
    const paymentFailed = await renderStarterForBlueprint(
      runtime,
      runtime.paymentFailed,
      org,
      brandKit
    );

    return { paymentFailed } satisfies BlueprintStarterEmails;
  }

  const winbackCheckIn = await renderStarterForBlueprint(
    runtime,
    runtime.winbackCheckIn,
    org,
    brandKit
  );

  return { winbackCheckIn } satisfies BlueprintStarterEmails;
};

/** One-line summary shown beneath the blueprint title in the preview header. */
export const getBlueprintDescription = (
  blueprintId: AutomationBlueprintId,
  organizationName: string,
  eventName: string
) => {
  const org = resolveOrgName(organizationName);
  const meta = findAutomationBlueprint(blueprintId);

  const resolvedEvent =
    eventName.trim() === ""
      ? (meta.defaultEventName ?? DEFAULT_ONBOARDING_EVENT_NAME)
      : eventName.trim();

  if (blueprintId === "welcome-series") {
    return `Introduce new subscribers to ${org} with three paced emails after signup.`;
  }

  if (blueprintId === "single-welcome") {
    return `Send a single welcoming email from ${org} right after someone joins a list.`;
  }

  if (blueprintId === "link-trigger") {
    return "Tag contacts automatically when they make a verified human click on a tracked link.";
  }

  if (blueprintId === "reengagement") {
    return "Send a check-in email when a tag is added, wait 5 days, and tag contacts who did not open.";
  }

  if (blueprintId === "trial-onboarding") {
    return `Welcome trial accounts to ${org} when ${resolvedEvent} fires and remind them before the trial expires.`;
  }

  if (blueprintId === "dunning-recovery") {
    return `Recover failed payments after ${resolvedEvent} with three reminders and exit automatically when invoice_paid arrives.`;
  }

  if (blueprintId === "cancellation-winback") {
    return `Follow up with canceled customers 14 days after ${resolvedEvent} with two calm check-in notes from ${org}.`;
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
  readonly kind:
    | "add_tag"
    | "branch"
    | "exit"
    | "goal"
    | "send"
    | "trigger"
    | "wait";
  readonly subline?: string;
  readonly title: string;
}

export interface BlueprintPreviewModel {
  readonly branch?: {
    readonly noStep: BlueprintPreviewCard;
    readonly yesStep: BlueprintPreviewCard;
  };
  readonly goal?: BlueprintPreviewCard;
  readonly steps: readonly BlueprintPreviewCard[];
  readonly trigger: BlueprintPreviewCard;
}

const buildLinkTriggerPreview = ({
  linkUrl,
  targetTagName,
}: {
  readonly linkUrl: string;
  readonly targetTagName: string | undefined;
}) => {
  const trimmedUrl = linkUrl.trim();

  return {
    steps: [
      {
        kicker: "Add tag",
        kind: "add_tag",
        title:
          targetTagName === undefined
            ? "No tag selected yet"
            : `Apply ${targetTagName}`,
      },
    ],
    trigger: {
      kicker: "Trigger: Clicks a link",
      kind: "trigger",
      subline: "Enters once",
      title: trimmedUrl === "" ? "Enter a link URL below" : trimmedUrl,
    },
  } satisfies BlueprintPreviewModel;
};

const buildAudienceBlueprintPreview = ({
  blueprintId,
  linkUrl,
  listName,
  org,
  targetTagName,
}: {
  readonly blueprintId: "link-trigger" | "single-welcome" | "welcome-series";
  readonly linkUrl: string;
  readonly listName: string | undefined;
  readonly org: string;
  readonly targetTagName: string | undefined;
}) => {
  if (blueprintId === "link-trigger") {
    return buildLinkTriggerPreview({ linkUrl, targetTagName });
  }

  if (blueprintId === "single-welcome") {
    return {
      steps: [
        { kicker: "Send email", kind: "send", title: `Welcome to ${org}` },
      ],
      trigger: {
        kicker: "Trigger: Joins a list",
        kind: "trigger",
        subline: "Enters once",
        title: listName ?? "No list selected yet",
      },
    } satisfies BlueprintPreviewModel;
  }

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
      kicker: "Trigger: Joins a list",
      kind: "trigger",
      subline: "Enters once",
      title: listName ?? "No list selected yet",
    },
  } satisfies BlueprintPreviewModel;
};

/** Builds the declarative step sequence displayed inside the blueprint preview canvas. */
export const buildBlueprintPreview = ({
  blueprintId,
  eventName,
  linkUrl = "",
  listName,
  organizationName,
  tagName,
  targetTagName,
}: {
  readonly blueprintId: AutomationBlueprintId;
  readonly eventName: string;
  readonly linkUrl?: string;
  readonly listName: string | undefined;
  readonly organizationName: string;
  readonly tagName: string | undefined;
  readonly targetTagName: string | undefined;
}) => {
  const org = resolveOrgName(organizationName);
  const meta = findAutomationBlueprint(blueprintId);

  if (
    blueprintId === "welcome-series" ||
    blueprintId === "single-welcome" ||
    blueprintId === "link-trigger"
  ) {
    return buildAudienceBlueprintPreview({
      blueprintId,
      linkUrl,
      listName,
      org,
      targetTagName,
    });
  }

  const resolvedEvent =
    eventName.trim() === ""
      ? (meta.defaultEventName ?? DEFAULT_ONBOARDING_EVENT_NAME)
      : eventName.trim();

  if (blueprintId === "trial-onboarding") {
    return {
      steps: [
        {
          kicker: "Send email",
          kind: "send",
          subline: "Starter email: Welcome",
          title: `Welcome to ${org}`,
        },
        { kicker: "Wait", kind: "wait", title: "3 days" },
        {
          kicker: "Send email",
          kind: "send",
          title: "Make the most of your trial",
        },
        { kicker: "Wait", kind: "wait", title: "7 days" },
        {
          kicker: "Send email",
          kind: "send",
          subline: "Starter email: Trial ending",
          title: "Your trial ends soon",
        },
      ],
      trigger: {
        kicker: "Trigger: Event recorded",
        kind: "trigger",
        subline: "Enters once",
        title: resolvedEvent,
      },
    } satisfies BlueprintPreviewModel;
  }

  if (blueprintId === "dunning-recovery") {
    return {
      goal: {
        kicker: "Exit goal",
        kind: "goal",
        subline: "Stops remaining reminders immediately",
        title: "Exits when invoice_paid is recorded",
      },
      steps: [
        {
          kicker: "Send email",
          kind: "send",
          subline: "Starter email: Payment failed",
          title: `Action needed: payment for ${org} did not go through`,
        },
        { kicker: "Wait", kind: "wait", title: "3 days" },
        {
          kicker: "Send email",
          kind: "send",
          title: `Reminder: update your payment method for ${org}`,
        },
        { kicker: "Wait", kind: "wait", title: "4 days" },
        {
          kicker: "Send email",
          kind: "send",
          title: `Final notice before your ${org} plan pauses`,
        },
      ],
      trigger: {
        kicker: "Trigger: Event recorded",
        kind: "trigger",
        subline: "Re-enters when not active",
        title: resolvedEvent,
      },
    } satisfies BlueprintPreviewModel;
  }

  if (blueprintId === "cancellation-winback") {
    return {
      steps: [
        { kicker: "Wait", kind: "wait", title: "14 days" },
        {
          kicker: "Send email",
          kind: "send",
          subline: "Starter email: Win-back check-in",
          title: `Quick update from ${org}`,
        },
        { kicker: "Wait", kind: "wait", title: "14 days" },
        {
          kicker: "Send email",
          kind: "send",
          title: `Whenever you are ready to return to ${org}`,
        },
      ],
      trigger: {
        kicker: "Trigger: Event recorded",
        kind: "trigger",
        subline: "Re-enters when not active",
        title: resolvedEvent,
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
        kicker: "Trigger: Tag added",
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
      kicker: "Trigger: Event recorded",
      kind: "trigger",
      subline: "Enters once",
      title: resolvedEvent,
    },
  } satisfies BlueprintPreviewModel;
};

const decodeAutomationTrigger = Schema.decodeUnknownOption(
  AutomationTriggerSchema
);

const decodeEventName = Schema.decodeUnknownOption(EventName);
const decodeListId = Schema.decodeUnknownOption(ListIdSchema);
const decodeTagId = Schema.decodeUnknownOption(TagIdSchema);

const makeSendStep = ({
  document = null,
  fromEmail,
  fromName,
  html,
  id,
  nextStepId,
  preheader = null,
  subject,
  text = null,
  trackOpens = false,
}: {
  readonly document?: typeof TemplateDocument.Type | null;
  readonly fromEmail: typeof MailAddress.Type;
  readonly fromName: string | null;
  readonly html: string;
  readonly id: AutomationDefinition["steps"][number]["id"];
  readonly nextStepId: AutomationDefinition["steps"][number]["id"] | null;
  readonly preheader?: string | null;
  readonly subject: string;
  readonly text?: string | null;
  readonly trackOpens?: boolean;
}) =>
  ({
    document,
    fromEmail,
    fromName,
    html: toHtml(html),
    id,
    kind: "send",
    nextStepId,
    preheader: toPreheader(preheader),
    providerConnectionId: null,
    replyTo: null,
    subject: toSubject(subject),
    text,
    trackClicks: false,
    trackOpens,
  }) satisfies Extract<
    AutomationDefinition["steps"][number],
    { readonly kind: "send" }
  >;

const makeStarterSendStep = ({
  fallbackHtml,
  fallbackSubject,
  fromEmail,
  fromName,
  id,
  nextStepId,
  starter,
}: {
  readonly fallbackHtml: string;
  readonly fallbackSubject: string;
  readonly fromEmail: typeof MailAddress.Type;
  readonly fromName: string | null;
  readonly id: AutomationDefinition["steps"][number]["id"];
  readonly nextStepId: AutomationDefinition["steps"][number]["id"] | null;
  readonly starter: RenderedBlueprintStarterEmail | undefined;
}) =>
  makeSendStep({
    document: starter?.document ?? null,
    fromEmail,
    fromName,
    html: starter?.html ?? fallbackHtml,
    id,
    nextStepId,
    preheader: starter?.preheader ?? null,
    subject: starter?.subject ?? fallbackSubject,
    text: starter?.text ?? null,
  });

const buildLinkTriggerDefinition = ({
  linkUrl,
  targetTagId,
}: {
  readonly linkUrl: string;
  readonly targetTagId: string;
}) => {
  const parsedTrigger = decodeAutomationTrigger({
    kind: "link_clicked",
    reEntry: "once",
    url: linkUrl,
  });

  if (
    Option.isNone(parsedTrigger) ||
    parsedTrigger.value.kind !== "link_clicked" ||
    parsedTrigger.value.url === null
  ) {
    return {
      error: "Enter a valid http:// or https:// URL.",
      field: "target" as const,
      ok: false as const,
    };
  }

  const parsedTargetTag = decodeTagId(targetTagId);

  if (Option.isNone(parsedTargetTag)) {
    return {
      error: "Choose a tag to apply when contacts click this link.",
      field: "targetTag" as const,
      ok: false as const,
    };
  }

  const definition: AutomationDefinition = {
    entryStepId: "add_tag_1",
    steps: [
      {
        id: "add_tag_1",
        kind: "add_tag",
        nextStepId: null,
        tagId: parsedTargetTag.value,
      },
    ],
    trigger: parsedTrigger.value,
  };

  return { definition, ok: true as const };
};

const buildBlueprintDefinition = ({
  blueprintId,
  eventName,
  fromEmail,
  fromName,
  linkUrl,
  listId,
  organizationName,
  starterEmails,
  tagId,
  targetTagId,
}: {
  readonly blueprintId: AutomationBlueprintId;
  readonly eventName: string;
  readonly fromEmail: typeof MailAddress.Type;
  readonly fromName: string | null;
  readonly linkUrl: string;
  readonly listId: string;
  readonly organizationName: string;
  readonly starterEmails?: BlueprintStarterEmails;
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

  if (blueprintId === "link-trigger") {
    return buildLinkTriggerDefinition({ linkUrl, targetTagId });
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

  if (blueprintId === "trial-onboarding") {
    const definition: AutomationDefinition = {
      entryStepId: "send_1",
      steps: [
        makeStarterSendStep({
          fallbackHtml: `<h1>Welcome to ${safeOrg}</h1><p>Your trial is active and ready. Start with one small workflow to see value right away.</p>`,
          fallbackSubject: `Welcome to ${org}`,
          fromEmail,
          fromName,
          id: "send_1",
          nextStepId: "wait_1",
          starter: starterEmails?.welcomeEmail,
        }),
        {
          id: "wait_1",
          kind: "wait",
          nextStepId: "send_2",
          schedule: { amount: 3, kind: "duration", unit: "days" },
        },
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h2>Make the most of your ${safeOrg} trial</h2><p>Three days in is a great time to connect your main integration and invite a teammate. Reply if you want help configuring anything.</p>`,
          id: "send_2",
          nextStepId: "wait_2",
          subject: `Make the most of your ${org} trial`,
        }),
        {
          id: "wait_2",
          kind: "wait",
          nextStepId: "send_3",
          schedule: { amount: 7, kind: "duration", unit: "days" },
        },
        makeStarterSendStep({
          fallbackHtml: `<h2>Your ${safeOrg} trial ends soon</h2><p>Your trial wraps up shortly. Nothing you created will be deleted, and you can choose a plan whenever you are ready.</p>`,
          fallbackSubject: `Your ${org} trial ends soon`,
          fromEmail,
          fromName,
          id: "send_3",
          nextStepId: null,
          starter: starterEmails?.trialEnding,
        }),
      ],
      trigger: {
        eventName: parsedEvent.value,
        kind: "event_recorded",
        reEntry: "once",
      },
    };

    return { definition, ok: true as const };
  }

  if (blueprintId === "dunning-recovery") {
    const definition: AutomationDefinition = {
      entryStepId: "send_1",
      goal: {
        conditions: [
          {
            eventName: EventName.make("invoice_paid"),
            kind: "event_recorded",
            propertyFilter: null,
          },
        ],
      },
      steps: [
        makeStarterSendStep({
          fallbackHtml: `<h1>Action needed: payment for ${safeOrg} did not go through</h1><p>We could not process your latest invoice. Update your payment method to keep your account active without interruption.</p>`,
          fallbackSubject: `Action needed: payment for ${org} did not go through`,
          fromEmail,
          fromName,
          id: "send_1",
          nextStepId: "wait_1",
          starter: starterEmails?.paymentFailed,
        }),
        {
          id: "wait_1",
          kind: "wait",
          nextStepId: "send_2",
          schedule: { amount: 3, kind: "duration", unit: "days" },
        },
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h2>Reminder: update your payment method for ${safeOrg}</h2><p>Your latest payment is still overdue. Updating your card takes less than a minute and stops further reminders automatically.</p>`,
          id: "send_2",
          nextStepId: "wait_2",
          subject: `Reminder: update your payment method for ${org}`,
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
          html: `<h2>Final notice before your ${safeOrg} plan pauses</h2><p>We will pause paid features soon unless payment succeeds. Update your billing details or reply if you need a few extra days.</p>`,
          id: "send_3",
          nextStepId: null,
          subject: `Final notice before your ${org} plan pauses`,
        }),
      ],
      trigger: {
        eventName: parsedEvent.value,
        kind: "event_recorded",
        reEntry: "when_not_active",
      },
    };

    return { definition, ok: true as const };
  }

  if (blueprintId === "cancellation-winback") {
    const definition: AutomationDefinition = {
      entryStepId: "wait_1",
      steps: [
        {
          id: "wait_1",
          kind: "wait",
          nextStepId: "send_1",
          schedule: { amount: 14, kind: "duration", unit: "days" },
        },
        makeStarterSendStep({
          fallbackHtml: `<h1>Quick update from ${safeOrg}</h1><p>It has been a couple of weeks since you canceled. Here are a few recent improvements, and if anything got in your way we would appreciate a quick reply.</p>`,
          fallbackSubject: `Quick update from ${org}`,
          fromEmail,
          fromName,
          id: "send_1",
          nextStepId: "wait_2",
          starter: starterEmails?.winbackCheckIn,
        }),
        {
          id: "wait_2",
          kind: "wait",
          nextStepId: "send_2",
          schedule: { amount: 14, kind: "duration", unit: "days" },
        },
        makeSendStep({
          fromEmail,
          fromName,
          html: `<h2>Whenever you are ready to return to ${safeOrg}</h2><p>Your workspace configuration is easy to pick back up if your needs change. Reply anytime if you want a hand reactivating.</p>`,
          id: "send_2",
          nextStepId: null,
          subject: `Whenever you are ready to return to ${org}`,
        }),
      ],
      trigger: {
        eventName: parsedEvent.value,
        kind: "event_recorded",
        reEntry: "when_not_active",
      },
    };

    return { definition, ok: true as const };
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

interface BuildAutomationBlueprintDraftInput {
  readonly blueprintId: AutomationBlueprintId;
  readonly brandKit?: BrandKit | null;
  readonly eventName: string;
  readonly linkUrl?: string;
  readonly listId: string;
  readonly name: string;
  readonly organizationName: string;
  readonly providerConnection: ProviderConnection | null;
  readonly starterEmails?: BlueprintStarterEmails;
  readonly tagId: string;
  readonly targetTagId: string;
}

/**
 * Validates setup inputs and constructs a complete `AutomationDraft` payload
 * from the chosen starter blueprint. Every generated definition passes
 * `AutomationDefinitionSchema` and `validateAutomationDefinition`.
 */
export const buildAutomationBlueprintDraft = ({
  blueprintId,
  eventName,
  linkUrl = "",
  listId,
  name,
  organizationName,
  providerConnection,
  starterEmails,
  tagId,
  targetTagId,
}: BuildAutomationBlueprintDraftInput) => {
  const parsedName = decodeAutomationName(name);

  if (Result.isFailure(parsedName)) {
    return {
      error:
        parsedName.failure.message.split("\n")[0] ??
        "Enter an automation name.",
      field: "name" as const,
      ok: false as const,
    };
  }

  const trimmedName = parsedName.success;

  const fromEmail = providerConnection?.from.email ?? FALLBACK_FROM_EMAIL;
  const fromName = providerConnection?.from.name ?? null;

  const built = buildBlueprintDefinition({
    blueprintId,
    eventName,
    fromEmail,
    fromName,
    linkUrl,
    listId,
    organizationName,
    starterEmails,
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

/**
 * Validates setup inputs, loads and compiles any `@mailquilt/templates` starter
 * emails for the blueprint, and returns a ready-to-save `AutomationDraft`.
 */
export const prepareAutomationBlueprintDraft = async (
  input: Omit<BuildAutomationBlueprintDraftInput, "starterEmails">
) => {
  const precheck = buildAutomationBlueprintDraft(input);

  if (!precheck.ok) {
    return precheck;
  }

  if (!SAAS_STARTER_BLUEPRINT_IDS.has(input.blueprintId)) {
    return precheck;
  }

  const starterEmails = await loadBlueprintStarterEmails(
    input.blueprintId,
    input.organizationName,
    input.brandKit
  );

  return buildAutomationBlueprintDraft({ ...input, starterEmails });
};
