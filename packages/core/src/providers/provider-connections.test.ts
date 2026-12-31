import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderSetupSessionIdSchema,
  SesConnection,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option, Redacted } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { PublicUrl } from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { SecurityEvents } from "../organizations/security-events.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { LettermintProvider } from "./lettermint/lettermint-provider.ts";
import { MailgunProvider } from "./mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "./postmark/postmark-provider.ts";
import {
  createProviderConnection,
  inspectProviderConnection,
  ProviderConnections,
} from "./provider-connections.ts";
import { SendGridProvider } from "./sendgrid/sendgrid-provider.ts";
import { SesProvider } from "./ses/ses-provider.ts";
import { sesSetupConfigLayer } from "./ses/ses-setup-config.ts";
import { ProviderSetupSessions } from "./ses/ses-setup-sessions.ts";
import { SmtpProvider } from "./smtp/smtp-provider.ts";

const HOSTED_ACCOUNT_ID = "111122223333";
const CUSTOMER_ROLE_ARN = "arn:aws:iam::999988887777:role/mailquilt-ses";
const HOSTED_ROLE_ARN = `arn:aws:iam::${HOSTED_ACCOUNT_ID}:role/internal-admin`;
const HOSTED_GOV_ROLE_ARN = `arn:aws-us-gov:iam::${HOSTED_ACCOUNT_ID}:role/internal-admin`;

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_1");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const SETUP_SESSION_ID = ProviderSetupSessionIdSchema.make(
  "pss_01h455vb4pex5vsknk084sn02q"
);

const makeSession = (now: DateTime.Utc) => ({
  authMode: "iam-role" as const,
  configurationSetName: "mailquilt-events",
  createdAt: now,
  expiresAt: DateTime.addDuration(now, Duration.hours(24)),
  externalId: Option.some(Redacted.make("ext-session-123")),
  id: SETUP_SESSION_ID,
  providerConnectionId: CONNECTION_ID,
  region: "eu-west-1",
  snsConfirmedAt: null,
});

