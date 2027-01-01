import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  addSendingDomain,
  ApiKeys,
  asInstanceAdmin,
  asMemberOf,
  asSignedIn,
  Automations,
  BillingAccounts,
  Campaigns,
  createCampaign,
  CredentialCipher,
  DeploymentMode,
  Invitations,
  Members,
  Organizations,
  Preferences,
  ProviderConnections,
  ProviderSetupSessions,
  Queue,
  scheduleCampaign,
  Scheduler,
  sendCampaign,
  SendingDomains,
  Sessions,
  SignupForms,
  TransactionalMessages,
  updateCampaign,
} from "@repo/core";
import { txtRecord } from "@repo/core/testing";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  ContactIdSchema,
  InvitationIdSchema,
  ListIdSchema,
  MemberIdSchema,
  OrganizationIdSchema,
  SendFailed,
  StepIdSchema,
  UserIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { DatabaseLive } from "../src/database.ts";
import { ApiKeysLive } from "../src/repositories/api-keys.ts";
import { AutomationsLive } from "../src/repositories/automations.ts";
import { BillingAccountsLive } from "../src/repositories/billing-accounts.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { InstanceLive } from "../src/repositories/instance.ts";
import { InvitationsLive } from "../src/repositories/invitations.ts";
import { MembersLive } from "../src/repositories/members.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { PreferencesLive } from "../src/repositories/preferences.ts";
import { ProviderConnectionsLive } from "../src/repositories/provider-connections.ts";
import { ProviderSetupSessionsLive } from "../src/repositories/provider-setup-sessions.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { SendingDomainsLive } from "../src/repositories/sending-domains.ts";
import { SignupFormsLive } from "../src/repositories/signup-forms.ts";
import { TransactionalMessagesLive } from "../src/repositories/transactional-messages.ts";
import { openMigratedDatabase, PostgresLive } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_lock_owner");
const MEMBER_USER_ID = UserIdSchema.make("usr_lock_member");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const MEMBER_ID = MemberIdSchema.make("mem_01h455vb4pex5vsknk084sn02r");

const assertFailureTag = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
  expectedTag: string,
  expectedRequired?: "owner" | "admin"
) =>
  Effect.gen(function* checkFailure() {
    const outcome = yield* Effect.result(effect);

    assert.strictEqual(outcome._tag, "Failure");

    if (outcome._tag === "Failure") {
      assert.strictEqual(outcome.failure._tag, expectedTag);

      if (expectedRequired !== undefined && "required" in outcome.failure) {
        assert.strictEqual(outcome.failure.required, expectedRequired);
      }
    }
  });

