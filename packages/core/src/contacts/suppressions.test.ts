import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  SesConnection,
  SuppressionIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Redacted } from "effect";

import { CurrentOrganization } from "../organizations/current-organization.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import {
  addSuppressions,
  removeSuppression,
  Suppressions,
} from "./suppressions.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const TENANT_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const PLAIN_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
);

const SUPPRESSION_ID = SuppressionIdSchema.make(
  "sup_01h455vb4pex5vsknk084sn02q"
);

const NOW = DateTime.makeUnsafe("2026-12-30T10:00:00.000Z");

const makeSesConnection = (
  id: typeof TENANT_CONN_ID,
  tenantName: string | null
) =>
  new SesConnection({
    createdAt: NOW,
    defaultForCampaigns: tenantName !== null,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id,
    name: tenantName === null ? "Plain SES" : "Tenant SES",
    provider: "ses",
    ses: {
      authMode: "access-key",
      bouncePreflight: null,
      configurationSetName: null,
      enforcementStatus: "HEALTHY",
      healthCheckedAt: NOW,
      productionAccessEnabled: true,
      region: "us-east-1",
      roleArn: null,
      sendingEnabled: true,
      snsConfirmedAt: null,
      tenantName,
      tenantStatus: tenantName === null ? null : "ENABLED",
      tenantStatusCause: null,
      tenantStatusOrigin: null,
      tenantStatusUpdatedAt: null,
    },
  });

describe("manual suppression SES tenant sync", () => {
  it.effect(
    "best-effort syncs added and removed manual suppressions only to SES connections with tenantName and never fails on IAM denial",
    () =>
      Effect.gen(function* syncsManualSuppressionsSafely() {
        const tenantConn = makeSesConnection(TENANT_CONN_ID, "client-acme");
        const plainConn = makeSesConnection(PLAIN_CONN_ID, null);

        const sesOps: {
          readonly emailAddress: string;
          readonly op: "delete" | "put";
          readonly tenantName: string | null;
        }[] = [];

        let failSes = false;

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Suppressions, {
            add: (emails) =>
              Effect.succeed({ added: emails.length, alreadySuppressed: 0 }),
            removeReturningEmail: () => Effect.succeed("removed@example.com"),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([tenantConn, plainConn]),
            withCredentials: (id) =>
              Effect.succeed({
                connection: id === TENANT_CONN_ID ? tenantConn : plainConn,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            deleteSuppressedDestination: (settings, emailAddress) => {
              sesOps.push({
                emailAddress,
                op: "delete",
                tenantName: settings.account.tenantName ?? null,
              });

              if (failSes) {
                return Effect.fail(
                  new SendFailed({
                    detail: "AccessDeniedException",
                    reason: "auth",
                  })
                );
              }

              return Effect.void;
            },
            putSuppressedDestination: (settings, input) => {
              sesOps.push({
                emailAddress: input.emailAddress,
                op: "put",
                tenantName: settings.account.tenantName ?? null,
              });

              if (failSes) {
                return Effect.fail(
                  new SendFailed({
                    detail: "AccessDeniedException",
                    reason: "auth",
                  })
                );
              }

              return Effect.void;
            },
          })
        );

        const added = yield* addSuppressions(["manual@example.com"]).pipe(
          Effect.provide(layer)
        );

        assert.strictEqual(added.added, 1);

        failSes = true;

        yield* addSuppressions(["iam-denied@example.com"]).pipe(
          Effect.provide(layer)
        );
        yield* removeSuppression(SUPPRESSION_ID).pipe(Effect.provide(layer));

        assert.deepStrictEqual(sesOps, [
          {
            emailAddress: "manual@example.com",
            op: "put",
            tenantName: "client-acme",
          },
          {
            emailAddress: "iam-denied@example.com",
            op: "put",
            tenantName: "client-acme",
          },
          {
            emailAddress: "removed@example.com",
            op: "delete",
            tenantName: "client-acme",
          },
        ]);
      })
  );
});