const makeCorePorts = (
  now: DateTime.Utc,
  counters: {
    consumeCalls: number;
    createCalls: number;
    sesInspectCalls: number;
  },
  hostedAwsAccountId: Option.Option<string> = Option.some(HOSTED_ACCOUNT_ID)
) =>
  Layer.mergeAll(
    Layer.succeed(CurrentOrganization, { id: ORG_ID }),
    Layer.succeed(CurrentUser, {
      email: "admin@acme.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: now,
    }),
    sesSetupConfigLayer({
      hostedAwsAccountId,
      hostedAwsCredentials: Option.some({
        accessKeyId: Redacted.make("test-hosted-access-key"),
        secretAccessKey: Redacted.make("test-hosted-secret-key"),
      }),
    }),
    Layer.succeed(RateLimiter, {
      consume: () =>
        Effect.succeed({
          allowed: true,
          limit: 20,
          remaining: 19,
          resetSeconds: 600,
        }),
    }),
    Layer.succeed(ProviderSetupSessions, {
      consume: () =>
        Effect.sync(() => {
          counters.consumeCalls += 1;

          return makeSession(now);
        }),
      create: () => Effect.die("unused"),
      findActiveForWebhook: () => Effect.die("unused"),
      get: () => Effect.succeed(makeSession(now)),
      markSnsConfirmed: () => Effect.die("unused"),
      pruneExpired: () => Effect.die("unused"),
    }),
    Layer.succeed(ProviderConnections, {
      all: Effect.succeed([]),
      create: (connection) =>
        Effect.sync(() => {
          counters.createCalls += 1;

          if (connection.provider !== "ses") {
            throw new Error("expected ses connection");
          }

          return new SesConnection({
            createdAt: now,
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: Option.getOrNull(connection.emailsPerMinute),
            from: connection.from,
            id: connection.reservedId ?? CONNECTION_ID,
            name: connection.name,
            provider: "ses",
            ses: {
              ...connection.ses,
              bouncePreflight: null,
              enforcementStatus: connection.ses.enforcementStatus ?? null,
              healthCheckedAt: connection.ses.healthCheckedAt ?? null,
              productionAccessEnabled:
                connection.ses.productionAccessEnabled ?? null,
              sendingEnabled: connection.ses.sendingEnabled ?? null,
              snsConfirmedAt: connection.ses.snsConfirmedAt ?? null,
              tenantName: connection.ses.tenantName ?? null,
              tenantStatus: connection.ses.tenantStatus ?? null,
              tenantStatusCause: connection.ses.tenantStatusCause ?? null,
              tenantStatusOrigin: connection.ses.tenantStatusOrigin ?? null,
              tenantStatusUpdatedAt:
                connection.ses.tenantStatusUpdatedAt ?? null,
            },
          });
        }),
      defaultForTransactional: Effect.succeed(Option.none()),
      existsSesConnection: () => Effect.die("unused"),
      get: () => Effect.die("unused"),
      makeCampaignDefault: () => Effect.die("unused"),
      makeTransactionalDefault: () => Effect.die("unused"),
      markSesSnsConfirmed: () => Effect.die("unused"),
      remove: () => Effect.die("unused"),
      removeSmtpWebhookSecret: () => Effect.die("unused"),
      saveSmtpWebhookSecret: () => Effect.die("unused"),
      takeSendSlot: () => Effect.die("unused"),
      takeSendSlots: () => Effect.die("unused"),
      update: () => Effect.die("unused"),
      updateMailgunWebhookConfig: () => Effect.die("unused"),
      updatePostmarkWebhookConfig: () => Effect.die("unused"),
      updateSendGridWebhookConfig: () => Effect.die("unused"),
      withCredentials: () => Effect.die("unused"),
      withSmtpWebhookSecret: () => Effect.die("unused"),
    }),
    Layer.succeed(PublicUrl, { origin: "https://mailquilt.test" }),
    Layer.succeed(SignedTokens, {
      sign: () => Effect.succeed("1.signed.token"),
      signCompact: () => Effect.succeed("1-compact-tag"),
      verify: () => Effect.die("unused"),
      verifyCompact: () => Effect.die("unused"),
    }),
    Layer.succeed(MailgunProvider, {
      configureWebhooks: () => Effect.die("unused"),
      inspect: () => Effect.die("unused"),
      send: () => Effect.die("unused"),
      verifyWebhook: () => Effect.die("unused"),
    }),
    Layer.mock(LettermintProvider, {}),
    Layer.succeed(PostmarkProvider, {
      configureWebhooks: () => Effect.die("unused"),
      createBroadcastStream: () => Effect.die("unused"),
      inspect: () => Effect.die("unused"),
      send: () => Effect.die("unused"),
      verifyWebhook: () => Effect.die("unused"),
    }),
    Layer.succeed(SendGridProvider, {
      configureWebhooks: () => Effect.die("unused"),
      inspect: () => Effect.die("unused"),
      send: () => Effect.die("unused"),
      verifyWebhook: () => Effect.die("unused"),
    }),
    Layer.succeed(SecurityEvents, {
      page: () => Effect.die("unused"),
      pruneOlderThan: () => Effect.die("unused"),
      record: () => Effect.void,
      recordForEmailOrganizations: () => Effect.void,
      recordForUserOrganizations: () => Effect.void,
      withTransaction: (effect) => effect,
    }),
    Layer.mock(Organizations, {
      ownerEmails: Effect.succeed({
        organizationName: "Acme",
        ownerEmails: [],
      }),
    }),
    Layer.succeed(SystemMailer, {
      send: () => Effect.void,
    }),
    Layer.succeed(SesProvider, {
      createDomainIdentity: () => Effect.die("unused"),
      inspect: () =>
        Effect.sync(() => {
          counters.sesInspectCalls += 1;

          return {
            canListIdentities: true,
            enforcementStatus: "HEALTHY" as const,
            identities: [],
            max24HourSend: 50_000,
            maxSendRate: 14,
            productionAccessEnabled: true,
            provider: "ses" as const,
            sendingEnabled: true,
            sentLast24Hours: 0,
          };
        }),
      maxSendRate: () => Effect.die("unused"),
      send: () => Effect.die("unused"),
    }),
    Layer.succeed(SmtpProvider, {
      send: () => Effect.die("unused"),
      verify: () => Effect.die("unused"),
    })
  );

