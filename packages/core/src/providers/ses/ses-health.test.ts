import { assert, describe, it } from "@effect/vitest";
import {
  MailAddress,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionName,
  SesRegion,
} from "@repo/domain";
import type { SesEnforcementStatus } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";

import { BillingAccounts } from "../../billing/billing.ts";
import { PublicUrl } from "../../instance/instance-config.ts";
import { SystemMailer } from "../../instance/system-mailer.ts";
import { Organizations } from "../../organizations/organizations.ts";
import { asQueuedFor } from "../../queue/queue.ts";
import { CredentialsUnreadable } from "../../security/credential-cipher.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { PollSesAccountHealth } from "./ses-health-job.ts";
import { pollSesAccountHealth } from "./ses-health.ts";
import type { SesHealthAlertKey } from "./ses-health.ts";
import { SesProvider } from "./ses-provider.ts";
import type { SesAccountHealthSnapshot } from "./ses-provider.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const POLL_JOB = new PollSesAccountHealth({
  organizationId: ORG_ID,
  providerConnectionId: CONNECTION_ID,
});

const BASE_CONNECTION = {
  createdAt: DateTime.makeUnsafe("2026-12-20T00:00:00.000Z"),
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: MailAddress.make("news@acme.example"), name: "Acme" },
  id: CONNECTION_ID,
  name: ProviderConnectionName.make("Amazon SES"),
  provider: "ses" as const,
  suppressionSync: {
    enabled: false,
    includeUnsubscribes: false,
    lastError: null,
    lastErrorAt: null,
    retryingCount: 0,
  },
  ses: {
    authMode: "access-key" as const,
    bouncePreflight: null,
    configurationSetName: null,
    enforcementStatus: null,
    healthCheckedAt: null,
    productionAccessEnabled: true,
    region: SesRegion.make("us-east-1"),
    roleArn: null,
    sendingEnabled: true,
    snsConfirmedAt: null,
    tenantName: null,
    tenantStatus: null,
    tenantStatusCause: null,
    tenantStatusOrigin: null,
    tenantStatusUpdatedAt: null,
  },
};

const BASE_CREDENTIALS = {
  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
  secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
};

const makeDeps = ({
  credentialsError = false,
  snapshot,
}: {
  readonly credentialsError?: boolean;
  readonly snapshot: () => Option.Option<SesAccountHealthSnapshot>;
}) => {
  const recorded: {
    readonly alertKey: SesHealthAlertKey | null;
    readonly enforcementStatus: SesEnforcementStatus | null;
    readonly sendingEnabled: boolean | null;
  }[] = [];

  const touched: DateTime.Utc[] = [];
  const emails: { readonly subject: string; readonly text: string }[] = [];
  let lastAlertKey: SesHealthAlertKey | null = null;

  const layer = Layer.mergeAll(
    Layer.mock(Organizations, {
      isSuspended: Effect.succeed(false),
      ownerEmails: Effect.succeed({
        organizationName: "Acme",
        ownerEmails: ["owner@acme.example"],
      }),
    }),
    Layer.mock(BillingAccounts, {
      isOrganizationReadOnly: () => Effect.succeed(false),
    }),
    Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
    Layer.mock(SystemMailer, {
      send: (message) =>
        Effect.sync(() => {
          emails.push({ subject: message.subject, text: message.text });
        }),
    }),
    Layer.mock(SesProvider, {
      accountHealth: () => Effect.succeed(snapshot()),
    }),
    Layer.mock(ProviderConnections, {
      recordSesAccountHealth: (_id, input) =>
        Effect.sync(() => {
          recorded.push({
            alertKey: input.alertKey,
            enforcementStatus: input.enforcementStatus,
            sendingEnabled: input.sendingEnabled,
          });

          const shouldAlert =
            input.alertKey !== null && lastAlertKey !== input.alertKey;

          lastAlertKey = input.alertKey;

          return Option.some({
            connectionName: "Amazon SES",
            region: "us-east-1",
            shouldAlert,
          });
        }),
      touchSesHealthCheckedAt: (_id, checkedAt) =>
        Effect.sync(() => {
          touched.push(checkedAt);
        }),
      withCredentials: () =>
        credentialsError
          ? Effect.fail(new CredentialsUnreadable())
          : Effect.succeed({
              connection: BASE_CONNECTION,
              credentials: BASE_CREDENTIALS,
              provider: "ses" as const,
            }),
    })
  );

  return { emails, layer, recorded, touched };
};

