import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  ContactImportIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { DateTime, Schema } from "effect";

import { AdvanceAutomationRun } from "../automations/advance-automation-run.ts";
import {
  AdvanceCampaignWarmup,
  EvaluateCampaignAbTest,
  EvaluateCampaignSample,
  PrepareCampaignSnapshot,
  SendCampaignBatch,
  StartScheduledCampaign,
} from "../campaigns/campaign-jobs.ts";
import { ProcessContactImport } from "../contacts/process-contact-import.ts";
import { SyncSesTenantSuppressions } from "../contacts/sync-ses-tenant-suppressions-job.ts";
import {
  SendConfirmationEmail,
  VerifySignupAddress,
} from "../lists/list-jobs.ts";
import { PurgeOrganization } from "../organizations/purge-organization-job.ts";
import { PollSmtpBounceMailbox } from "../providers/smtp/poll-smtp-bounce-mailbox.ts";
import { SyncProviderSuppression } from "../providers/suppression-sync-job.ts";
import { RunSunsetPolicyForOrganization } from "../sunset/run-sunset-policy-job.ts";
import { SendTransactionalMessage } from "../transactional/send-transactional-message.ts";
import { QueueMessageSchema } from "./queue.ts";
import type { QueueMessage } from "./queue.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const IMPORT_ID = ContactImportIdSchema.make("imp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const TRANSACTIONAL_ID = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const STEP_ID = StepIdSchema.make("wait_step_1");
const TIMESTAMP = DateTime.makeUnsafe("2026-12-25T12:00:00.000Z");

const encodeQueueMessage = Schema.encodeSync(QueueMessageSchema);
const decodeQueueMessage = Schema.decodeUnknownSync(QueueMessageSchema);

const ALL_VARIANTS: readonly QueueMessage[] = [
  new AdvanceAutomationRun({
    expectedStepId: STEP_ID,
    expectedWakeAt: TIMESTAMP,
    organizationId: ORG_ID,
    runId: RUN_ID,
  }),
  new AdvanceCampaignWarmup({
    campaignId: CAMPAIGN_ID,
    expectedDay: 1,
    organizationId: ORG_ID,
    sliceAt: TIMESTAMP,
  }),
  new EvaluateCampaignAbTest({
    campaignId: CAMPAIGN_ID,
    evaluateAt: TIMESTAMP,
    organizationId: ORG_ID,
  }),
  new EvaluateCampaignSample({
    campaignId: CAMPAIGN_ID,
    evaluateAt: TIMESTAMP,
    organizationId: ORG_ID,
  }),
  new PollSmtpBounceMailbox({
    organizationId: ORG_ID,
    providerConnectionId: CONNECTION_ID,
  }),
  new PrepareCampaignSnapshot({
    campaignId: CAMPAIGN_ID,
    lane: "standard",
    organizationId: ORG_ID,
  }),
  new ProcessContactImport({
    importId: IMPORT_ID,
    organizationId: ORG_ID,
  }),
  new PurgeOrganization({
    organizationId: ORG_ID,
  }),
  new RunSunsetPolicyForOrganization({
    organizationId: ORG_ID,
  }),
  new SendCampaignBatch({
    batch: 1,
    campaignId: CAMPAIGN_ID,
    lane: "scale",
    organizationId: ORG_ID,
  }),
  new SendConfirmationEmail({
    bulk: true,
    contactId: CONTACT_ID,
    listId: LIST_ID,
    organizationId: ORG_ID,
  }),
  new SendTransactionalMessage({
    messageId: TRANSACTIONAL_ID,
    organizationId: ORG_ID,
  }),
  new StartScheduledCampaign({
    at: TIMESTAMP,
    campaignId: CAMPAIGN_ID,
    organizationId: ORG_ID,
  }),
  new SyncProviderSuppression({
    email: "bounced@example.com",
    organizationId: ORG_ID,
    providerConnectionId: CONNECTION_ID,
    reason: "hard-bounce",
    scheduledAttempt: 2,
  }),
  new SyncSesTenantSuppressions({
    action: "add",
    emails: ["manual@example.com"],
    organizationId: ORG_ID,
  }),
  new VerifySignupAddress({
    contactId: CONTACT_ID,
    organizationId: ORG_ID,
  }),
];

describe("QueueMessageSchema JSON wire round-trip", () => {
  it.each(ALL_VARIANTS.map((message) => [message._tag, message] as const))(
    "round-trips %s with non-null timestamps through JSON.parse(JSON.stringify(...))",
    (_tag, message) => {
      const encoded = encodeQueueMessage(message);
      const serialized = JSON.stringify(encoded);
      const wire: unknown = JSON.parse(serialized);
      const decoded = decodeQueueMessage(wire);

      assert.deepStrictEqual(decoded, message);
    }
  );
});
