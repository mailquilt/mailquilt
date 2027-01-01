import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  Sessions,
  Templates,
} from "@repo/core";
import { OrganizationIdSchema, PAGE_SIZE, UserIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { TemplatesLive } from "../src/repositories/templates.ts";
import { migratedPgLayer, PostgresLive, testCipherLayer } from "./postgres.ts";

const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

const FakeSessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@search.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
    })
  ),
});

const SearchTestLive = Layer.mergeAll(
  CampaignsLive,
  TemplatesLive,
  OrganizationsLive,
  RateLimiterLive,
  DatabaseLive,
  FakeSessions
).pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(testCipherLayer),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(migratedPgLayer),
  Layer.provide(PostgresLive)
);

const runInOrg = <A, E, R>(
  organizationId: typeof ORG_A,
  effect: Effect.Effect<A, E, R>
) => effect.pipe(asMemberOf(organizationId, "owner"), asSignedIn());

const seedOrganizations = Effect.gen(function* seedOrgs() {
  const sqlClient = yield* SqlClient.SqlClient;

  yield* sqlClient`truncate organizations, users cascade`;

  yield* sqlClient`
    insert into users (id, name, email, email_verified)
    values (${USER_ID}, 'Search Owner', 'owner@search.example', true)
  `;

  yield* sqlClient`
    insert into organizations (id, name)
    values (${ORG_A}, 'Alpha Org'), (${ORG_B}, 'Beta Org')
  `;

  yield* sqlClient`
    insert into members (id, organization_id, user_id, role)
    values
      ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_A}, ${USER_ID}, 'owner'),
      ('mem_01h455vb4pex5vsknk084sn02r', ${ORG_B}, ${USER_ID}, 'owner')
  `;
});

const createCampaignDraft = (organizationId: typeof ORG_A, subject: string) =>
  runInOrg(
    organizationId,
    Effect.gen(function* createDraft() {
      const repo = yield* Campaigns;

      return yield* repo.create({
        html: "<p>Hello</p>",
        providerConnectionId: null,
        subject,
      });
    })
  );

const createTemplateRow = (
  organizationId: typeof ORG_A,
  name: string,
  subject: string | null
) =>
  runInOrg(
    organizationId,
    Effect.gen(function* createTpl() {
      const repo = yield* Templates;

      return yield* repo.create({
        defaultLocale: "en",
        document: null,
        format: "html",
        html: "<p>Template</p>",
        localeVariants: [],
        markdown: null,
        mjml: null,
        name,
        requiredVariables: [],
        subject,
        text: "Template",
      });
    })
  );

