import { assert, describe, it } from "@effect/vitest";
import {
  ApiKeyIdSchema,
  McpOAuthGrantIdSchema,
  OrganizationIdSchema,
  OrganizationTwoFactorPolicy,
  UserIdSchema,
} from "@repo/domain";
import type { SecurityEventKind } from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { authenticateMcpBearerToken } from "../mcp/mcp-oauth.ts";
import { McpOAuthStore } from "../mcp/mcp-ports.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { ApiKeys } from "./api-keys.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { leaveOrganization, Members } from "./members.ts";
import {
  asMemberOf,
  asMemberOfIgnoringTwoFactor,
  asWritableMemberOf,
  Organizations,
} from "./organizations.ts";
import { SecurityEvents } from "./security-events.ts";
import {
  getOrganizationTwoFactorPolicy,
  updateOrganizationTwoFactorPolicy,
} from "./two-factor-policy.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const GRANT_ID = McpOAuthGrantIdSchema.make("mpg_01h455vb4pex5vsknk084sn02q");
const API_KEY_ID = ApiKeyIdSchema.make("key_01h455vb4pex5vsknk084sn02q");

const allowAllRateLimiter = Layer.succeed(RateLimiter, {
  consume: () =>
    Effect.succeed({
      allowed: true,
      limit: 100,
      remaining: 100,
      resetSeconds: 60,
    }),
  pruneExpired: Effect.succeed(0),
});