const setupDatabase = Effect.gen(function* setupLockingDatabase() {
  const { pg, url } = yield* openMigratedDatabase();
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* Effect.gen(function* seed() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email, instance_admin)
      values
        (${OWNER_ID}, 'Owner', 'owner@example.com', true),
        (${MEMBER_USER_ID}, 'Member', 'member@example.com', false)
    `;
    yield* sql`
      insert into organizations (id, name)
      values
        (${ORG_ID}, 'Acme'),
        (${OTHER_ORG_ID}, 'Beta')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values
        ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, ${OWNER_ID}, 'owner'),
        (${MEMBER_ID}, ${ORG_ID}, ${MEMBER_USER_ID}, 'member'),
        ('mem_01h455vb4pex5vsknk084sn02s', ${OTHER_ORG_ID}, ${OWNER_ID}, 'owner')
    `;
  }).pipe(Effect.provide(pg));

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@example.com",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
      })
    ),
  });

  const cipher = Layer.succeed(CredentialCipher, {
    open: (sealed) => Effect.succeed(Redacted.make(sealed.value)),
    seal: (plain) =>
      Effect.succeed({ keyVersion: 1, value: Redacted.value(plain) }),
  });

  const repos = Layer.mergeAll(
    pg,
    sessions,
    InstanceLive.pipe(
      Layer.provide(database),
      Layer.provide(cipher),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    OrganizationsLive.pipe(
      Layer.provide(Layer.mergeAll(database, cipher)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ApiKeysLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    BillingAccountsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    MembersLive.pipe(Layer.provide(database)),
    InvitationsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ProviderConnectionsLive.pipe(
      Layer.provide(database),
      Layer.provide(cipher),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ProviderSetupSessionsLive.pipe(
      Layer.provide(database),
      Layer.provide(cipher),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    PreferencesLive.pipe(Layer.provide(database)),
    RateLimiterLive.pipe(Layer.provide(database)),
    CampaignsLive.pipe(
      Layer.provide(Layer.mergeAll(database, cipher)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    SendingDomainsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    SignupFormsLive.pipe(
      Layer.provide(Layer.mergeAll(database, cipher)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    TransactionalMessagesLive.pipe(
      Layer.provide(Layer.mergeAll(database, cipher)),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );

  return { cipher, repos, url };
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "Repository locking, error handling, and consistency",
  (test) => {
    test.effect(
      "returns OrganizationNotFound instead of defects when the Organization disappears mid-request",
      () =>
        Effect.gen(function* missingOrganizationErrors() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const organizations = yield* Organizations;
            const invitations = yield* Invitations;

            yield* sql`delete from organizations where id = ${ORG_ID}`;

            const currentErr = yield* organizations.current.pipe(Effect.flip);

            const postalErr = yield* organizations
              .updatePostalAddress("1 High Street")
              .pipe(Effect.flip);

            const trackingErr = yield* organizations
              .updateTrackingDomain("track.example.com")
              .pipe(Effect.flip);

            const expiresAt = DateTime.add(
              yield* TestClock.withLive(DateTime.now),
              { days: 7 }
            );

            const inviteCreateErr = yield* invitations
              .create({
                email: "new@example.com",
                expiresAt,
                invitedBy: OWNER_ID,
                role: "member",
              })
              .pipe(Effect.flip);

            const inviteResendErr = yield* invitations
              .resend({
                expiresAt,
                invitationId: InvitationIdSchema.make(
                  "inv_01h455vb4pex5vsknk084sn02q"
                ),
                invitedBy: OWNER_ID,
              })
              .pipe(Effect.flip);

            assert.strictEqual(currentErr._tag, "OrganizationNotFound");
            assert.strictEqual(postalErr._tag, "OrganizationNotFound");
            assert.strictEqual(trackingErr._tag, "OrganizationNotFound");
            assert.strictEqual(inviteCreateErr._tag, "OrganizationNotFound");
            assert.strictEqual(inviteResendErr._tag, "OrganizationNotFound");
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "reports whether state actually changed from locked suspend, unsuspend, updateRole, and makeCampaignDefault mutations",
      () =>
        Effect.gen(function* stateChangeReporting() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* checkSuspendAndUnsuspend() {
            const organizations = yield* Organizations;

            const unsuspendNoOp = yield* organizations.unsuspend(ORG_ID);
            assert.isFalse(unsuspendNoOp.changed);

            const firstSuspend = yield* organizations.suspend(ORG_ID, "Abuse");
            assert.isTrue(firstSuspend.changed);
            assert.isNotNull(firstSuspend.organization.suspendedAt);

            const secondSuspend = yield* organizations.suspend(
              ORG_ID,
              "Abuse again"
            );

            assert.isFalse(secondSuspend.changed);

            const firstUnsuspend = yield* organizations.unsuspend(ORG_ID);
            assert.isTrue(firstUnsuspend.changed);
            assert.isNull(firstUnsuspend.organization.suspendedAt);
          }).pipe(asInstanceAdmin, asSignedIn(), Effect.provide(repos));

          yield* Effect.gen(function* checkRoleAndCampaignDefault() {
            const members = yield* Members;
            const connections = yield* ProviderConnections;

            const roleNoOp = yield* members.updateRole(MEMBER_ID, "member");
            assert.isFalse(roleNoOp.changed);
            assert.strictEqual(roleNoOp.previousRole, "member");
            assert.strictEqual(roleNoOp.member.role, "member");

            const roleChanged = yield* members.updateRole(MEMBER_ID, "admin");
            assert.isTrue(roleChanged.changed);
            assert.strictEqual(roleChanged.previousRole, "member");
            assert.strictEqual(roleChanged.member.role, "admin");

            const smtpA = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: "a@example.com", name: "Acme" },
              name: "SMTP A",
              provider: "smtp",
              smtp: { host: "smtp.a.example", port: 587, security: "starttls" },
            });

            const smtpB = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: "b@example.com", name: "Acme" },
              name: "SMTP B",
              provider: "smtp",
              smtp: { host: "smtp.b.example", port: 587, security: "starttls" },
            });

            assert.isTrue(smtpA.defaultForCampaigns);
            assert.isFalse(smtpB.defaultForCampaigns);

            const defaultNoOp = yield* connections.makeCampaignDefault(
              smtpA.id
            );

            assert.isFalse(defaultNoOp.changed);

            const defaultChanged = yield* connections.makeCampaignDefault(
              smtpB.id
            );

            assert.isTrue(defaultChanged.changed);
            assert.isTrue(defaultChanged.connection.defaultForCampaigns);
            assert.isTrue(smtpA.defaultForTransactional);
            assert.isFalse(smtpB.defaultForTransactional);

            const transactionalNoOp =
              yield* connections.makeTransactionalDefault(smtpA.id);

            assert.isFalse(transactionalNoOp.changed);

            const transactionalChanged =
              yield* connections.makeTransactionalDefault(smtpB.id);

            assert.isTrue(transactionalChanged.changed);
            assert.isTrue(
              transactionalChanged.connection.defaultForTransactional
            );
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "updates consent_source, consented_at, and updated_at when lifting Opt-out on a List already subscribed",
      () =>
        Effect.gen(function* liftOptOutUpdatesConsentMetadata() {
          const { repos } = yield* setupDatabase;
          const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn02q"
          );

          yield* Effect.gen(function* runPreferencesLift() {
            const sql = yield* SqlClient.SqlClient;
            const preferences = yield* Preferences;

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${listId}, ${ORG_ID}, 'Weekly')
            `;
            yield* sql`
              insert into contacts (id, organization_id, email, opted_out_at)
              values (${contactId}, ${ORG_ID}, 'ada@example.com', now() - interval '1 hour')
            `;
            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at, updated_at)
              values (
                'sub_01h455vb4pex5vsknk084sn02q',
                ${ORG_ID},
                ${listId},
                ${contactId},
                'subscribed',
                'member',
                now() - interval '2 days',
                now() - interval '2 days'
              )
            `;

            const [before] = yield* sql<{
              readonly consent_source: string | null;
              readonly consented_at: Date | null;
              readonly updated_at: Date;
            }>`
              select consent_source, consented_at, updated_at
              from subscriptions
              where id = 'sub_01h455vb4pex5vsknk084sn02q'
            `;

            yield* preferences.subscribe(contactId, listId);

            const [after] = yield* sql<{
              readonly consent_source: string | null;
              readonly consented_at: Date | null;
              readonly updated_at: Date;
            }>`
              select consent_source, consented_at, updated_at
              from subscriptions
              where id = 'sub_01h455vb4pex5vsknk084sn02q'
            `;

            assert.strictEqual(before?.consent_source, "member");
            assert.strictEqual(after?.consent_source, "preferences");
            assert.isAbove(
              after?.consented_at?.getTime() ?? 0,
              before?.consented_at?.getTime() ?? Number.POSITIVE_INFINITY
            );
            assert.isAbove(
              after?.updated_at.getTime() ?? 0,
              before?.updated_at.getTime() ?? Number.POSITIVE_INFINITY
            );
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "scopes signup-form slug uniqueness to enabled forms only so unpublished slugs never block or leak across Organizations",
      () =>
        Effect.gen(function* unpublishedSlugScoping() {
          const { repos } = yield* setupDatabase;
          const listA = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn03a");
          const listB = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn03b");

          yield* Effect.gen(function* seedLists() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into lists (id, organization_id, name)
              values
                (${listA}, ${ORG_ID}, 'Org A List'),
                (${listB}, ${OTHER_ORG_ID}, 'Org B List')
            `;
          }).pipe(Effect.provide(repos));

          yield* Effect.gen(function* saveUnpublishedA() {
            const signupForms = yield* SignupForms;

            const saved = yield* signupForms.update(listA, {
              enabled: false,
              slug: "shared-draft",
            });

            assert.isFalse(saved.enabled);
            assert.strictEqual(saved.slug, "shared-draft");
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          yield* Effect.gen(function* publishB() {
            const signupForms = yield* SignupForms;

            const draftB = yield* signupForms.update(listB, {
              enabled: false,
              slug: "shared-draft",
            });

            assert.strictEqual(draftB.slug, "shared-draft");

            const enabledB = yield* signupForms.update(listB, {
              enabled: true,
              slug: "shared-draft",
            });

            assert.isTrue(enabledB.enabled);
          }).pipe(
            asMemberOf(OTHER_ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          const enableConflict = yield* Effect.gen(function* enableConflictA() {
            const signupForms = yield* SignupForms;

            return yield* signupForms
              .update(listA, { enabled: true, slug: "shared-draft" })
              .pipe(Effect.flip);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.strictEqual(enableConflict._tag, "SignupFormSlugTaken");

          yield* Effect.gen(function* disableB() {
            const signupForms = yield* SignupForms;

            yield* signupForms.update(listB, {
              enabled: false,
              slug: "shared-draft",
            });
          }).pipe(
            asMemberOf(OTHER_ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          yield* Effect.gen(function* enableA() {
            const signupForms = yield* SignupForms;

            const enabledA = yield* signupForms.update(listA, {
              enabled: true,
              slug: "shared-draft",
            });

            assert.isTrue(enabledA.enabled);
            assert.strictEqual(enabledA.slug, "shared-draft");
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "ensure_organization_has_owner uses FOR NO KEY UPDATE so concurrent child inserts referencing organizations do not block",
      () =>
        Effect.gen(function* ownerTriggerDoesNotBlockFkChildren() {
          const { url } = yield* setupDatabase;
          const connA = PgClient.layer({ url: Redacted.make(url) });
          const connB = PgClient.layer({ url: Redacted.make(url) });

          yield* Effect.gen(function* addSecondOwner() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update members set role = 'owner' where id = ${MEMBER_ID}
            `;
          }).pipe(Effect.provide(connA));

          const triggerRan = yield* Deferred.make<undefined>();
          const finishDelete = yield* Deferred.make<undefined>();

          const ownerDeleteFiber = yield* Effect.gen(
            function* deleteOneOwner() {
              const sql = yield* SqlClient.SqlClient;

              yield* sql.withTransaction(
                Effect.gen(function* tx() {
                  yield* sql`delete from members where id = ${MEMBER_ID}`;
                  yield* Deferred.succeed(triggerRan, undefined);
                  yield* Deferred.await(finishDelete);
                })
              );
            }
          ).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(triggerRan);

          yield* Effect.gen(function* insertChildUnderShortLockTimeout() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* insertList() {
                yield* sql`select set_config('lock_timeout', '200ms', true)`;
                yield* sql`
                  insert into lists (id, organization_id, name)
                  values ('lst_01h455vb4pex5vsknk084sn04a', ${ORG_ID}, 'Non-blocking')
                `;
              })
            );
          }).pipe(
            Effect.provide(connB),
            Effect.ensuring(
              Deferred.succeed(finishDelete, undefined).pipe(
                Effect.andThen(Fiber.join(ownerDeleteFiber))
              )
            )
          );

          const [inserted] = yield* Effect.gen(function* checkInserted() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from lists
              where id = 'lst_01h455vb4pex5vsknk084sn04a'
            `;
          }).pipe(Effect.provide(connB));

          assert.strictEqual(inserted?.count, 1);
        })
    );

    test.effect(
      "catches concurrent Campaign edits during Sending Domain DNS checks on send and schedule",
      () =>
        Effect.gen(function* sendingDomainCasRace() {
          const { repos } = yield* setupDatabase;
          const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn05a");

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn05a"
          );

          const READY_DKIM_KEY =
            "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC";

          const makePausedDns = (
            pauseHost: string,
            dnsStarted: Deferred.Deferred<undefined>,
            allowDnsToFinish: Deferred.Deferred<undefined>,
            queriedHosts: string[]
          ) => {
            let pausedOnce = false;

            return Layer.succeed(
              Dns.Dns,
              Dns.make({
                lookup: () => Effect.die("Unexpected DNS lookup"),
                resolve: (hostname, recordType) =>
                  Effect.gen(function* resolveScripted() {
                    queriedHosts.push(hostname);

                    if (!pausedOnce && hostname === pauseHost) {
                      pausedOnce = true;
                      yield* Deferred.succeed(dnsStarted, undefined);
                      yield* Deferred.await(allowDnsToFinish);
                    }

                    if (
                      recordType === "TXT" &&
                      (hostname === "s1._domainkey.ready.example" ||
                        hostname === "s1._domainkey.other-ready.example")
                    ) {
                      return [txtRecord(READY_DKIM_KEY)];
                    }

                    if (
                      recordType === "TXT" &&
                      (hostname === "_dmarc.ready.example" ||
                        hostname === "_dmarc.other-ready.example")
                    ) {
                      return [txtRecord("v=DMARC1; p=reject")];
                    }

                    return [];
                  }),
              })
            );
          };

          const seedFixture = Effect.gen(function* seedCampaignFixture() {
            const sql = yield* SqlClient.SqlClient;
            const organizations = yield* Organizations;
            const connections = yield* ProviderConnections;

            yield* organizations.updatePostalAddress("1 High Street");
            yield* addSendingDomain({
              dkimSelectors: ["s1"],
              domain: "ready.example",
            });
            yield* addSendingDomain({
              dkimSelectors: ["s1"],
              domain: "other-ready.example",
            });

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${listId}, ${ORG_ID}, 'News')
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${contactId}, ${ORG_ID}, 'ada@example.com')
            `;
            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status)
              values ('sub_01h455vb4pex5vsknk084sn05a', ${ORG_ID}, ${listId}, ${contactId}, 'subscribed')
            `;

            const connection = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: "news@ready.example", name: "Acme" },
              name: "SMTP",
              provider: "smtp",
              smtp: {
                host: "smtp.ready.example",
                port: 587,
                security: "starttls",
              },
            });

            return connection.id;
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          const connectionId = yield* seedFixture;

          const baseDraft = (
            fromEmail: string,
            options?: {
              readonly trackClicks?: boolean;
              readonly trackOpens?: boolean;
            }
          ) => ({
            excludedListIds: [] as const,
            excludedSegmentIds: [] as const,
            from: { email: fromEmail, name: "Acme" },
            html: "<p>Hello</p>",
            listIds: [listId] as const,
            providerConnectionId: connectionId,
            segmentIds: [] as const,
            subject: "Hello",
            trackClicks: options?.trackClicks ?? false,
            trackOpens: options?.trackOpens ?? false,
          });

          yield* Effect.gen(function* sendSwapToUnverified() {
            const dnsStarted = yield* Deferred.make<undefined>();
            const allowDns = yield* Deferred.make<undefined>();
            const queriedHosts: string[] = [];
            let enqueued = 0;

            const env = Layer.mergeAll(
              repos,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.succeed(Queue, {
                enqueue: (messages) =>
                  Effect.sync(() => {
                    enqueued += messages.length;
                  }),
              }),
              Layer.succeed(Scheduler, {
                schedule: () => Effect.void,
              }),
              makePausedDns(
                "s1._domainkey.ready.example",
                dnsStarted,
                allowDns,
                queriedHosts
              )
            );

            yield* Effect.gen(function* runSendRace() {
              const draft = yield* createCampaign(
                baseDraft("news@ready.example")
              );

              const sendFiber = yield* sendCampaign(draft.id).pipe(
                Effect.flip,
                Effect.forkChild
              );

              yield* Deferred.await(dnsStarted);
              yield* updateCampaign(
                draft.id,
                baseDraft("news@unverified.example")
              );
              yield* Deferred.succeed(allowDns, undefined);

              const failure = yield* Fiber.join(sendFiber);
              const campaigns = yield* Campaigns;
              const after = yield* campaigns.get(draft.id);
              const sql = yield* SqlClient.SqlClient;

              const [recipientCount] = yield* sql<{ readonly count: number }>`
                select count(*)::int as count
                from campaign_recipients
                where campaign_id = ${draft.id}
              `;

              assert.strictEqual(failure._tag, "SendingDomainRequired");
              assert.strictEqual(after.status, "draft");
              assert.strictEqual(after.from?.email, "news@unverified.example");
              assert.strictEqual(enqueued, 0);
              assert.strictEqual(recipientCount?.count, 0);
            }).pipe(
              asMemberOf(ORG_ID, "owner"),
              asSignedIn(),
              Effect.provide(env)
            );
          });

          yield* Effect.gen(function* scheduleSwapToUnverified() {
            const dnsStarted = yield* Deferred.make<undefined>();
            const allowDns = yield* Deferred.make<undefined>();
            const queriedHosts: string[] = [];
            let scheduledJobs = 0;

            const env = Layer.mergeAll(
              repos,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.succeed(Queue, { enqueue: () => Effect.void }),
              Layer.succeed(Scheduler, {
                schedule: () =>
                  Effect.sync(() => {
                    scheduledJobs += 1;
                  }),
              }),
              makePausedDns(
                "s1._domainkey.ready.example",
                dnsStarted,
                allowDns,
                queriedHosts
              )
            );

            yield* Effect.gen(function* runScheduleRace() {
              const draft = yield* createCampaign(
                baseDraft("news@ready.example")
              );

              const scheduleFiber = yield* scheduleCampaign(draft.id, {
                localDateTime: "2099-12-01T09:00",
                timeZone: "UTC",
              }).pipe(Effect.flip, Effect.forkChild);

              yield* Deferred.await(dnsStarted);
              yield* updateCampaign(
                draft.id,
                baseDraft("news@unverified.example")
              );
              yield* Deferred.succeed(allowDns, undefined);

              const failure = yield* Fiber.join(scheduleFiber);
              const campaigns = yield* Campaigns;
              const after = yield* campaigns.get(draft.id);

              assert.strictEqual(failure._tag, "SendingDomainRequired");
              assert.strictEqual(after.status, "draft");
              assert.isNull(after.schedule);
              assert.strictEqual(scheduledJobs, 0);
            }).pipe(
              asMemberOf(ORG_ID, "owner"),
              asSignedIn(),
              Effect.provide(env)
            );
          });

          yield* Effect.gen(function* sendTrackingToggleRace() {
            const dnsStarted = yield* Deferred.make<undefined>();
            const allowDns = yield* Deferred.make<undefined>();
            const queriedHosts: string[] = [];
            let enqueued = 0;
            let scheduledJobs = 0;

            const env = Layer.mergeAll(
              repos,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.succeed(Queue, {
                enqueue: (messages) =>
                  Effect.sync(() => {
                    enqueued += messages.length;
                  }),
              }),
              Layer.succeed(Scheduler, {
                schedule: () =>
                  Effect.sync(() => {
                    scheduledJobs += 1;
                  }),
              }),
              makePausedDns(
                "s1._domainkey.ready.example",
                dnsStarted,
                allowDns,
                queriedHosts
              )
            );

            yield* Effect.gen(function* runTrackingRace() {
              const organizations = yield* Organizations;

              const draft = yield* createCampaign(
                baseDraft("news@ready.example", { trackOpens: false })
              );

              const sendFiber = yield* sendCampaign(draft.id).pipe(
                Effect.flip,
                Effect.forkChild
              );

              yield* Deferred.await(dnsStarted);
              yield* organizations.updateTrackingDomain("track.ready.example");
              yield* organizations.saveTrackingDomainCheck(
                "track.ready.example",
                {
                  checkedAt: yield* DateTime.now,
                  cnameTarget: "pages.mailquilt.test",
                  dnsHost: "unknown",
                  dnsZoneApex: null,
                  foundTargets: ["pages.mailquilt.test"],
                  problem: null,
                  status: "verified",
                }
              );
              yield* updateCampaign(
                draft.id,
                baseDraft("news@ready.example", { trackOpens: true })
              );
              yield* organizations.updateTrackingDomain(null);
              yield* Deferred.succeed(allowDns, undefined);

              const failure = yield* Fiber.join(sendFiber);
              const campaigns = yield* Campaigns;
              const after = yield* campaigns.get(draft.id);

              assert.strictEqual(failure._tag, "TrackingDomainRequired");
              assert.strictEqual(after.status, "draft");
              assert.strictEqual(enqueued, 0);
            }).pipe(
              asMemberOf(ORG_ID, "owner"),
              asSignedIn(),
              Effect.provide(env)
            );

            const clickDnsStarted = yield* Deferred.make<undefined>();
            const clickAllowDns = yield* Deferred.make<undefined>();

            const clickEnv = Layer.mergeAll(
              repos,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.succeed(Queue, { enqueue: () => Effect.void }),
              Layer.succeed(Scheduler, {
                schedule: () =>
                  Effect.sync(() => {
                    scheduledJobs += 1;
                  }),
              }),
              makePausedDns(
                "s1._domainkey.ready.example",
                clickDnsStarted,
                clickAllowDns,
                queriedHosts
              )
            );

            yield* Effect.gen(function* runClickTrackingScheduleRace() {
              const organizations = yield* Organizations;

              const draft = yield* createCampaign(
                baseDraft("news@ready.example", { trackClicks: false })
              );

              const scheduleFiber = yield* scheduleCampaign(draft.id, {
                localDateTime: "2099-12-01T09:00",
                timeZone: "UTC",
              }).pipe(Effect.flip, Effect.forkChild);

              yield* Deferred.await(clickDnsStarted);
              yield* organizations.updateTrackingDomain("track.ready.example");
              yield* organizations.saveTrackingDomainCheck(
                "track.ready.example",
                {
                  checkedAt: yield* DateTime.now,
                  cnameTarget: "pages.mailquilt.test",
                  dnsHost: "unknown",
                  dnsZoneApex: null,
                  foundTargets: ["pages.mailquilt.test"],
                  problem: null,
                  status: "verified",
                }
              );
              yield* updateCampaign(
                draft.id,
                baseDraft("news@ready.example", { trackClicks: true })
              );
              yield* organizations.updateTrackingDomain(null);
              yield* Deferred.succeed(clickAllowDns, undefined);

              const failure = yield* Fiber.join(scheduleFiber);
              const campaigns = yield* Campaigns;
              const after = yield* campaigns.get(draft.id);

              assert.strictEqual(failure._tag, "TrackingDomainRequired");
              assert.strictEqual(after.status, "draft");
              assert.isNull(after.schedule);
              assert.strictEqual(scheduledJobs, 0);
            }).pipe(
              asMemberOf(ORG_ID, "owner"),
              asSignedIn(),
              Effect.provide(clickEnv)
            );
          });

          yield* Effect.gen(function* sendSwapToOtherReadyDomain() {
            const dnsStarted = yield* Deferred.make<undefined>();
            const allowDns = yield* Deferred.make<undefined>();
            const queriedHosts: string[] = [];
            let enqueued = 0;

            const env = Layer.mergeAll(
              repos,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.succeed(Queue, {
                enqueue: (messages) =>
                  Effect.sync(() => {
                    enqueued += messages.length;
                  }),
              }),
              Layer.succeed(Scheduler, { schedule: () => Effect.void }),
              makePausedDns(
                "s1._domainkey.ready.example",
                dnsStarted,
                allowDns,
                queriedHosts
              )
            );

            yield* Effect.gen(function* runOtherReadyRace() {
              const draft = yield* createCampaign(
                baseDraft("news@ready.example")
              );

              const sendFiber = yield* sendCampaign(draft.id).pipe(
                Effect.forkChild
              );

              yield* Deferred.await(dnsStarted);
              yield* updateCampaign(
                draft.id,
                baseDraft("news@other-ready.example")
              );
              yield* Deferred.succeed(allowDns, undefined);

              const sent = yield* Fiber.join(sendFiber);

              assert.strictEqual(sent.status, "sending");
              assert.strictEqual(sent.from?.email, "news@other-ready.example");
              assert.strictEqual(enqueued, 1);
              assert.include(queriedHosts, "s1._domainkey.other-ready.example");
            }).pipe(
              asMemberOf(ORG_ID, "owner"),
              asSignedIn(),
              Effect.provide(env)
            );
          });
        })
    );

    test.effect(
      "rejects privileged repository mutations with InsufficientRole or OrganizationNotFound when the actor is demoted or removed after asMemberOf",
      () =>
        Effect.gen(function* rejectsDemotedOrRemovedActor() {
          const { repos } = yield* setupDatabase;
          const secondOwnerId = UserIdSchema.make("usr_lock_owner_2");

          yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const invitations = yield* Invitations;
            const apiKeys = yield* ApiKeys;
            const connections = yield* ProviderConnections;
            const setupSessions = yield* ProviderSetupSessions;
            const organizations = yield* Organizations;
            const sendingDomains = yield* SendingDomains;

            yield* sql`
              insert into users (id, name, email, instance_admin)
              values (${secondOwnerId}, 'Second Owner', 'owner2@example.com', false)
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_01h455vb4pex5vsknk084sn09a', ${ORG_ID}, ${secondOwnerId}, 'owner')
            `;

            const expiresAt = DateTime.add(
              yield* TestClock.withLive(DateTime.now),
              { days: 7 }
            );

            const seededInvite = yield* invitations.create({
              email: "pending@example.com",
              expiresAt,
              invitedBy: OWNER_ID,
              role: "member",
            });

            const seededApiKey = yield* apiKeys.create({
              createdByUserId: OWNER_ID,
              name: "Seeded key",
              prefix: "mq_seeded12",
              scopes: ["contacts:read"],
              tokenHash: "a".repeat(64),
            });

            const smtpA = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: "a@example.com", name: "Acme" },
              name: "SMTP A",
              provider: "smtp",
              smtp: { host: "smtp.a.example", port: 587, security: "starttls" },
            });

            const smtpB = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: "b@example.com", name: "Acme" },
              name: "SMTP B",
              provider: "smtp",
              smtp: { host: "smtp.b.example", port: 587, security: "starttls" },
            });

            const seededDomain = yield* sendingDomains.create({
              dkimSelectors: ["s1"],
              domain: "seeded.example",
            });

            yield* sql`
              update members
              set role = 'admin'
              where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
            `;

            yield* assertFailureTag(
              invitations.create({
                email: "backdoor-owner@example.com",
                expiresAt,
                invitedBy: OWNER_ID,
                role: "owner",
              }),
              "InsufficientRole",
              "owner"
            );
            yield* assertFailureTag(
              invitations.resend({
                expiresAt,
                invitationId: seededInvite.invitation.id,
                invitedBy: OWNER_ID,
              }),
              "InsufficientRole",
              "owner"
            );
            yield* assertFailureTag(
              invitations.revoke(seededInvite.invitation.id),
              "InsufficientRole",
              "owner"
            );

            yield* sql`
              update members
              set role = 'member'
              where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
            `;

            yield* assertFailureTag(
              apiKeys.create({
                createdByUserId: OWNER_ID,
                name: "Backdoor key",
                prefix: "mq_backdoor",
                scopes: ["contacts:write"],
                tokenHash: "b".repeat(64),
              }),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              apiKeys.revoke(seededApiKey.id),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              connections.create({
                credentials: Option.none(),
                emailsPerMinute: Option.none(),
                from: { email: "evil@example.com", name: "Evil" },
                name: "Backdoor SMTP",
                provider: "smtp",
                smtp: {
                  host: "smtp.evil.example",
                  port: 587,
                  security: "starttls",
                },
              }),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              connections.update(smtpA.id, {
                credentials: "keep",
                emailsPerMinute: "keep",
                from: { email: "hijack@example.com", name: "Hijack" },
                name: "Hijacked SMTP",
                provider: "smtp",
                smtp: {
                  host: "smtp.a.example",
                  port: 587,
                  security: "starttls",
                },
              }),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              connections.makeCampaignDefault(smtpB.id),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              connections.remove(smtpB.id),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              setupSessions.create({
                authMode: "access-key",
                configurationSetName: "mailquilt-default",
                expiresAt,
                region: "us-east-1",
              }),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              organizations.updatePostalAddress("1 Hijack Street"),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              organizations.updateTrackingDomain("hijack.example"),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              sendingDomains.create({
                dkimSelectors: ["s1"],
                domain: "evil.example",
              }),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              sendingDomains.update(seededDomain.id, {
                dkimSelectors: ["s2"],
                returnPath: null,
              }),
              "InsufficientRole",
              "admin"
            );
            yield* assertFailureTag(
              sendingDomains.remove(seededDomain.id),
              "InsufficientRole",
              "admin"
            );

            yield* sql`
              delete from members
              where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
            `;

            yield* assertFailureTag(
              invitations.create({
                email: "owner@example.com",
                expiresAt,
                invitedBy: OWNER_ID,
                role: "owner",
              }),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              invitations.revoke(seededInvite.invitation.id),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              apiKeys.create({
                createdByUserId: OWNER_ID,
                name: "Removed actor key",
                prefix: "mq_removed1",
                scopes: ["contacts:read"],
                tokenHash: "c".repeat(64),
              }),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              apiKeys.revoke(seededApiKey.id),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              connections.create({
                credentials: Option.none(),
                emailsPerMinute: Option.none(),
                from: { email: "removed@example.com", name: "Removed" },
                name: "Removed SMTP",
                provider: "smtp",
                smtp: {
                  host: "smtp.removed.example",
                  port: 587,
                  security: "starttls",
                },
              }),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              connections.update(smtpA.id, {
                credentials: "keep",
                emailsPerMinute: "keep",
                from: { email: "removed@example.com", name: "Removed" },
                name: "Removed SMTP",
                provider: "smtp",
                smtp: {
                  host: "smtp.a.example",
                  port: 587,
                  security: "starttls",
                },
              }),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              setupSessions.create({
                authMode: "access-key",
                configurationSetName: "mailquilt-default",
                expiresAt,
                region: "us-east-1",
              }),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              organizations.updatePostalAddress("1 Removed Street"),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              organizations.updateTrackingDomain("removed.example"),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              sendingDomains.create({
                dkimSelectors: ["s1"],
                domain: "removed.example",
              }),
              "OrganizationNotFound"
            );
            yield* assertFailureTag(
              sendingDomains.remove(seededDomain.id),
              "OrganizationNotFound"
            );

            const [inviteCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from invitations
              where organization_id = ${ORG_ID} and revoked_at is null
            `;

            const [keyCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from api_keys
              where organization_id = ${ORG_ID} and revoked_at is null
            `;

            const [connCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from provider_connections
              where organization_id = ${ORG_ID}
            `;

            const [setupSessionCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from provider_setup_sessions
              where organization_id = ${ORG_ID}
            `;

            const [domainCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from sending_domains
              where organization_id = ${ORG_ID}
            `;

            const [orgRow] = yield* sql<{
              readonly tracking_domain: string | null;
            }>`
              select tracking_domain from organizations where id = ${ORG_ID}
            `;

            assert.strictEqual(inviteCount?.count, 1);
            assert.strictEqual(keyCount?.count, 1);
            assert.strictEqual(connCount?.count, 2);
            assert.strictEqual(setupSessionCount?.count, 0);
            assert.strictEqual(domainCount?.count, 1);
            assert.isNull(orgRow?.tracking_domain);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "serializes concurrent role demotion/removal against in-flight privileged mutations without deadlock",
      () =>
        Effect.gen(function* serializesRoleRevocationAndPrivilegedMutations() {
          const { cipher, url } = yield* setupDatabase;
          const secondOwnerId = UserIdSchema.make("usr_lock_owner_2");
          const connA = PgClient.layer({ url: Redacted.make(url) });
          const connB = PgClient.layer({ url: Redacted.make(url) });
          const observerConn = PgClient.layer({ url: Redacted.make(url) });

          const makeDbLayer = (pg: typeof connB) => {
            const database = DatabaseLive.pipe(Layer.provideMerge(pg));

            const sessions = Layer.succeed(Sessions, {
              currentUser: Effect.succeed(
                Option.some({
                  email: "owner@example.com",
                  id: OWNER_ID,
                  ipAddress: Option.none(),
                  signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
                })
              ),
            });

            return Layer.mergeAll(
              pg,
              sessions,
              OrganizationsLive.pipe(
                Layer.provide(Layer.mergeAll(database, cipher)),
                Layer.provide(SecureRandom.layerWebCrypto)
              ),
              InvitationsLive.pipe(
                Layer.provide(database),
                Layer.provide(SecureRandom.layerWebCrypto)
              ),
              ApiKeysLive.pipe(
                Layer.provide(database),
                Layer.provide(SecureRandom.layerWebCrypto)
              ),
              RateLimiterLive.pipe(Layer.provide(database))
            );
          };

          const reposB = makeDbLayer(connB);

          yield* Effect.gen(function* seedSecondOwner() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email, instance_admin)
              values (${secondOwnerId}, 'Second Owner', 'owner2@example.com', false)
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_01h455vb4pex5vsknk084sn09b', ${ORG_ID}, ${secondOwnerId}, 'owner')
            `;
          }).pipe(Effect.provide(connA));

          const waitForBlockedLock = Effect.gen(function* pollBlockedLock() {
            const sql = yield* SqlClient.SqlClient;

            for (let attempt = 0; attempt < 50; attempt += 1) {
              const [row] = yield* sql<{ readonly waiting: number }>`
                select count(*)::int as waiting
                from pg_stat_activity
                where datname = current_database()
                  and wait_event_type = 'Lock'
                  and state = 'active'
              `;

              if ((row?.waiting ?? 0) > 0) {
                return true;
              }

              yield* TestClock.withLive(Effect.sleep("10 millis"));
            }

            return false;
          }).pipe(Effect.provide(observerConn));

          const demotionLocked = yield* Deferred.make<undefined>();
          const releaseDemotion = yield* Deferred.make<undefined>();

          const demoteFiber = yield* Effect.gen(function* holdDemotionLock() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* tx() {
                yield* sql`
                  select id from organizations where id = ${ORG_ID} for no key update
                `;
                yield* sql`
                  update members
                  set role = 'member'
                  where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
                `;
                yield* Deferred.succeed(demotionLocked, undefined);
                yield* Deferred.await(releaseDemotion);
              })
            );
          }).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(demotionLocked);

          const expiresAt = DateTime.add(
            yield* TestClock.withLive(DateTime.now),
            { days: 7 }
          );

          const inviteFiber = yield* Effect.gen(
            function* inFlightPrivilegedInvite() {
              const invitations = yield* Invitations;

              return yield* invitations
                .create({
                  email: "backdoor@example.com",
                  expiresAt,
                  invitedBy: OWNER_ID,
                  role: "owner",
                })
                .pipe(Effect.result);
            }
          ).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(reposB),
            Effect.forkChild
          );

          const inviteBlocked = yield* waitForBlockedLock.pipe(
            Effect.ensuring(
              Deferred.succeed(releaseDemotion, undefined).pipe(
                Effect.andThen(Fiber.join(demoteFiber))
              )
            )
          );

          const inviteOutcome = yield* Fiber.join(inviteFiber);

          assert.isTrue(inviteBlocked);
          assert.strictEqual(inviteOutcome._tag, "Failure");

          if (inviteOutcome._tag === "Failure") {
            assert.strictEqual(inviteOutcome.failure._tag, "InsufficientRole");
          }

          yield* Effect.gen(function* restoreOwnerForRemovalRace() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update members
              set role = 'owner'
              where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
            `;
          }).pipe(Effect.provide(connA));

          const removalLocked = yield* Deferred.make<undefined>();
          const releaseRemoval = yield* Deferred.make<undefined>();

          const removeFiber = yield* Effect.gen(function* holdRemovalLock() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* tx() {
                yield* sql`
                  select id from organizations where id = ${ORG_ID} for no key update
                `;
                yield* sql`
                  delete from members
                  where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
                `;
                yield* Deferred.succeed(removalLocked, undefined);
                yield* Deferred.await(releaseRemoval);
              })
            );
          }).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(removalLocked);

          const apiKeyFiber = yield* Effect.gen(
            function* inFlightPrivilegedApiKey() {
              const apiKeys = yield* ApiKeys;

              return yield* apiKeys
                .create({
                  createdByUserId: OWNER_ID,
                  name: "Race key",
                  prefix: "mq_racekey1",
                  scopes: ["contacts:write"],
                  tokenHash: "d".repeat(64),
                })
                .pipe(Effect.result);
            }
          ).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(reposB),
            Effect.forkChild
          );

          const apiKeyBlocked = yield* waitForBlockedLock.pipe(
            Effect.ensuring(
              Deferred.succeed(releaseRemoval, undefined).pipe(
                Effect.andThen(Fiber.join(removeFiber))
              )
            )
          );

          const apiKeyOutcome = yield* Fiber.join(apiKeyFiber);

          assert.isTrue(apiKeyBlocked);
          assert.strictEqual(apiKeyOutcome._tag, "Failure");

          if (apiKeyOutcome._tag === "Failure") {
            assert.strictEqual(
              apiKeyOutcome.failure._tag,
              "OrganizationNotFound"
            );
          }

          const counts = yield* Effect.gen(function* checkNoWritesCommitted() {
            const sql = yield* SqlClient.SqlClient;

            const [inviteCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from invitations
              where organization_id = ${ORG_ID}
            `;

            const [keyCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from api_keys
              where organization_id = ${ORG_ID}
            `;

            return {
              invitations: inviteCount?.count ?? -1,
              keys: keyCount?.count ?? -1,
            };
          }).pipe(Effect.provide(observerConn));

          assert.strictEqual(counts.invitations, 0);
          assert.strictEqual(counts.keys, 0);
        })
    );

    test.effect(
      "batches send_slots leases, micro-batch campaign claims/outcomes, billing increments, and single-CTE transactional claims cleanly in Postgres",
      () =>
        Effect.gen(function* verifyBatchPrimitives() {
          const { repos } = yield* setupDatabase;
          const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn09a");

          const contactSent = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn091"
          );

          const contactBounce = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn092"
          );

          const contactLeft = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn093"
          );

          yield* Effect.gen(function* runBatchChecks() {
            const sql = yield* SqlClient.SqlClient;
            const organizations = yield* Organizations;
            const connections = yield* ProviderConnections;
            const campaigns = yield* Campaigns;
            const billing = yield* BillingAccounts;
            const transactional = yield* TransactionalMessages;

            yield* organizations.updatePostalAddress("1 High Street");

            const connection = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.some(600),
              from: { email: "news@batch.example", name: "Acme" },
              name: "Batch SMTP",
              provider: "smtp",
              smtp: {
                host: "smtp.batch.example",
                port: 587,
                security: "starttls",
              },
            });

            const baseTime = DateTime.makeUnsafe("2026-12-24T10:00:00.000Z");
            const step = Duration.millis(100);

            const lease1 = yield* connections.takeSendSlots(
              connection.id,
              step,
              4,
              baseTime
            );

            const lease2 = yield* connections.takeSendSlots(
              connection.id,
              step,
              3,
              baseTime
            );

            assert.isTrue(Option.isSome(lease1));
            assert.isTrue(Option.isSome(lease2));

            if (Option.isSome(lease1) && Option.isSome(lease2)) {
              assert.strictEqual(lease1.value.count, 4);
              assert.strictEqual(
                DateTime.toEpochMillis(lease1.value.firstSlot),
                DateTime.toEpochMillis(baseTime)
              );
              assert.strictEqual(lease2.value.count, 3);
              assert.strictEqual(
                DateTime.toEpochMillis(lease2.value.firstSlot),
                DateTime.toEpochMillis(baseTime) + 400
              );
            }

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${listId}, ${ORG_ID}, 'Batch List')
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values
                (${contactSent}, ${ORG_ID}, 'sent@batch.example'),
                (${contactBounce}, ${ORG_ID}, 'bounce@batch.example'),
                (${contactLeft}, ${ORG_ID}, 'left@batch.example')
            `;
            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status)
              values
                ('sub_01h455vb4pex5vsknk084sn091', ${ORG_ID}, ${listId}, ${contactSent}, 'subscribed'),
                ('sub_01h455vb4pex5vsknk084sn092', ${ORG_ID}, ${listId}, ${contactBounce}, 'subscribed'),
                ('sub_01h455vb4pex5vsknk084sn093', ${ORG_ID}, ${listId}, ${contactLeft}, 'subscribed')
            `;

            const draft = yield* campaigns.create({
              excludedListIds: [],
              excludedSegmentIds: [],
              from: { email: "news@batch.example", name: "Acme" },
              html: "<p>Static body</p>",
              listIds: [listId],
              providerConnectionId: connection.id,
              segmentIds: [],
              subject: "Static subject",
              trackClicks: false,
              trackOpens: false,
            });

            yield* campaigns.startSending(
              draft.id,
              100,
              {
                fromEmail: "news@batch.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void
            );

            yield* sql`
              update subscriptions
              set status = 'unsubscribed'
              where organization_id = ${ORG_ID}
                and contact_id = ${contactLeft}
            `;

            const batch = yield* campaigns.queuedBatch(draft.id, 0);
            assert.isTrue(Option.isSome(batch));

            if (Option.isSome(batch)) {
              assert.strictEqual(batch.value.status, "sending");
              assert.lengthOf(batch.value.recipients, 3);
            }

            const firstClaims = yield* campaigns.claimBatch(
              draft.id,
              [contactSent, contactBounce, contactLeft],
              baseTime
            );

            assert.strictEqual(firstClaims.get(contactSent), "consents");
            assert.strictEqual(firstClaims.get(contactBounce), "consents");
            assert.strictEqual(firstClaims.get(contactLeft), "left");

            const secondClaims = yield* campaigns.claimBatch(
              draft.id,
              [contactSent],
              baseTime
            );

            assert.strictEqual(secondClaims.get(contactSent), "taken");

            yield* campaigns.recordOutcomesBatch(draft.id, [
              { contactId: contactSent, sent: { messageId: "msg-sent-1" } },
              {
                contactId: contactBounce,
                failed: new SendFailed({
                  detail: "550 User unknown",
                  reason: "rejected",
                }),
                syncBounce: "hard-bounce",
              },
              {
                contactId: contactLeft,
                failed: new SendFailed({
                  detail: "Left before send",
                  reason: "failed",
                }),
              },
            ]);

            const report = yield* campaigns.report(draft.id);
            assert.strictEqual(report.sent, 1);
            assert.strictEqual(report.failed, 2);
            assert.strictEqual(report.bounced, 1);
            assert.strictEqual(report.hardBounced, 1);

            const [suppressedBounce] = yield* sql<{
              readonly reason: string;
            }>`
              select reason
              from suppressions
              where organization_id = ${ORG_ID}
                and lower(email) = 'bounce@batch.example'
            `;

            assert.strictEqual(suppressedBounce?.reason, "hard-bounce");

            const created = yield* transactional.createAndEnqueue(
              {
                fromEmail: "news@batch.example",
                fromName: "Acme",
                html: "<p>Hi</p>",
                idempotencyExpiresAt: null,
                idempotencyKey: null,
                now: baseTime,
                providerConnectionId: connection.id,
                replyTo: null,
                subject: "Transactional",
                templateId: null,
                text: "Hi",
                toEmail: "ok@batch.example",
              },
              () => Effect.void
            );

            const staleCutoff = DateTime.subtract(baseTime, { minutes: 2 });

            assert.strictEqual(
              yield* transactional.claim(created.id, baseTime, staleCutoff),
              "claimed"
            );
            assert.strictEqual(
              yield* transactional.claim(created.id, baseTime, staleCutoff),
              "still_sending"
            );
            assert.strictEqual(
              yield* transactional.claim(
                created.id,
                DateTime.add(baseTime, { minutes: 3 }),
                DateTime.add(baseTime, { minutes: 1 })
              ),
              "stale_failed"
            );
            assert.strictEqual(
              yield* transactional.claim(created.id, baseTime, staleCutoff),
              "settled"
            );

            const hostedOrg = yield* billing.createHostedOrganization(
              OWNER_ID,
              "Metered Co",
              baseTime
            );

            const alertAt80 = yield* billing
              .recordAcceptedSends(8000, baseTime)
              .pipe(asMemberOf(hostedOrg.id, "owner"));

            assert.isTrue(Option.isSome(alertAt80));

            if (Option.isSome(alertAt80)) {
              assert.strictEqual(alertAt80.value.threshold, 80);
              assert.strictEqual(alertAt80.value.sentCount, 8000);
            }
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "AutomationsLive.enrollMatching takes zero locks on organizations when an Organization has no matching active Automations and avoids FOR SHARE on organizations when enrolling",
      () =>
        Effect.gen(function* enrollMatchingAvoidsOrgShareLocks() {
          const { cipher, url } = yield* setupDatabase;

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn09z"
          );

          const connA = PgClient.layer({ url: Redacted.make(url) });
          const connB = PgClient.layer({ url: Redacted.make(url) });
          const databaseB = DatabaseLive.pipe(Layer.provideMerge(connB));

          const sessions = Layer.succeed(Sessions, {
            currentUser: Effect.succeed(
              Option.some({
                email: "owner@example.com",
                id: OWNER_ID,
                ipAddress: Option.none(),
                signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              })
            ),
          });

          const reposB = Layer.mergeAll(
            connB,
            sessions,
            OrganizationsLive.pipe(
              Layer.provide(Layer.mergeAll(databaseB, cipher)),
              Layer.provide(SecureRandom.layerWebCrypto)
            ),
            RateLimiterLive.pipe(Layer.provide(databaseB)),
            AutomationsLive.pipe(
              Layer.provide(Layer.mergeAll(databaseB, cipher)),
              Layer.provide(SecureRandom.layerWebCrypto)
            )
          );

          yield* Effect.gen(function* seedContact() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${contactId}, ${ORG_ID}, 'lockcheck@example.com')
            `;
          }).pipe(Effect.provide(connA));

          const orgLocked = yield* Deferred.make<undefined>();
          const releaseOrgLock = yield* Deferred.make<undefined>();

          const lockFiber = yield* Effect.gen(function* holdOrgExclusiveLock() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* tx() {
                yield* sql`
                  select id from organizations where id = ${ORG_ID} for update
                `;
                yield* Deferred.succeed(orgLocked, undefined);
                yield* Deferred.await(releaseOrgLock);
              })
            );
          }).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(orgLocked);

          let enrolledCount = 0;

          yield* Effect.gen(function* runZeroLockEnroll() {
            const sql = yield* SqlClient.SqlClient;
            const automations = yield* Automations;

            yield* sql`select set_config('lock_timeout', '200ms', false)`;

            yield* automations.enrollMatching(
              {
                contactId,
                kind: "email_opened",
                likelyMachineOpen: false,
              },
              {},
              (runs) =>
                Effect.sync(() => {
                  enrolledCount += runs.length;
                })
            );

            yield* automations.enrollMatching(
              {
                contactId,
                kind: "link_clicked",
                url: "https://example.com/offer",
              },
              {},
              (runs) =>
                Effect.sync(() => {
                  enrolledCount += runs.length;
                })
            );
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(reposB),
            Effect.ensuring(
              Deferred.succeed(releaseOrgLock, undefined).pipe(
                Effect.andThen(Fiber.join(lockFiber))
              )
            )
          );

          assert.strictEqual(enrolledCount, 0);

          yield* Effect.gen(function* seedActiveOpenAutomation() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into automations (id, organization_id, name, status, draft_definition)
              values (
                'aut_01h455vb4pex5vsknk084sn09z',
                ${ORG_ID},
                'Open watcher',
                'draft',
                ${JSON.stringify({
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    excludeMachineOpens: false,
                    kind: "email_opened",
                    reEntry: "once",
                  },
                })}::jsonb
              )
            `;
            yield* sql`
              insert into automation_versions (id, organization_id, automation_id, version_number, trigger, entry_step_id, steps)
              values (
                'auv_01h455vb4pex5vsknk084sn09z',
                ${ORG_ID},
                'aut_01h455vb4pex5vsknk084sn09z',
                1,
                ${JSON.stringify({
                  excludeMachineOpens: false,
                  kind: "email_opened",
                  reEntry: "once",
                })}::jsonb,
                'step_exit',
                ${JSON.stringify([{ id: "step_exit", kind: "exit" }])}::jsonb
              )
            `;
            yield* sql`
              update automations
              set status = 'active', published_version_id = 'auv_01h455vb4pex5vsknk084sn09z'
              where id = 'aut_01h455vb4pex5vsknk084sn09z'
            `;
          }).pipe(Effect.provide(connA));

          const orgUpdateLocked = yield* Deferred.make<undefined>();
          const releaseOrgUpdateLock = yield* Deferred.make<undefined>();

          const orgUpdateFiber = yield* Effect.gen(
            function* holdOrgNoKeyUpdateLock() {
              const sql = yield* SqlClient.SqlClient;

              yield* sql.withTransaction(
                Effect.gen(function* tx() {
                  yield* sql`
                    select id from organizations where id = ${ORG_ID} for no key update
                  `;
                  yield* Deferred.succeed(orgUpdateLocked, undefined);
                  yield* Deferred.await(releaseOrgUpdateLock);
                })
              );
            }
          ).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(orgUpdateLocked);

          yield* Effect.gen(function* runEnrollWithoutOrgShareLock() {
            const automations = yield* Automations;

            yield* automations.enrollMatching(
              {
                contactId,
                kind: "email_opened",
                likelyMachineOpen: false,
              },
              {},
              (runs) =>
                Effect.sync(() => {
                  enrolledCount += runs.length;
                })
            );
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(reposB),
            Effect.ensuring(
              Deferred.succeed(releaseOrgUpdateLock, undefined).pipe(
                Effect.andThen(Fiber.join(orgUpdateFiber))
              )
            )
          );

          assert.strictEqual(enrolledCount, 1);
        })
    );

    test.effect(
      "recordSendStepFailed persists in-flight synchronous bounce Suppressions and transitions paused runs to failed without double-counting exited archived runs",
      () =>
        Effect.gen(function* recordSendStepFailedAcrossPauseAndArchive() {
          const { cipher, url } = yield* setupDatabase;
          const pg = PgClient.layer({ url: Redacted.make(url) });
          const database = DatabaseLive.pipe(Layer.provideMerge(pg));

          const sessions = Layer.succeed(Sessions, {
            currentUser: Effect.succeed(
              Option.some({
                email: "owner@example.com",
                id: OWNER_ID,
                ipAddress: Option.none(),
                signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              })
            ),
          });

          const autoRepos = Layer.mergeAll(
            pg,
            sessions,
            OrganizationsLive.pipe(
              Layer.provide(Layer.mergeAll(database, cipher)),
              Layer.provide(SecureRandom.layerWebCrypto)
            ),
            RateLimiterLive.pipe(Layer.provide(database)),
            AutomationsLive.pipe(
              Layer.provide(Layer.mergeAll(database, cipher)),
              Layer.provide(SecureRandom.layerWebCrypto)
            )
          );

          const automationId = AutomationIdSchema.make(
            "aut_01h455vb4pex5vsknk084sn0a1"
          );

          const versionId = AutomationVersionIdSchema.make(
            "auv_01h455vb4pex5vsknk084sn0a1"
          );

          const stepId = StepIdSchema.make("send_step_1");

          const pausedRunId = AutomationRunIdSchema.make(
            "aur_01h455vb4pex5vsknk084sn0a1"
          );

          const archivedRunId = AutomationRunIdSchema.make(
            "aur_01h455vb4pex5vsknk084sn0a2"
          );

          const pausedContactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn0a1"
          );

          const archivedContactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn0a2"
          );

          const pausedEmail = "paused-bounce@auto.example";
          const archivedEmail = "archived-bounce@auto.example";

          yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const automations = yield* Automations;

            const triggerJson = JSON.stringify({
              excludeMachineOpens: false,
              kind: "email_opened",
              reEntry: "once",
            });

            const stepsJson = JSON.stringify([
              {
                fromEmail: "news@auto.example",
                fromName: "Acme",
                html: "<p>Hello</p>",
                id: stepId,
                kind: "send",
                nextStepId: null,
                providerConnectionId: null,
                replyTo: null,
                subject: "Auto bounce",
                text: null,
                trackClicks: false,
                trackOpens: false,
              },
            ]);

            yield* sql`
              insert into contacts (id, organization_id, email)
              values
                (${pausedContactId}, ${ORG_ID}, ${pausedEmail}),
                (${archivedContactId}, ${ORG_ID}, ${archivedEmail})
            `;

            yield* sql`
              insert into automations (id, organization_id, name, status, draft_definition)
              values (
                ${automationId},
                ${ORG_ID},
                'In-flight bounce automation',
                'draft',
                ${JSON.stringify({
                  entryStepId: stepId,
                  steps: JSON.parse(stepsJson),
                  trigger: JSON.parse(triggerJson),
                })}::jsonb
              )
            `;

            yield* sql`
              insert into automation_versions (id, organization_id, automation_id, version_number, trigger, entry_step_id, steps)
              values (
                ${versionId},
                ${ORG_ID},
                ${automationId},
                1,
                ${triggerJson}::jsonb,
                ${stepId},
                ${stepsJson}::jsonb
              )
            `;

            yield* sql`
              update automations
              set status = 'active', published_version_id = ${versionId}
              where id = ${automationId}
            `;

            yield* sql`
              insert into automation_runs (id, organization_id, automation_id, version_id, contact_id, status, current_step_id)
              values
                (${pausedRunId}, ${ORG_ID}, ${automationId}, ${versionId}, ${pausedContactId}, 'running', ${stepId}),
                (${archivedRunId}, ${ORG_ID}, ${automationId}, ${versionId}, ${archivedContactId}, 'running', ${stepId})
            `;

            yield* sql`
              insert into automation_run_steps (organization_id, run_id, step_id, status)
              values
                (${ORG_ID}, ${pausedRunId}, ${stepId}, 'waiting'),
                (${ORG_ID}, ${archivedRunId}, ${stepId}, 'waiting')
            `;

            yield* automations.pause(automationId);
            yield* automations.recordSendStepFailed({
              automationId,
              claimedByCaller: false,
              detail: "Pre-claim check failed on another worker",
              runId: pausedRunId,
              stepId,
              versionId,
            });
            yield* automations.recordSendStepFailed({
              automationId,
              claimedByCaller: true,
              detail: "550 5.1.1 User unknown",
              runId: pausedRunId,
              stepId,
              syncBounce: {
                contactEmail: pausedEmail,
                contactId: pausedContactId,
                kind: "hard-bounce",
              },
              versionId,
            });

            yield* automations.archive(automationId);
            yield* automations.recordSendStepFailed({
              automationId,
              claimedByCaller: true,
              detail: "550 5.1.1 User unknown",
              runId: archivedRunId,
              stepId,
              syncBounce: {
                contactEmail: archivedEmail,
                contactId: archivedContactId,
                kind: "hard-bounce",
              },
              versionId,
            });

            const runRows = yield* sql<{
              readonly id: string;
              readonly status: string;
            }>`
              select id, status
              from automation_runs
              where organization_id = ${ORG_ID}
                and id in (${pausedRunId}, ${archivedRunId})
              order by id asc
            `;

            assert.deepStrictEqual(runRows, [
              { id: pausedRunId, status: "failed" },
              { id: archivedRunId, status: "exited" },
            ]);

            const stepRows = yield* sql<{
              readonly run_id: string;
              readonly status: string;
            }>`
              select run_id, status
              from automation_run_steps
              where organization_id = ${ORG_ID}
                and run_id in (${pausedRunId}, ${archivedRunId})
              order by run_id asc
            `;

            assert.deepStrictEqual(stepRows, [
              { run_id: pausedRunId, status: "failed" },
              { run_id: archivedRunId, status: "failed" },
            ]);

            const deliveryRows = yield* sql<{
              readonly hard_bounced_at: Date | null;
              readonly run_id: string;
            }>`
              select run_id, hard_bounced_at
              from automation_deliveries
              where organization_id = ${ORG_ID}
                and run_id in (${pausedRunId}, ${archivedRunId})
              order by run_id asc
            `;

            assert.lengthOf(deliveryRows, 2);
            assert.isNotNull(deliveryRows[0]?.hard_bounced_at);
            assert.isNotNull(deliveryRows[1]?.hard_bounced_at);

            const suppressionRows = yield* sql<{
              readonly email: string;
              readonly reason: string;
            }>`
              select email, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and lower(email) in (${pausedEmail}, ${archivedEmail})
              order by lower(email) asc
            `;

            assert.deepStrictEqual(suppressionRows, [
              { email: archivedEmail, reason: "hard-bounce" },
              { email: pausedEmail, reason: "hard-bounce" },
            ]);

            const [stepCounts] = yield* sql<{
              readonly entered: number;
              readonly exited: number;
              readonly failed: number;
            }>`
              select entered::int as entered, exited::int as exited, failed::int as failed
              from automation_step_counts
              where organization_id = ${ORG_ID}
                and version_id = ${versionId}
                and step_id = ${stepId}
            `;

            assert.deepStrictEqual(stepCounts, {
              entered: 2,
              exited: 2,
              failed: 2,
            });
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(autoRepos)
          );
        })
    );

    test.effect(
      "recordOutcomesBatch suppresses mixed synchronous hard and soft bounces in one set-based batch",
      () =>
        Effect.gen(function* verifyBatchedSyncBounceSuppressions() {
          const { repos } = yield* setupDatabase;
          const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn0b1");

          const hardA = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn0b1");
          const hardB = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn0b2");
          const softC = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn0b3");

          yield* Effect.gen(function* runBatchSyncBounces() {
            const sql = yield* SqlClient.SqlClient;
            const organizations = yield* Organizations;
            const connections = yield* ProviderConnections;
            const campaigns = yield* Campaigns;

            yield* organizations.updatePostalAddress("1 High Street");

            const connection = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: "news@syncbatch.example", name: "Acme" },
              name: "Sync Batch SMTP",
              provider: "smtp",
              smtp: {
                host: "smtp.syncbatch.example",
                port: 587,
                security: "starttls",
              },
            });

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${listId}, ${ORG_ID}, 'Sync Batch List')
            `;

            yield* sql`
              insert into contacts (id, organization_id, email)
              values
                (${hardA}, ${ORG_ID}, 'hard-a@syncbatch.example'),
                (${hardB}, ${ORG_ID}, 'hard-b@syncbatch.example'),
                (${softC}, ${ORG_ID}, 'soft-c@syncbatch.example')
            `;

            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status)
              values
                ('sub_01h455vb4pex5vsknk084sn0b1', ${ORG_ID}, ${listId}, ${hardA}, 'subscribed'),
                ('sub_01h455vb4pex5vsknk084sn0b2', ${ORG_ID}, ${listId}, ${hardB}, 'subscribed'),
                ('sub_01h455vb4pex5vsknk084sn0b3', ${ORG_ID}, ${listId}, ${softC}, 'subscribed')
            `;

            const draft = yield* campaigns.create({
              excludedListIds: [],
              excludedSegmentIds: [],
              from: { email: "news@syncbatch.example", name: "Acme" },
              html: "<p>Sync batch</p>",
              listIds: [listId],
              providerConnectionId: connection.id,
              segmentIds: [],
              subject: "Sync batch subject",
              trackClicks: false,
              trackOpens: false,
            });

            yield* campaigns.startSending(
              draft.id,
              100,
              {
                fromEmail: "news@syncbatch.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void
            );

            const baseTime = DateTime.makeUnsafe("2026-12-24T10:00:00.000Z");

            yield* campaigns.claimBatch(
              draft.id,
              [hardA, hardB, softC],
              baseTime
            );

            yield* campaigns.recordOutcomesBatch(draft.id, [
              {
                contactId: hardA,
                failed: new SendFailed({
                  detail: "550 5.1.1 User unknown",
                  reason: "rejected",
                }),
                syncBounce: "hard-bounce",
              },
              {
                contactId: hardB,
                failed: new SendFailed({
                  detail: "550 5.1.1 User unknown",
                  reason: "rejected",
                }),
                syncBounce: "hard-bounce",
              },
              {
                contactId: softC,
                failed: new SendFailed({
                  detail: "552 5.2.2 Mailbox full",
                  reason: "rejected",
                }),
                syncBounce: "soft-bounce",
              },
            ]);

            const suppressionRows = yield* sql<{
              readonly email: string;
              readonly reason: string;
            }>`
              select email, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and lower(email) in (
                  'hard-a@syncbatch.example',
                  'hard-b@syncbatch.example',
                  'soft-c@syncbatch.example'
                )
              order by lower(email) asc
            `;

            assert.deepStrictEqual(suppressionRows, [
              { email: "hard-a@syncbatch.example", reason: "hard-bounce" },
              { email: "hard-b@syncbatch.example", reason: "hard-bounce" },
            ]);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "pauses Sample-first evaluation with sample-failed when accepted sends equal zero despite mixed sync bounces",
      () =>
        Effect.gen(function* verifyZeroAcceptedSampleFails() {
          const { repos } = yield* setupDatabase;
          const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn0c1");

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn0c1"
          );

          yield* Effect.gen(function* seedAndEvaluateSample() {
            const sql = yield* SqlClient.SqlClient;
            const organizations = yield* Organizations;
            const connections = yield* ProviderConnections;
            const campaigns = yield* Campaigns;

            yield* organizations.updatePostalAddress("1 High Street");

            const connection = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: "news@zerosample.example", name: "Zero Sample" },
              name: "Zero Sample SMTP",
              provider: "smtp",
              smtp: {
                host: "localhost",
                port: 1025,
                security: "none",
              },
            });

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${listId}, ${ORG_ID}, 'Zero Sample List')
            `;

            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${contactId}, ${ORG_ID}, 'only@zerosample.example')
            `;

            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status)
              values ('sub_01h455vb4pex5vsknk084sn0c1', ${ORG_ID}, ${listId}, ${contactId}, 'subscribed')
            `;

            const draft = yield* campaigns.create({
              excludedListIds: [],
              excludedSegmentIds: [],
              from: { email: "news@zerosample.example", name: "Zero Sample" },
              html: "<p>Sample</p>",
              listIds: [listId],
              providerConnectionId: connection.id,
              segmentIds: [],
              subject: "Zero sample subject",
              trackClicks: false,
              trackOpens: false,
            });

            yield* campaigns.startSending(
              draft.id,
              100,
              {
                fromEmail: "news@zerosample.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void
            );

            const evaluateAt = DateTime.makeUnsafe("2026-12-25T12:30:00.000Z");

            yield* sql`
              update campaigns
              set sample_first = true,
                sample_size = 100,
                sample_evaluate_at = ${DateTime.formatIso(evaluateAt)}::timestamptz,
                sample_evaluated_at = null,
                status = 'sending'
              where organization_id = ${ORG_ID}
                and id = ${draft.id}
            `;

            yield* sql`
              insert into campaign_totals (
                organization_id,
                campaign_id,
                sent,
                bounced,
                sync_bounced,
                hard_bounced,
                soft_bounced,
                complained
              )
              values (
                ${ORG_ID},
                ${draft.id},
                0,
                22,
                22,
                1,
                21,
                0
              )
              on conflict (campaign_id) do update
                set sent = 0,
                  bounced = 22,
                  sync_bounced = 22,
                  hard_bounced = 1,
                  soft_bounced = 21,
                  complained = 0
            `;

            yield* sql`
              update campaign_recipients
              set status = 'queued', batch = 1, is_sample = false
              where organization_id = ${ORG_ID}
                and campaign_id = ${draft.id}
                and contact_id = ${contactId}
            `;

            const enqueuedBatches: number[] = [];

            const paused = yield* campaigns.evaluateSample(
              draft.id,
              evaluateAt,
              (batches) =>
                Effect.sync(() => {
                  enqueuedBatches.push(...batches);
                })
            );

            assert.strictEqual(
              Option.getOrNull(paused)?.reason,
              "sample-failed"
            );
            assert.deepStrictEqual(enqueuedBatches, []);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );
  }
);