layer(SearchTestLive, { timeout: "120 seconds" })(
  "campaign and template repository search",
  (it) => {
    it.effect(
      "filters campaigns case-insensitively, escapes SQL wildcards, isolates organizations, and paginates",
      () =>
        Effect.gen(function* testCampaignSearch() {
          yield* seedOrganizations;

          const spring = yield* createCampaignDraft(
            ORG_A,
            "Spring harvest dispatch"
          );

          const percent = yield* createCampaignDraft(
            ORG_A,
            "Save 50% on beans"
          );

          yield* createCampaignDraft(ORG_A, "Save 500 on beans");

          const underscore = yield* createCampaignDraft(
            ORG_A,
            "Release v1_beta notes"
          );

          yield* createCampaignDraft(ORG_A, "Release v1Xbeta notes");

          const backslash = yield* createCampaignDraft(
            ORG_A,
            String.raw`Folder a\b launch`
          );

          yield* createCampaignDraft(ORG_A, "Folder ab launch");
          yield* createCampaignDraft(ORG_B, "Spring harvest in beta org");

          const repo = yield* Campaigns;

          const byCase = yield* runInOrg(
            ORG_A,
            repo.page({ search: "SPRING" })
          );

          assert.deepStrictEqual(
            byCase.campaigns.map((item) => item.id),
            [spring.id]
          );
          assert.strictEqual(byCase.total, 1);

          const byPercent = yield* runInOrg(
            ORG_A,
            repo.page({ search: "50%" })
          );

          assert.deepStrictEqual(
            byPercent.campaigns.map((item) => item.id),
            [percent.id]
          );

          const byUnderscore = yield* runInOrg(
            ORG_A,
            repo.page({ search: "v1_beta" })
          );

          assert.deepStrictEqual(
            byUnderscore.campaigns.map((item) => item.id),
            [underscore.id]
          );

          const byBackslash = yield* runInOrg(
            ORG_A,
            repo.page({ search: String.raw`a\b` })
          );

          assert.deepStrictEqual(
            byBackslash.campaigns.map((item) => item.id),
            [backslash.id]
          );

          for (let index = 0; index < PAGE_SIZE + 2; index += 1) {
            yield* createCampaignDraft(
              ORG_A,
              `Paged needle campaign ${String(index).padStart(2, "0")}`
            );
          }

          const page1 = yield* runInOrg(
            ORG_A,
            repo.page({ search: "paged needle" })
          );

          assert.strictEqual(page1.total, PAGE_SIZE + 2);
          assert.strictEqual(page1.campaigns.length, PAGE_SIZE);
          assert.isNotNull(page1.next);
          assert.isNull(page1.previous);

          const page2 = yield* runInOrg(
            ORG_A,
            repo.page({
              after: page1.next ?? undefined,
              search: "paged needle",
            })
          );

          assert.strictEqual(page2.total, PAGE_SIZE + 2);
          assert.strictEqual(page2.start, PAGE_SIZE);
          assert.strictEqual(page2.campaigns.length, 2);
          assert.isNull(page2.next);
          assert.isNotNull(page2.previous);

          const backToPage1 = yield* runInOrg(
            ORG_A,
            repo.page({
              before: page2.previous ?? undefined,
              search: "paged needle",
            })
          );

          assert.deepStrictEqual(
            backToPage1.campaigns.map((item) => item.id),
            page1.campaigns.map((item) => item.id)
          );
        })
    );

    it.effect(
      "filters templates by name or subject case-insensitively, handles null subjects, escapes wildcards, isolates organizations, and paginates",
      () =>
        Effect.gen(function* testTemplateSearch() {
          yield* seedOrganizations;

          const byName = yield* createTemplateRow(
            ORG_A,
            "Welcome Onboarding",
            null
          );

          const bySubject = yield* createTemplateRow(
            ORG_A,
            "Monthly Shell",
            "Roast Dispatch Subject"
          );

          const percent = yield* createTemplateRow(
            ORG_A,
            "Promo 25% Off",
            null
          );

          yield* createTemplateRow(ORG_A, "Promo 250 Off", null);

          const underscore = yield* createTemplateRow(
            ORG_A,
            "Base Layout",
            "Draft v2_final"
          );

          yield* createTemplateRow(ORG_A, "Base Layout 2", "Draft v2Xfinal");

          const backslash = yield* createTemplateRow(
            ORG_A,
            String.raw`Escaped x\y`,
            null
          );

          yield* createTemplateRow(ORG_A, "Escaped xy", null);
          yield* createTemplateRow(
            ORG_B,
            "Welcome Onboarding",
            "Roast Dispatch Subject"
          );

          const repo = yield* Templates;

          const matchedName = yield* runInOrg(
            ORG_A,
            repo.page({ search: "onboarding" })
          );

          assert.deepStrictEqual(
            matchedName.templates.map((item) => item.id),
            [byName.id]
          );
          assert.strictEqual(matchedName.total, 1);

          const matchedSubject = yield* runInOrg(
            ORG_A,
            repo.page({ search: "ROAST DISPATCH" })
          );

          assert.deepStrictEqual(
            matchedSubject.templates.map((item) => item.id),
            [bySubject.id]
          );
          assert.strictEqual(matchedSubject.total, 1);

          const matchedPercent = yield* runInOrg(
            ORG_A,
            repo.page({ search: "25%" })
          );

          assert.deepStrictEqual(
            matchedPercent.templates.map((item) => item.id),
            [percent.id]
          );

          const matchedUnderscore = yield* runInOrg(
            ORG_A,
            repo.page({ search: "v2_final" })
          );

          assert.deepStrictEqual(
            matchedUnderscore.templates.map((item) => item.id),
            [underscore.id]
          );

          const matchedBackslash = yield* runInOrg(
            ORG_A,
            repo.page({ search: String.raw`x\y` })
          );

          assert.deepStrictEqual(
            matchedBackslash.templates.map((item) => item.id),
            [backslash.id]
          );

          for (let index = 0; index < PAGE_SIZE + 2; index += 1) {
            yield* createTemplateRow(
              ORG_A,
              `Batch template ${String(index).padStart(2, "0")}`,
              "Paged template subject"
            );
          }

          const page1 = yield* runInOrg(
            ORG_A,
            repo.page({ search: "batch template" })
          );

          assert.strictEqual(page1.total, PAGE_SIZE + 2);
          assert.strictEqual(page1.templates.length, PAGE_SIZE);
          assert.isNotNull(page1.next);

          const page2 = yield* runInOrg(
            ORG_A,
            repo.page({
              after: page1.next ?? undefined,
              search: "batch template",
            })
          );

          assert.strictEqual(page2.total, PAGE_SIZE + 2);
          assert.strictEqual(page2.start, PAGE_SIZE);
          assert.strictEqual(page2.templates.length, 2);
          assert.isNull(page2.next);
        })
    );
  }
);
