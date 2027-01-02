import { assert, layer } from "@effect/vitest";
import { SystemMailerOutbox } from "@repo/core/testing";
import {
  ContactEmail,
  DomainName,
  RECENT_SIGN_IN_WINDOW_MINUTES,
} from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  ageSessionsForEmail,
  clientWithCookie,
  disableTwoFactorFor,
  enableTwoFactorFor,
  invitationDetailsFor,
  inviteAndJoin,
  signedInAccount,
  signUpVerified,
  uniqueEmail,
} from "./accounts.ts";
import {
  CREEM_CONFIG,
  makeFakeCreemProvider,
  postCreemWebhook,
} from "./creem-helpers.ts";
import { makeTestApp, QueueWorker } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const TRANSFER_TOKEN_URL = /\/transfers\/accept\?token=(?<token>[^\s&"']+)/u;

const extractTransferToken = (text: string) => {
  const match = TRANSFER_TOKEN_URL.exec(text);

  if (match?.groups?.token === undefined) {
    throw new Error("Expected transfer link token in System Mailer outbox");
  }

  return decodeURIComponent(match.groups.token);
};

layer(
  makeTestApp({
    billingProvider: makeFakeCreemProvider(),
    hosted: true,
    publicPagesUrl: "https://pages.mailquilt.test",
  }),
  { timeout: "2 minutes" }
)("Organization ownership transfers across Billing Accounts", (test) => {
  test.effect(
    "completes end-to-end transfer preserving data/members, clearing per-org quotas, billing future sends to target account, and recording security events + emails",
    () =>
      Effect.gen(function* testFullTransferLifecycle() {
        const agencyEmail = uniqueEmail();
        const clientEmail = uniqueEmail();
        const agency = yield* signUpVerified(agencyEmail);
        const client = yield* signUpVerified(clientEmail);
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;

        const org = yield* agency.organizations.create({
          payload: { name: "Northbound Roasters" },
        });

        const params = { organizationId: org.id };

        const clientInitialOrg = yield* client.organizations.create({
          payload: { name: "Client Primary Org" },
        });

        const [agencyBilling, clientBilling] = yield* Effect.all([
          agency.billing.get({ params }),
          client.billing.get({
            params: { organizationId: clientInitialOrg.id },
          }),
        ]);

        const agencyBaId = agencyBilling.billingAccount?.id;
        const clientBaId = clientBilling.billingAccount?.id;

        if (agencyBaId === undefined || clientBaId === undefined) {
          return yield* Effect.die(
            new Error("Missing hosted billing accounts")
          );
        }

        yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_transfer_agency_checkout",
          object: {
            customer: { id: "cust_transfer_agency" },
            metadata: { billingAccountId: agencyBaId },
            product: { id: CREEM_CONFIG.products.agencyMonthly },
            subscription: { id: "sub_transfer_agency" },
          },
        });

        yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_transfer_client_checkout",
          object: {
            customer: { id: "cust_transfer_client" },
            metadata: { billingAccountId: clientBaId },
            product: { id: CREEM_CONFIG.products.proMonthly },
            subscription: { id: "sub_transfer_client" },
          },
        });

        yield* agency.billing.setOrganizationQuota({
          params: { organizationId: org.id, targetOrganizationId: org.id },
          payload: {
            monthlyHardSendQuota: 50_000,
            monthlySoftSendQuota: 40_000,
          },
        });

        const { client: existingMember } = yield* inviteAndJoin(
          agency,
          org.id,
          "member"
        );

        const domain = DomainName.make("northbound-transfer.example");
        yield* addReadySendingDomain({ client: agency, params }, domain);

        const connection = yield* agency.providerConnections.create({
          params,
          payload: {
            from: { email: `hello@${domain}`, name: "Northbound" },
            name: "Primary SMTP",
            provider: "smtp",
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
          },
        });

        const list = yield* agency.lists.create({
          params,
          payload: { doubleOptIn: false, name: "Customers" },
        });

        const contact = yield* agency.contacts.create({
          params,
          payload: {
            email: ContactEmail.make(uniqueEmail()),
            listIds: [list.id],
          },
        });

        const nonExistentErr = yield* agency.organizationTransfers
          .create({
            params,
            payload: {
              initiatorStaysAsAdmin: true,
              targetOwnerEmail: uniqueEmail(),
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          nonExistentErr._tag,
          "OrganizationTransferNotEligible"
        );

        const sameAccountErr = yield* agency.organizationTransfers
          .create({
            params,
            payload: {
              initiatorStaysAsAdmin: true,
              targetOwnerEmail: agencyEmail,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          sameAccountErr._tag,
          "OrganizationTransferNotEligible"
        );

        yield* agency.organizations.updatePreferenceCenterSettings({
          params,
          payload: {
            preferenceCenterShowBrandLogo: false,
            preferenceCenterShowFrequency: false,
            snoozePresetsDays: [14, 60],
          },
        });

        const initiated = yield* agency.organizationTransfers.create({
          params,
          payload: {
            initiatorStaysAsAdmin: true,
            targetOwnerEmail: clientEmail,
          },
        });

        assert.strictEqual(initiated.status, "pending");
        assert.strictEqual(initiated.initiatorStaysAsAdmin, true);

        const pending = yield* agency.organizationTransfers.getPending({
          params,
        });

        assert.strictEqual(pending?.id, initiated.id);

        const duplicateErr = yield* agency.organizationTransfers
          .create({
            params,
            payload: {
              initiatorStaysAsAdmin: true,
              targetOwnerEmail: clientEmail,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          duplicateErr._tag,
          "OrganizationTransferAlreadyPending"
        );

        const sentEmails = yield* outbox.sent;

        const transferEmail = sentEmails.findLast(
          (email) =>
            email.to.toLowerCase() === clientEmail.toLowerCase() &&
            email.text.includes("/transfers/accept?token=")
        );

        if (transferEmail === undefined) {
          return yield* Effect.die(new Error("Missing transfer request email"));
        }

        const token = extractTransferToken(transferEmail.text);

        const wrongUserPreviewErr = yield* agency.organizationTransfers
          .preview({ query: { token } })
          .pipe(Effect.flip);

        assert.strictEqual(
          wrongUserPreviewErr._tag,
          "OrganizationTransferNotFound"
        );

        const preview = yield* client.organizationTransfers.preview({
          query: { token },
        });

        assert.strictEqual(preview.organizationId, org.id);
        assert.strictEqual(preview.targetOrganizationCount, 1);
        assert.strictEqual(preview.targetOrganizationLimit, 2);
        assert.isNull(preview.blockedReason);

        const transferred = yield* client.organizationTransfers.accept({
          payload: { token },
        });

        assert.strictEqual(transferred.id, org.id);
        assert.strictEqual(transferred.role, "owner");
        assert.strictEqual(transferred.ownBillingAccount, true);
        assert.strictEqual(transferred.preferenceCenterShowBrandLogo, false);
        assert.strictEqual(transferred.preferenceCenterShowFrequency, false);
        assert.deepStrictEqual(transferred.snoozePresetsDays, [14, 60]);

        const replayErr = yield* client.organizationTransfers
          .accept({ payload: { token } })
          .pipe(Effect.flip);

        assert.strictEqual(replayErr._tag, "OrganizationTransferNotFound");

        const [orgRow] = yield* sql<{
          readonly billing_account_id: string | null;
          readonly monthly_hard_send_quota: number | null;
          readonly monthly_soft_send_quota: number | null;
        }>`
          select billing_account_id, monthly_hard_send_quota, monthly_soft_send_quota
          from organizations
          where id = ${org.id}
        `;

        assert.strictEqual(orgRow?.billing_account_id, clientBaId);
        assert.isNull(orgRow?.monthly_hard_send_quota);
        assert.isNull(orgRow?.monthly_soft_send_quota);

        const postMembers = yield* client.members.list({ params });

        const roleByEmail = new Map(
          postMembers.map((member) => [member.email.toLowerCase(), member.role])
        );

        assert.strictEqual(roleByEmail.get(clientEmail.toLowerCase()), "owner");
        assert.strictEqual(roleByEmail.get(agencyEmail.toLowerCase()), "admin");
        assert.strictEqual(postMembers.length, 3);

        const memberStillHasAccess = yield* existingMember.contacts.get({
          params: { contactId: contact.id, organizationId: org.id },
        });

        assert.strictEqual(memberStillHasAccess.id, contact.id);

        const sendResult = yield* client.transactional.send({
          headers: {},
          params,
          payload: {
            html: "<p>Post-transfer billing test</p>",
            providerConnectionId: connection.id,
            subject: "Post-transfer send",
            to: ContactEmail.make(uniqueEmail()),
          },
        });

        assert.strictEqual(sendResult.status, "queued");

        const worker = yield* QueueWorker;
        const delivered = yield* TestClock.withLive(worker.deliverAll);
        assert.isAbove(delivered.length, 0);

        const postTransferBilling = yield* client.billing.get({ params });
        assert.strictEqual(postTransferBilling.billingAccount?.id, clientBaId);
        assert.strictEqual(postTransferBilling.usage?.sentCount, 1);

        const usageRows = yield* sql<{
          readonly billing_account_id: string;
          readonly sent_count: number;
        }>`
          select billing_account_id, sent_count::int as sent_count
          from billing_usage_periods
          where organization_id = ${org.id}
        `;

        const clientUsage = usageRows
          .filter((row) => row.billing_account_id === clientBaId)
          .reduce((sum, row) => sum + row.sent_count, 0);

        const agencyUsage = usageRows
          .filter((row) => row.billing_account_id === agencyBaId)
          .reduce((sum, row) => sum + row.sent_count, 0);

        assert.strictEqual(clientUsage, 1);
        assert.strictEqual(agencyUsage, 0);

        const events = yield* client.securityEvents.list({
          params,
          query: {},
        });

        const kinds = events.events.map((event) => event.kind);
        assert.include(kinds, "organization_transfer_initiated");
        assert.include(kinds, "organization_transfer_completed");
      })
  );

  test.effect(
    "enforces step-up re-auth, cancellation, initiator exit mode, and atomic target org-limit check on accept",
    () =>
      Effect.gen(function* testEdgeCasesAndLimits() {
        const agencyEmail = uniqueEmail();
        const clientEmail = uniqueEmail();
        const agency = yield* signUpVerified(agencyEmail);
        const client = yield* signUpVerified(clientEmail);
        const outbox = yield* SystemMailerOutbox;

        const org = yield* agency.organizations.create({
          payload: { name: "Exit Mode Org" },
        });

        const params = { organizationId: org.id };

        const clientFirstOrg = yield* client.organizations.create({
          payload: { name: "Client Org 1" },
        });

        const clientBilling = yield* client.billing.get({
          params: { organizationId: clientFirstOrg.id },
        });

        const clientBaId = clientBilling.billingAccount?.id;

        if (clientBaId === undefined) {
          return yield* Effect.die(new Error("Missing client billing account"));
        }

        const firstTransfer = yield* agency.organizationTransfers.create({
          params,
          payload: {
            initiatorStaysAsAdmin: false,
            targetOwnerEmail: clientEmail,
          },
        });

        yield* agency.organizationTransfers.cancel({
          params: { organizationId: org.id, transferId: firstTransfer.id },
        });

        const afterCancel = yield* agency.organizationTransfers.getPending({
          params,
        });

        assert.isNull(afterCancel);

        const secondTransfer = yield* agency.organizationTransfers.create({
          params,
          payload: {
            initiatorStaysAsAdmin: false,
            targetOwnerEmail: clientEmail,
          },
        });

        const allEmails = yield* outbox.sent;

        const latestTransferEmail = allEmails.findLast(
          (email) =>
            email.to.toLowerCase() === clientEmail.toLowerCase() &&
            email.text.includes("/transfers/accept?token=")
        );

        if (latestTransferEmail === undefined) {
          return yield* Effect.die(new Error("Missing second transfer email"));
        }

        const token = extractTransferToken(latestTransferEmail.text);

        yield* client.organizations.create({
          payload: { name: "Client Org 2 (fills 2-org trial limit)" },
        });

        const blockedPreview = yield* client.organizationTransfers.preview({
          query: { token },
        });

        assert.strictEqual(
          blockedPreview.blockedReason,
          "organization_limit_reached"
        );

        const limitErr = yield* client.organizationTransfers
          .accept({ payload: { token } })
          .pipe(Effect.flip);

        assert.strictEqual(limitErr._tag, "OrganizationLimitReached");

        yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_transfer_client_upgrade_agency",
          object: {
            customer: { id: "cust_transfer_client_upgrade" },
            metadata: { billingAccountId: clientBaId },
            product: { id: CREEM_CONFIG.products.agencyMonthly },
            subscription: { id: "sub_transfer_client_upgrade" },
          },
        });

        const accepted = yield* client.organizationTransfers.accept({
          payload: { token },
        });

        assert.strictEqual(accepted.id, org.id);

        const postMembers = yield* client.members.list({ params });
        assert.isFalse(
          postMembers.some(
            (member) => member.email.toLowerCase() === agencyEmail.toLowerCase()
          )
        );
        assert.strictEqual(secondTransfer.initiatorStaysAsAdmin, false);

        yield* ageSessionsForEmail(
          agencyEmail,
          RECENT_SIGN_IN_WINDOW_MINUTES + 1
        );

        const anotherOrg = yield* agency.organizations.create({
          payload: { name: "Stale Session Org" },
        });

        const staleErr = yield* agency.organizationTransfers
          .create({
            params: { organizationId: anotherOrg.id },
            payload: {
              initiatorStaysAsAdmin: true,
              targetOwnerEmail: clientEmail,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(staleErr._tag, "RecentSignInRequired");
      })
  );

  test.effect(
    "demotes pre-existing co-owners, revokes pending invitations on transfer, and protects the hosted Billing Account owner from demotion or removal",
    () =>
      Effect.gen(function* testTransferOwnershipIsolation() {
        const agencyEmail = uniqueEmail();
        const clientEmail = uniqueEmail();
        const agency = yield* signUpVerified(agencyEmail);
        const client = yield* signUpVerified(clientEmail);
        const outbox = yield* SystemMailerOutbox;

        const org = yield* agency.organizations.create({
          payload: { name: "Hardened Transfer Org" },
        });

        const params = { organizationId: org.id };

        yield* client.organizations.create({
          payload: { name: "Client Hosted Primary Org" },
        });

        const { client: preTransferCoOwner, email: coOwnerEmail } =
          yield* inviteAndJoin(agency, org.id, "owner");

        const pendingOwnerEmail = uniqueEmail();
        const pendingOwnerInvitee = yield* signUpVerified(pendingOwnerEmail);

        yield* agency.invitations.create({
          params,
          payload: { email: pendingOwnerEmail, role: "owner" },
        });

        const { token: pendingOwnerInviteToken } =
          yield* invitationDetailsFor(pendingOwnerEmail);

        const pendingMemberEmail = uniqueEmail();
        const pendingMemberInvitee = yield* signUpVerified(pendingMemberEmail);

        yield* agency.invitations.create({
          params,
          payload: { email: pendingMemberEmail, role: "member" },
        });

        const { token: pendingMemberInviteToken } =
          yield* invitationDetailsFor(pendingMemberEmail);

        yield* agency.organizationTransfers.create({
          params,
          payload: {
            initiatorStaysAsAdmin: false,
            targetOwnerEmail: clientEmail,
          },
        });

        const sentEmails = yield* outbox.sent;

        const transferEmail = sentEmails.findLast(
          (email) =>
            email.to.toLowerCase() === clientEmail.toLowerCase() &&
            email.text.includes("/transfers/accept?token=")
        );

        if (transferEmail === undefined) {
          return yield* Effect.die(new Error("Missing transfer request email"));
        }

        const token = extractTransferToken(transferEmail.text);

        yield* client.organizationTransfers.accept({ payload: { token } });

        const postMembers = yield* client.members.list({ params });

        const memberByEmail = new Map(
          postMembers.map((member) => [member.email.toLowerCase(), member])
        );

        const clientMember = memberByEmail.get(clientEmail.toLowerCase());
        const coOwnerMember = memberByEmail.get(coOwnerEmail.toLowerCase());

        if (clientMember === undefined || coOwnerMember === undefined) {
          return yield* Effect.die(
            new Error("Expected transferred target owner and demoted co-owner")
          );
        }

        assert.strictEqual(clientMember.role, "owner");
        assert.strictEqual(coOwnerMember.role, "admin");
        assert.isUndefined(memberByEmail.get(agencyEmail.toLowerCase()));

        const pendingAfterTransfer = yield* client.invitations.list({ params });
        assert.strictEqual(pendingAfterTransfer.length, 0);

        const revokedOwnerInviteErr = yield* pendingOwnerInvitee.invitations
          .accept({ payload: { token: pendingOwnerInviteToken } })
          .pipe(Effect.flip);

        assert.strictEqual(revokedOwnerInviteErr._tag, "InvitationNotFound");

        const revokedMemberInviteErr = yield* pendingMemberInvitee.invitations
          .accept({ payload: { token: pendingMemberInviteToken } })
          .pipe(Effect.flip);

        assert.strictEqual(revokedMemberInviteErr._tag, "InvitationNotFound");

        const reinvited = yield* client.invitations.create({
          params,
          payload: { email: pendingMemberEmail, role: "member" },
        });

        assert.strictEqual(
          reinvited.email.toLowerCase(),
          pendingMemberEmail.toLowerCase()
        );

        const repromoted = yield* client.members.updateRole({
          params: { ...params, memberId: coOwnerMember.id },
          payload: { role: "owner" },
        });

        assert.strictEqual(repromoted.role, "owner");

        const demoteBillingOwnerErr = yield* preTransferCoOwner.members
          .updateRole({
            params: { ...params, memberId: clientMember.id },
            payload: { role: "admin" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(demoteBillingOwnerErr._tag, "LastOwnerRequired");

        const removeBillingOwnerErr = yield* preTransferCoOwner.members
          .remove({
            params: { ...params, memberId: clientMember.id },
          })
          .pipe(Effect.flip);

        assert.strictEqual(removeBillingOwnerErr._tag, "LastOwnerRequired");

        const selfDemoteBillingOwnerErr = yield* client.members
          .updateRole({
            params: { ...params, memberId: clientMember.id },
            payload: { role: "admin" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(selfDemoteBillingOwnerErr._tag, "LastOwnerRequired");

        const demotedCoOwner = yield* client.members.updateRole({
          params: { ...params, memberId: coOwnerMember.id },
          payload: { role: "admin" },
        });

        assert.strictEqual(demotedCoOwner.role, "admin");
      })
  );

  test.effect(
    "blocks transferring a 2FA-enforcing Organization to an unenrolled recipient on both create and accept",
    () =>
      Effect.gen(function* testTwoFactorTransferGuard() {
        const agencyAccount = yield* signedInAccount;
        const clientAccount = yield* signedInAccount;
        const agency = yield* enableTwoFactorFor(agencyAccount.cookie);
        const clientRaw = yield* clientWithCookie(clientAccount.cookie);
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;

        const org = yield* agency.client.organizations.create({
          payload: { name: "2FA Transfer Org" },
        });

        const params = { organizationId: org.id };

        const clientPrimaryOrg = yield* clientRaw.organizations.create({
          payload: { name: "Recipient Primary" },
        });

        const [agencyBilling, clientBilling] = yield* Effect.all([
          agency.client.billing.get({ params }),
          clientRaw.billing.get({
            params: { organizationId: clientPrimaryOrg.id },
          }),
        ]);

        const agencyBaId = agencyBilling.billingAccount?.id;
        const clientBaId = clientBilling.billingAccount?.id;

        if (agencyBaId === undefined || clientBaId === undefined) {
          return yield* Effect.die(
            new Error("Missing hosted billing accounts")
          );
        }

        yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_transfer_2fa_agency",
          object: {
            customer: { id: "cust_transfer_2fa_agency" },
            metadata: { billingAccountId: agencyBaId },
            product: { id: CREEM_CONFIG.products.agencyMonthly },
            subscription: { id: "sub_transfer_2fa_agency" },
          },
        });

        yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_transfer_2fa_client",
          object: {
            customer: { id: "cust_transfer_2fa_client" },
            metadata: { billingAccountId: clientBaId },
            product: { id: CREEM_CONFIG.products.proMonthly },
            subscription: { id: "sub_transfer_2fa_client" },
          },
        });

        yield* agency.client.organizations.updateTwoFactorPolicy({
          params,
          payload: { requireTwoFactor: true },
        });

        const createToUnenrolledErr = yield* agency.client.organizationTransfers
          .create({
            params,
            payload: {
              initiatorStaysAsAdmin: false,
              targetOwnerEmail: clientAccount.email,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          createToUnenrolledErr._tag,
          "OrganizationTransferNotEligible"
        );

        const enrolledClient = yield* enableTwoFactorFor(clientAccount.cookie);
        const beforeCount = (yield* outbox.sent).length;

        yield* agency.client.organizationTransfers.create({
          params,
          payload: {
            initiatorStaysAsAdmin: false,
            targetOwnerEmail: clientAccount.email,
          },
        });

        const transferEmails = (yield* outbox.sent).slice(beforeCount);

        const requestEmail = transferEmails.find(
          (email) =>
            email.to.toLowerCase() === clientAccount.email.toLowerCase()
        );

        if (requestEmail === undefined) {
          return yield* Effect.die(
            new Error("Expected ownership transfer request email")
          );
        }

        const token = extractTransferToken(requestEmail.text);

        const disabledClient = yield* disableTwoFactorFor(
          enrolledClient.cookie
        );

        const previewWithoutTwoFactor =
          yield* disabledClient.client.organizationTransfers.preview({
            query: { token },
          });

        assert.strictEqual(
          previewWithoutTwoFactor.blockedReason,
          "two_factor_required"
        );

        const acceptWithoutTwoFactorErr =
          yield* disabledClient.client.organizationTransfers
            .accept({ payload: { token } })
            .pipe(Effect.flip);

        assert.strictEqual(
          acceptWithoutTwoFactorErr._tag,
          "OrganizationTransferTargetUnavailable"
        );

        if (
          acceptWithoutTwoFactorErr._tag ===
          "OrganizationTransferTargetUnavailable"
        ) {
          assert.strictEqual(
            acceptWithoutTwoFactorErr.reason,
            "two_factor_required"
          );
        }

        const reEnrolledClient = yield* enableTwoFactorFor(
          disabledClient.cookie
        );

        const [agencyUserRow] = yield* sql<{ readonly id: string }>`
          select id from users where lower(email) = lower(${agencyAccount.email})
        `;

        if (agencyUserRow === undefined) {
          return yield* Effect.die(new Error("Expected agency user row"));
        }

        const futureDate = new Date(Date.now() + 3_600_000);

        const transferTokenId = "mpg_01000000000000000000000001";
        const transferCodeId = "mqc_01000000000000000000000001";

        yield* sql`
          insert into mcp_oauth_tokens (
            id, organization_id, user_id, client_id, client_name, client_host,
            scopes, access_token_hash, refresh_token_hash,
            access_token_expires_at, refresh_token_expires_at
          ) values (
            ${transferTokenId}, ${org.id}, ${agencyUserRow.id},
            'https://agent.example/transfer-client.json', 'Transfer Agent', 'agent.example',
            array['mcp:read'], 'transfer_access_hash_1', 'transfer_refresh_hash_1',
            ${futureDate}, ${futureDate}
          )
        `;

        yield* sql`
          insert into mcp_oauth_codes (
            id, organization_id, user_id, client_id, client_name, client_host,
            redirect_uri, code_challenge, scopes, code_hash, expires_at
          ) values (
            ${transferCodeId}, ${org.id}, ${agencyUserRow.id},
            'https://agent.example/transfer-client.json', 'Transfer Agent', 'agent.example',
            'https://agent.example/cb', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            array['mcp:read'], 'transfer_code_hash_1', ${futureDate}
          )
        `;

        const acceptedOrg =
          yield* reEnrolledClient.client.organizationTransfers.accept({
            payload: { token },
          });

        assert.strictEqual(acceptedOrg.id, org.id);

        const [tokenAfter] = yield* sql<{ readonly revoked_at: Date | null }>`
          select revoked_at from mcp_oauth_tokens where id = ${transferTokenId}
        `;

        const [codeAfter] = yield* sql<{ readonly used_at: Date | null }>`
          select used_at from mcp_oauth_codes where id = ${transferCodeId}
        `;

        assert.isNotNull(tokenAfter?.revoked_at);
        assert.isNotNull(codeAfter?.used_at);
      })
  );
});