describe(pollSesAccountHealth, () => {
  it.effect(
    "prioritizes SHUTDOWN > SENDING_DISABLED > PROBATION so PROBATION -> SendingEnabled:false fires a second owner alert",
    () =>
      Effect.gen(function* probationToSendingDisabledAlert() {
        let current: SesAccountHealthSnapshot = {
          enforcementStatus: "PROBATION",
          productionAccessEnabled: true,
          sendingEnabled: true,
        };

        const deps = makeDeps({ snapshot: () => Option.some(current) });

        yield* Effect.gen(function* runPolls() {
          yield* pollSesAccountHealth(CONNECTION_ID).pipe(
            asQueuedFor(POLL_JOB)
          );

          current = {
            enforcementStatus: "PROBATION",
            productionAccessEnabled: true,
            sendingEnabled: false,
          };

          yield* pollSesAccountHealth(CONNECTION_ID).pipe(
            asQueuedFor(POLL_JOB)
          );
        }).pipe(Effect.provide(deps.layer));

        assert.deepStrictEqual(
          deps.recorded.map((entry) => entry.alertKey),
          ["PROBATION", "SENDING_DISABLED"]
        );
        assert.strictEqual(deps.emails.length, 2);
        assert.include(deps.emails[0]?.text ?? "", "Account on probation");
        assert.include(
          deps.emails[1]?.text ?? "",
          "Sending disabled on SES account"
        );
        assert.include(
          deps.emails[1]?.text ?? "",
          "Sending is currently turned off for this SES account"
        );
      })
  );

  it.effect(
    "stamps ses_health_checked_at when accountHealth returns Option.none() or credentials are unreadable without overwriting health state or alerting",
    () =>
      Effect.gen(function* stampsCheckedAtOnUnpollable() {
        const sendOnlyDeps = makeDeps({ snapshot: () => Option.none() });

        yield* pollSesAccountHealth(CONNECTION_ID).pipe(
          asQueuedFor(POLL_JOB),
          Effect.provide(sendOnlyDeps.layer)
        );

        assert.strictEqual(sendOnlyDeps.touched.length, 1);
        assert.strictEqual(sendOnlyDeps.recorded.length, 0);
        assert.strictEqual(sendOnlyDeps.emails.length, 0);

        const unreadableDeps = makeDeps({
          credentialsError: true,
          snapshot: () => Option.none(),
        });

        yield* pollSesAccountHealth(CONNECTION_ID).pipe(
          asQueuedFor(POLL_JOB),
          Effect.provide(unreadableDeps.layer)
        );

        assert.strictEqual(unreadableDeps.touched.length, 1);
        assert.strictEqual(unreadableDeps.recorded.length, 0);
        assert.strictEqual(unreadableDeps.emails.length, 0);
      })
  );

  it.effect(
    "polls tenantHealth when tenantName is configured, alerts owners once on DISABLED, and keeps account health intact when tenantHealth returns None",
    () =>
      Effect.gen(function* pollsTenantHealth() {
        const tenantConnection = {
          ...BASE_CONNECTION,
          ses: {
            ...BASE_CONNECTION.ses,
            tenantName: "client-acme",
          },
        };

        const emails: { readonly subject: string; readonly text: string }[] =
          [];

        const tenantUpdates: {
          readonly region: string | null | undefined;
          readonly status: string;
          readonly updatedAt: DateTime.Utc | null;
        }[] = [];

        let tenantAlerted = false;

        let currentTenantHealth: Option.Option<{
          readonly cause: string | null;
          readonly origin: "AWS_SES" | "CUSTOMER_MANAGED" | null;
          readonly status: "ENABLED" | "REINSTATED" | "DISABLED";
          readonly tenantName: string;
          readonly updatedAt: DateTime.Utc | null;
        }> = Option.some({
          cause: "Elevated bounce rate",
          origin: "AWS_SES",
          status: "DISABLED",
          tenantName: "client-acme",
          updatedAt: DateTime.makeUnsafe("2026-12-30T10:00:00.000Z"),
        });

        const layer = Layer.mergeAll(
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
            ownerEmails: Effect.succeed({
              organizationName: "Acme",
              ownerEmails: ["owner@acme.example"],
            }),
          }),
          Layer.mock(BillingAccounts, {
            isOrganizationReadOnly: () => Effect.succeed(false),
          }),
          Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
          Layer.mock(SystemMailer, {
            send: (message) =>
              Effect.sync(() => {
                emails.push({ subject: message.subject, text: message.text });
              }),
          }),
          Layer.mock(SesProvider, {
            accountHealth: () =>
              Effect.succeed(
                Option.some({
                  enforcementStatus: "HEALTHY" as const,
                  productionAccessEnabled: true,
                  sendingEnabled: true,
                })
              ),
            tenantHealth: () => Effect.succeed(currentTenantHealth),
          }),
          Layer.mock(ProviderConnections, {
            recordSesAccountHealth: () =>
              Effect.succeed(
                Option.some({
                  connectionName: "Amazon SES",
                  region: "us-east-1",
                  shouldAlert: false,
                })
              ),
            recordSesTenantStatus: (_id, input) =>
              Effect.sync(() => {
                tenantUpdates.push({
                  region: input.region,
                  status: input.status,
                  updatedAt: input.updatedAt,
                });

                const shouldAlert =
                  input.status === "DISABLED" && !tenantAlerted;

                if (shouldAlert) {
                  tenantAlerted = true;
                }

                return Option.some({
                  connectionName: "Amazon SES",
                  pausedCampaigns: [],
                  region: "us-east-1",
                  shouldAlert,
                  tenantName: input.tenantName,
                });
              }),
            withCredentials: () =>
              Effect.succeed({
                connection: tenantConnection,
                credentials: BASE_CREDENTIALS,
                provider: "ses" as const,
              }),
          })
        );

        yield* Effect.gen(function* runTwiceThenFallbackThenNone() {
          yield* pollSesAccountHealth(CONNECTION_ID).pipe(
            asQueuedFor(POLL_JOB)
          );
          yield* pollSesAccountHealth(CONNECTION_ID).pipe(
            asQueuedFor(POLL_JOB)
          );

          currentTenantHealth = Option.some({
            cause: null,
            origin: null,
            status: "ENABLED",
            tenantName: "client-acme",
            updatedAt: null,
          });
          yield* pollSesAccountHealth(CONNECTION_ID).pipe(
            asQueuedFor(POLL_JOB)
          );

          currentTenantHealth = Option.none();
          yield* pollSesAccountHealth(CONNECTION_ID).pipe(
            asQueuedFor(POLL_JOB)
          );
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(tenantUpdates, [
          {
            region: "us-east-1",
            status: "DISABLED",
            updatedAt: DateTime.makeUnsafe("2026-12-30T10:00:00.000Z"),
          },
          {
            region: "us-east-1",
            status: "DISABLED",
            updatedAt: DateTime.makeUnsafe("2026-12-30T10:00:00.000Z"),
          },
          {
            region: "us-east-1",
            status: "ENABLED",
            updatedAt: null,
          },
        ]);
        assert.lengthOf(emails, 1);
        assert.include(emails[0]?.subject ?? "", "client-acme");
        assert.include(emails[0]?.text ?? "", "Elevated bounce rate");
      })
  );
});
