import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asInstanceAdmin,
  asMemberOf,
  asSignedIn,
  CredentialCipher,
  Invitations,
  Members,
  Organizations,
  Preferences,
  ProviderConnections,
  Sessions,
  SignupForms,
} from "@repo/core";
import {
  ContactIdSchema,
  InvitationIdSchema,
  ListIdSchema,
  MemberIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { DatabaseLive } from "../src/database.ts";
import { InstanceLive } from "../src/instance.ts";
import { InvitationsLive } from "../src/invitations.ts";
import { MembersLive } from "../src/members.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { OrganizationsLive } from "../src/organizations.ts";
import { PreferencesLive } from "../src/preferences.ts";
import { ProviderConnectionsLive } from "../src/provider-connections.ts";
import { RateLimiterLive } from "../src/rate-limiter.ts";
import { SignupFormsLive } from "../src/signup-forms.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_lock_owner");
const MEMBER_USER_ID = UserIdSchema.make("usr_lock_member");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const MEMBER_ID = MemberIdSchema.make("mem_01h455vb4pex5vsknk084sn02r");

const setupDatabase = Effect.gen(function* setupLockingDatabase() {
  const url = yield* emptyDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* migrateDatabase.pipe(Effect.provide(database));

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
    PreferencesLive.pipe(Layer.provide(database)),
    RateLimiterLive.pipe(Layer.provide(database)),
    SignupFormsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );

  return { repos, url };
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
  }
);