describe("hosted SES IAM role account guard in provider connections", () => {
  it.effect(
    "inspectProviderConnection rejects role ARNs targeting Mailquilt's hosted AWS account before calling SesProvider",
    () =>
      Effect.gen(function* rejectsHostedRoleOnInspect() {
        const now = yield* DateTime.now;

        const counters = {
          consumeCalls: 0,
          createCalls: 0,
          sesInspectCalls: 0,
        };

        const ports = makeCorePorts(now, counters);

        for (const roleArn of [HOSTED_ROLE_ARN, HOSTED_GOV_ROLE_ARN]) {
          const outcome = yield* inspectProviderConnection({
            provider: "ses",
            ses: {
              authMode: "iam-role",
              configurationSetName: null,
              region: "eu-west-1",
              roleArn,
            },
            setupSessionId: SETUP_SESSION_ID,
          }).pipe(Effect.flip, Effect.provide(ports));

          assert.strictEqual(outcome._tag, "SendFailed");

          if (outcome._tag === "SendFailed") {
            assert.strictEqual(outcome.reason, "auth");
          }
        }

        assert.strictEqual(counters.sesInspectCalls, 0);
      })
  );

  it.effect(
    "inspectProviderConnection invokes SesProvider for a cross-account customer IAM role ARN",
    () =>
      Effect.gen(function* allowsCustomerRoleOnInspect() {
        const now = yield* DateTime.now;

        const counters = {
          consumeCalls: 0,
          createCalls: 0,
          sesInspectCalls: 0,
        };

        const ports = makeCorePorts(now, counters);

        const result = yield* inspectProviderConnection({
          provider: "ses",
          ses: {
            authMode: "iam-role",
            configurationSetName: null,
            region: "eu-west-1",
            roleArn: CUSTOMER_ROLE_ARN,
          },
          setupSessionId: SETUP_SESSION_ID,
        }).pipe(Effect.provide(ports));

        assert.strictEqual(result.provider, "ses");
        assert.strictEqual(counters.sesInspectCalls, 1);
      })
  );

  it.effect(
    "createProviderConnection rejects role ARNs targeting Mailquilt's hosted AWS account before consuming the setup session or saving",
    () =>
      Effect.gen(function* rejectsHostedRoleOnCreate() {
        const now = yield* DateTime.now;

        const counters = {
          consumeCalls: 0,
          createCalls: 0,
          sesInspectCalls: 0,
        };

        const ports = makeCorePorts(now, counters);

        for (const roleArn of [HOSTED_ROLE_ARN, HOSTED_GOV_ROLE_ARN]) {
          const outcome = yield* createProviderConnection({
            emailsPerMinute: Option.none(),
            from: { email: "news@acme.example", name: "Acme" },
            name: "SES Hosted Role",
            provider: "ses",
            ses: {
              authMode: "iam-role",
              configurationSetName: null,
              region: "eu-west-1",
              roleArn,
            },
            setupSessionId: SETUP_SESSION_ID,
          }).pipe(Effect.flip, Effect.provide(ports));

          assert.strictEqual(outcome._tag, "CredentialsRequired");
        }

        assert.strictEqual(counters.consumeCalls, 0);
        assert.strictEqual(counters.createCalls, 0);
      })
  );

  it.effect(
    "createProviderConnection saves a cross-account customer IAM role connection",
    () =>
      Effect.gen(function* allowsCustomerRoleOnCreate() {
        const now = yield* DateTime.now;

        const counters = {
          consumeCalls: 0,
          createCalls: 0,
          sesInspectCalls: 0,
        };

        const ports = makeCorePorts(now, counters);

        const created = yield* createProviderConnection({
          emailsPerMinute: Option.none(),
          from: { email: "news@acme.example", name: "Acme" },
          name: "SES Customer Role",
          provider: "ses",
          ses: {
            authMode: "iam-role",
            configurationSetName: null,
            region: "eu-west-1",
            roleArn: CUSTOMER_ROLE_ARN,
          },
          setupSessionId: SETUP_SESSION_ID,
        }).pipe(Effect.provide(ports));

        assert.strictEqual(created.id, CONNECTION_ID);
        assert.strictEqual(counters.consumeCalls, 1);
        assert.strictEqual(counters.createCalls, 1);
      })
  );

  it.effect(
    "createProviderConnection preserves null tenantStatusUpdatedAt when tenantHealth returns no timestamp instead of fabricating wall-clock now",
    () =>
      Effect.gen(function* preservesNullTenantStatusUpdatedAt() {
        const now = yield* DateTime.now;
        const awsTimestamp = DateTime.makeUnsafe("2026-12-20T08:00:00.000Z");

        const counters = {
          consumeCalls: 0,
          createCalls: 0,
          sesInspectCalls: 0,
        };

        let returnedUpdatedAt: DateTime.Utc | null = null;

        const basePorts = makeCorePorts(now, counters);

        const ports = Layer.merge(
          basePorts,
          Layer.succeed(SesProvider, {
            createDomainIdentity: () => Effect.die("unused"),
            inspect: () =>
              Effect.succeed({
                canListIdentities: true,
                enforcementStatus: "HEALTHY" as const,
                identities: [],
                max24HourSend: 50_000,
                maxSendRate: 14,
                productionAccessEnabled: true,
                provider: "ses" as const,
                sendingEnabled: true,
                sentLast24Hours: 0,
              }),
            maxSendRate: () => Effect.die("unused"),
            send: () => Effect.die("unused"),
            tenantHealth: () =>
              Effect.succeed(
                Option.some({
                  cause: null,
                  origin: null,
                  status: "DISABLED" as const,
                  tenantName: "client-acme",
                  updatedAt: returnedUpdatedAt,
                })
              ),
          })
        );

        const fallbackCreated = yield* createProviderConnection({
          emailsPerMinute: Option.none(),
          from: { email: "news@acme.example", name: "Acme" },
          name: "SES Fallback Tenant",
          provider: "ses",
          ses: {
            authMode: "iam-role",
            configurationSetName: null,
            region: "eu-west-1",
            roleArn: CUSTOMER_ROLE_ARN,
            tenantName: "client-acme",
          },
          setupSessionId: SETUP_SESSION_ID,
        }).pipe(Effect.provide(ports));

        assert.strictEqual(fallbackCreated.provider, "ses");

        if (fallbackCreated.provider === "ses") {
          assert.strictEqual(fallbackCreated.ses.tenantStatus, "DISABLED");
          assert.isNull(fallbackCreated.ses.tenantStatusUpdatedAt);
        }

        returnedUpdatedAt = awsTimestamp;

        const timestampedCreated = yield* createProviderConnection({
          emailsPerMinute: Option.none(),
          from: { email: "news@acme.example", name: "Acme" },
          name: "SES Timestamped Tenant",
          provider: "ses",
          ses: {
            authMode: "iam-role",
            configurationSetName: null,
            region: "eu-west-1",
            roleArn: CUSTOMER_ROLE_ARN,
            tenantName: "client-acme",
          },
          setupSessionId: SETUP_SESSION_ID,
        }).pipe(Effect.provide(ports));

        assert.strictEqual(timestampedCreated.provider, "ses");

        if (timestampedCreated.provider === "ses") {
          assert.deepStrictEqual(
            timestampedCreated.ses.tenantStatusUpdatedAt,
            awsTimestamp
          );
        }
      })
  );
});