describe("Organization-required two-factor enforcement", () => {
  it.effect(
    "returns OrganizationNotFound for non-members even when the Organization requires 2FA",
    () =>
      Effect.gen(function* testNonMemberIsolation() {
        const now = yield* DateTime.now;

        const error = yield* Effect.succeed("secret").pipe(
          asMemberOf(ORG_ID, "member"),
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentUser, {
                email: "outsider@example.com",
                id: USER_ID,
                ipAddress: Option.none(),
                organizationAccess: {
                  organizationId: ORG_ID,
                  organizationName: "Fernhill Coffee",
                  requireTwoFactor: true,
                  role: null,
                  suspended: false,
                },
                signedInAt: now,
                twoFactorEnabled: false,
              }),
              Layer.mock(Organizations, {})
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "OrganizationNotFound");
      })
  );

  it.effect(
    "blocks unenrolled members via prefetched organizationAccess in asMemberOf and asWritableMemberOf",
    () =>
      Effect.gen(function* testPrefetchedEnforcement() {
        const now = yield* DateTime.now;

        const userLayer = Layer.succeed(CurrentUser, {
          email: "member@example.com",
          id: USER_ID,
          ipAddress: Option.none(),
          organizationAccess: {
            organizationId: ORG_ID,
            organizationName: "Fernhill Coffee",
            requireTwoFactor: true,
            role: "member",
            suspended: false,
          },
          signedInAt: now,
          twoFactorEnabled: false,
        });

        const orgLayer = Layer.mock(Organizations, {});

        const readError = yield* Effect.succeed("ok").pipe(
          asMemberOf(ORG_ID, "member"),
          Effect.provide(Layer.mergeAll(userLayer, orgLayer)),
          Effect.flip
        );

        assert.strictEqual(readError._tag, "OrganizationTwoFactorRequired");

        if (readError._tag === "OrganizationTwoFactorRequired") {
          assert.strictEqual(readError.organizationId, ORG_ID);
          assert.strictEqual(readError.organizationName, "Fernhill Coffee");
        }

        const writeError = yield* Effect.succeed("ok").pipe(
          asWritableMemberOf(ORG_ID, "member"),
          Effect.provide(
            Layer.mergeAll(
              userLayer,
              Layer.mock(Organizations, {
                accessOf: () => Effect.die("should use prefetched access"),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(writeError._tag, "OrganizationTwoFactorRequired");
      })
  );

  it.effect(
    "blocks unenrolled members via accessOf fallback and allows enrolled members",
    () =>
      Effect.gen(function* testAccessOfEnforcement() {
        const now = yield* DateTime.now;

        const unenrolledError = yield* Effect.succeed("ok").pipe(
          asMemberOf(ORG_ID, "member"),
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentUser, {
                email: "member@example.com",
                id: USER_ID,
                ipAddress: Option.none(),
                signedInAt: now,
                twoFactorEnabled: false,
              }),
              Layer.mock(Organizations, {
                accessOf: () =>
                  Effect.succeed(
                    Option.some({
                      organizationName: "Fernhill Coffee",
                      requireTwoFactor: true,
                      role: "member",
                      suspended: false,
                      twoFactorEnabled: false,
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(
          unenrolledError._tag,
          "OrganizationTwoFactorRequired"
        );

        const allowed = yield* Effect.succeed("ok").pipe(
          asMemberOf(ORG_ID, "member"),
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentUser, {
                email: "member@example.com",
                id: USER_ID,
                ipAddress: Option.none(),
                signedInAt: now,
                twoFactorEnabled: true,
              }),
              Layer.mock(Organizations, {
                accessOf: () =>
                  Effect.succeed(
                    Option.some({
                      organizationName: "Fernhill Coffee",
                      requireTwoFactor: true,
                      role: "member",
                      suspended: false,
                      twoFactorEnabled: true,
                    })
                  ),
              })
            )
          )
        );

        assert.strictEqual(allowed, "ok");
      })
  );

  it.effect(
    "exempts self-leave via asMemberOfIgnoringTwoFactor and records member_removed",
    () =>
      Effect.gen(function* testSelfLeaveExemption() {
        const now = yield* DateTime.now;
        const events: SecurityEventKind[] = [];
        const alerts: string[] = [];

        yield* leaveOrganization.pipe(
          asMemberOfIgnoringTwoFactor(ORG_ID, "member"),
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentUser, {
                email: "member@example.com",
                id: USER_ID,
                ipAddress: Option.none(),
                organizationAccess: {
                  organizationId: ORG_ID,
                  organizationName: "Fernhill Coffee",
                  requireTwoFactor: true,
                  role: "member",
                  suspended: false,
                },
                signedInAt: now,
                twoFactorEnabled: false,
              }),
              Layer.mock(Organizations, {
                ownerEmails: Effect.succeed({
                  organizationName: "Fernhill Coffee",
                  ownerEmails: ["owner@example.com"],
                }),
              }),
              Layer.mock(Members, {
                leave: Effect.succeed({ email: "member@example.com" }),
              }),
              Layer.mock(SecurityEvents, {
                record: (event) =>
                  Effect.sync(() => {
                    events.push(event.kind);
                  }),
                withTransaction: (effect) => effect,
              }),
              Layer.succeed(SystemMailer, {
                send: (email) =>
                  Effect.sync(() => {
                    alerts.push(email.to);
                  }),
              })
            )
          )
        );

        assert.deepStrictEqual(events, ["member_removed"]);
        assert.deepStrictEqual(alerts, ["owner@example.com"]);
      })
  );
});

describe("MCP OAuth 2FA enforcement and API key exemption", () => {
  it.effect(
    "rejects MCP OAuth bearer tokens when org requires 2FA and user lacks 2FA",
    () =>
      Effect.gen(function* testMcpOAuthBlocked() {
        const error = yield* authenticateMcpBearerToken(
          "mqt_testtoken123"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              allowAllRateLimiter,
              Layer.mock(ApiKeys, {}),
              Layer.mock(McpOAuthStore, {
                findActiveGrantByAccessTokenHash: () =>
                  Effect.succeed(
                    Option.some({
                      clientHost: "client.example.com",
                      clientId: "https://client.example.com/oauth",
                      clientName: "MCP Client",
                      id: GRANT_ID,
                      organizationId: ORG_ID,
                      organizationName: "Fernhill Coffee",
                      requireTwoFactor: true,
                      scopes: ["mcp:read"],
                      suspended: false,
                      twoFactorEnabled: false,
                      userId: USER_ID,
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "OrganizationTwoFactorRequired");
      })
  );

  it.effect(
    "allows MCP OAuth tokens for enrolled users and keeps mq_ API keys exempt",
    () =>
      Effect.gen(function* testMcpOAuthAllowedAndApiKeyExempt() {
        const oauthCaller = yield* authenticateMcpBearerToken(
          "mqt_testtoken456"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              allowAllRateLimiter,
              Layer.mock(ApiKeys, {}),
              Layer.mock(McpOAuthStore, {
                findActiveGrantByAccessTokenHash: () =>
                  Effect.succeed(
                    Option.some({
                      clientHost: "client.example.com",
                      clientId: "https://client.example.com/oauth",
                      clientName: "MCP Client",
                      id: GRANT_ID,
                      organizationId: ORG_ID,
                      organizationName: "Fernhill Coffee",
                      requireTwoFactor: true,
                      scopes: ["mcp:read"],
                      suspended: false,
                      twoFactorEnabled: true,
                      userId: USER_ID,
                    })
                  ),
                touchGrantLastUsed: () => Effect.void,
              })
            )
          )
        );

        assert.strictEqual(oauthCaller.authKind, "oauth");

        const apiKeyCaller = yield* authenticateMcpBearerToken(
          "mq_testapikey789"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              allowAllRateLimiter,
              Layer.mock(McpOAuthStore, {}),
              Layer.mock(ApiKeys, {
                findActiveByHash: () =>
                  Effect.succeed(
                    Option.some({
                      id: API_KEY_ID,
                      organizationId: ORG_ID,
                      scopes: ["contacts:read"],
                      suspended: false,
                    })
                  ),
                touchLastUsed: () => Effect.void,
              })
            )
          )
        );

        assert.strictEqual(apiKeyCaller.authKind, "api_key");
      })
  );
});

describe("updateOrganizationTwoFactorPolicy guards and audit trail", () => {
  it.effect("requires recent sign-in within 10 minutes", () =>
    Effect.gen(function* testStepUpRequired() {
      const now = yield* DateTime.now;
      const staleSignIn = DateTime.subtract(now, { minutes: 15 });

      const error = yield* updateOrganizationTwoFactorPolicy(true).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.succeed(CurrentUser, {
              email: "owner@example.com",
              id: USER_ID,
              ipAddress: Option.none(),
              signedInAt: staleSignIn,
              twoFactorEnabled: true,
            }),
            Layer.mock(Organizations, {}),
            Layer.mock(SecurityEvents, {}),
            Layer.mock(SystemMailer, {})
          )
        ),
        Effect.flip
      );

      assert.strictEqual(error._tag, "RecentSignInRequired");
    })
  );

  it.effect(
    "refuses enabling org-required 2FA when the caller has not enrolled 2FA themselves",
    () =>
      Effect.gen(function* testSelfLockoutGuard() {
        const now = yield* DateTime.now;

        const error = yield* updateOrganizationTwoFactorPolicy(true).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.succeed(CurrentUser, {
                email: "owner@example.com",
                id: USER_ID,
                ipAddress: Option.none(),
                signedInAt: now,
                twoFactorEnabled: false,
              }),
              Layer.mock(Organizations, {}),
              Layer.mock(SecurityEvents, {}),
              Layer.mock(SystemMailer, {})
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "TwoFactorEnrollmentRequired");
      })
  );

  it.effect(
    "reads policy and records security event + owner alert only when changed",
    () =>
      Effect.gen(function* testAuditOnPolicyChange() {
        const now = yield* DateTime.now;
        const recorded: SecurityEventKind[] = [];
        const alerts: string[] = [];

        const policy = new OrganizationTwoFactorPolicy({
          enrolledMemberCount: 3,
          requireTwoFactor: true,
          totalMemberCount: 5,
        });

        const baseLayers = (changed: boolean) =>
          Layer.mergeAll(
            Layer.succeed(CurrentOrganization, { id: ORG_ID }),
            Layer.succeed(CurrentUser, {
              email: "admin@example.com",
              id: USER_ID,
              ipAddress: Option.none(),
              signedInAt: now,
              twoFactorEnabled: true,
            }),
            Layer.mock(Organizations, {
              ownerEmails: Effect.succeed({
                organizationName: "Fernhill Coffee",
                ownerEmails: ["owner@example.com"],
              }),
              twoFactorPolicy: Effect.succeed(policy),
              updateTwoFactorPolicy: () =>
                Effect.succeed({
                  changed,
                  policy,
                }),
            }),
            Layer.mock(SecurityEvents, {
              record: (event) =>
                Effect.sync(() => {
                  recorded.push(event.kind);
                }),
              withTransaction: (effect) => effect,
            }),
            Layer.succeed(SystemMailer, {
              send: (email) =>
                Effect.sync(() => {
                  alerts.push(email.subject);
                }),
            })
          );

        const loaded = yield* getOrganizationTwoFactorPolicy.pipe(
          Effect.provide(baseLayers(false))
        );

        assert.strictEqual(loaded.enrolledMemberCount, 3);
        assert.strictEqual(loaded.totalMemberCount, 5);

        yield* updateOrganizationTwoFactorPolicy(true).pipe(
          Effect.provide(baseLayers(true))
        );

        assert.deepStrictEqual(recorded, [
          "organization_two_factor_required_enabled",
        ]);
        assert.strictEqual(alerts.length, 1);
        assert.include(alerts[0] ?? "", "Two-factor requirement enabled");

        yield* updateOrganizationTwoFactorPolicy(true).pipe(
          Effect.provide(baseLayers(false))
        );

        assert.strictEqual(recorded.length, 1);
        assert.strictEqual(alerts.length, 1);
      })
  );
});
