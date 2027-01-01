import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import {
  campaignRecipientsSql,
  compileSegmentDefinition,
  emailableContactCondition,
} from "./segment-compiler.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const dialect = new PgDialect();

const baseContext = {
  contactAlias: sql.raw("c"),
  fieldsByKey: new Map([
    [
      "signup_date",
      {
        id: "fld_01h455vb4pex5vsknk084sn02q",
        key: "signup_date",
        type: "date" as const,
      },
    ],
  ]),
  organizationId: ORG_ID,
};

describe("compileSegmentDefinition date validation", () => {
  it("avoids casting malformed date strings with ::date when a field changed type to date", () => {
    const malformed = compileSegmentDefinition(
      {
        match: "all",
        rules: [
          {
            fieldKey: "signup_date",
            kind: "field",
            operator: "eq",
            value: "not-a-date",
          },
        ],
      },
      baseContext
    );

    const renderedMalformed = dialect.sqlToQuery(malformed);
    assert.strictEqual(renderedMalformed.sql, "(false)");
    assert.deepStrictEqual(renderedMalformed.params, []);

    const impossibleCalendarDate = compileSegmentDefinition(
      {
        match: "all",
        rules: [
          {
            fieldKey: "signup_date",
            kind: "field",
            operator: "neq",
            value: "2026-02-30",
          },
        ],
      },
      baseContext
    );

    const renderedImpossible = dialect.sqlToQuery(impossibleCalendarDate);
    assert.strictEqual(renderedImpossible.sql, "(true)");
    assert.deepStrictEqual(renderedImpossible.params, []);
  });

  it("compiles valid ISO calendar dates with ::date", () => {
    const valid = compileSegmentDefinition(
      {
        match: "all",
        rules: [
          {
            fieldKey: "signup_date",
            kind: "field",
            operator: "gte",
            value: "2026-02-28",
          },
        ],
      },
      baseContext
    );

    const renderedValid = dialect.sqlToQuery(valid);
    assert.include(renderedValid.sql, "::date");
    assert.include(renderedValid.params, "2026-02-28");
  });

  it("compiles campaign_activity predicates scoped to organization_id and campaign_id", () => {
    const opened = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              campaignId: CAMPAIGN_ID,
              kind: "campaign_activity",
              operator: "opened",
            },
          ],
        },
        baseContext
      )
    );

    assert.include(opened.sql, "from campaign_recipients cr");
    assert.include(opened.sql, "cr.organization_id = $1");
    assert.include(opened.sql, "cr.campaign_id = $2");
    assert.include(
      opened.sql,
      "cr.status = 'sent' and cr.opened_at is not null"
    );
    assert.deepStrictEqual(opened.params, [ORG_ID, CAMPAIGN_ID]);

    const notReceived = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              campaignId: CAMPAIGN_ID,
              kind: "campaign_activity",
              operator: "not_received",
            },
          ],
        },
        baseContext
      )
    );

    assert.include(notReceived.sql, "from campaigns cmp");
    assert.include(
      notReceived.sql,
      "cmp.recipients_pruning_started_at is null"
    );
    assert.include(notReceived.sql, "cmp.recipients_pruned_at is null");
    assert.include(notReceived.sql, "not exists");
    assert.include(notReceived.sql, "cr.status = 'sent'");
    assert.deepStrictEqual(notReceived.params, [
      ORG_ID,
      CAMPAIGN_ID,
      ORG_ID,
      CAMPAIGN_ID,
    ]);

    const notClicked = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              campaignId: CAMPAIGN_ID,
              kind: "campaign_activity",
              operator: "not_clicked",
            },
          ],
        },
        baseContext
      )
    );

    assert.include(notClicked.sql, "exists");
    assert.notInclude(notClicked.sql, "not exists");
    assert.include(
      notClicked.sql,
      "cr.status = 'sent' and cr.human_clicked_at is null"
    );
  });

  it("compiles contact_date predicates for created_at and subscribed_at with tenant scoping", () => {
    const createdWithin = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              days: 7,
              field: "created_at",
              kind: "contact_date",
              operator: "within_last_days",
            },
          ],
        },
        baseContext
      )
    );

    assert.include(createdWithin.sql, "c.created_at >= now() - make_interval");
    assert.deepStrictEqual(createdWithin.params, [7]);

    const subscribedOn = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              date: "2026-12-10",
              field: "subscribed_at",
              kind: "contact_date",
              operator: "on",
            },
          ],
        },
        baseContext
      )
    );

    assert.include(subscribedOn.sql, "from subscriptions s");
    assert.include(subscribedOn.sql, "s.organization_id = $1");
    assert.include(subscribedOn.sql, "s.status = 'subscribed'");
    assert.include(subscribedOn.sql, "group by s.contact_id");
    assert.include(
      subscribedOn.sql,
      "having min(coalesce(s.consented_at, s.created_at))"
    );
    assert.deepStrictEqual(subscribedOn.params, [
      ORG_ID,
      "2026-12-10",
      "2026-12-10",
    ]);

    const anyUnion = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "any",
          rules: [
            {
              campaignId: CAMPAIGN_ID,
              kind: "campaign_activity",
              operator: "clicked",
            },
            {
              days: 14,
              field: "subscribed_at",
              kind: "contact_date",
              operator: "within_last_days",
            },
          ],
        },
        baseContext
      )
    );

    assert.include(anyUnion.sql, " union ");
    assert.include(anyUnion.sql, "campaign_recipients cr");
    assert.include(anyUnion.sql, "subscriptions s");
    assert.include(
      anyUnion.sql,
      "group by s.contact_id having min(coalesce(s.consented_at, s.created_at))"
    );
  });

  it("compiles locale predicates across equals, list, starts_with, null checks, and any-match unions", () => {
    const equals = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [{ kind: "locale", operator: "equals", value: "de" }],
        },
        baseContext
      )
    );

    assert.include(equals.sql, "c.locale is not null");
    assert.include(equals.sql, "lower(c.locale) = lower($1)");
    assert.deepStrictEqual(equals.params, ["de"]);

    const excludedLocaleCampaign = dialect.sqlToQuery(
      campaignRecipientsSql({
        applyExclusions: true,
        excludedListIds: [],
        excludedSegments: [
          {
            match: "all",
            rules: [{ kind: "locale", operator: "equals", value: "fr" }],
          },
        ],
        fieldsByKey: baseContext.fieldsByKey,
        listIds: [LIST_ID],
        organizationId: ORG_ID,
        targetSegments: [],
      })
    );

    assert.include(
      excludedLocaleCampaign.sql,
      "not coalesce(((c.locale is not null and lower(c.locale) = lower($3))), false)"
    );
    assert.include(excludedLocaleCampaign.params, "fr");

    const isOneOf = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [
            {
              kind: "locale",
              operator: "is_one_of",
              values: ["fr", "fr-CA", "ar"],
            },
          ],
        },
        baseContext
      )
    );

    assert.include(isOneOf.sql, "lower(c.locale) = any($1::text[])");
    assert.deepStrictEqual(isOneOf.params, [["fr", "fr-ca", "ar"]]);

    const startsWith = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "all",
          rules: [{ kind: "locale", operator: "starts_with", value: "pt" }],
        },
        baseContext
      )
    );

    assert.include(startsWith.sql, "lower(c.locale) = $1");
    assert.include(startsWith.sql, "like $2");
    assert.deepStrictEqual(startsWith.params, ["pt", "pt-%"]);

    const unset = dialect.sqlToQuery(
      compileSegmentDefinition(
        { match: "all", rules: [{ kind: "locale", operator: "is_unset" }] },
        baseContext
      )
    );

    assert.include(unset.sql, "c.locale is null");

    const anyUnion = dialect.sqlToQuery(
      compileSegmentDefinition(
        {
          match: "any",
          rules: [
            { kind: "locale", operator: "is_one_of", values: ["de", "fr"] },
            { kind: "locale", operator: "starts_with", value: "es" },
          ],
        },
        baseContext
      )
    );

    assert.include(anyUnion.sql, " union ");
    assert.include(anyUnion.sql, "from contacts c_loc");
  });

  it("scopes candidateContactIds across list-only, single-segment, and hybrid targets without altering full snapshots", () => {
    const candidateIds = [
      ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02a"),
      ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02b"),
    ];

    const fullSnapshot = dialect.sqlToQuery(
      campaignRecipientsSql({
        applyExclusions: true,
        excludedListIds: [],
        excludedSegments: [],
        fieldsByKey: baseContext.fieldsByKey,
        listIds: [LIST_ID],
        organizationId: ORG_ID,
        targetSegments: [],
      })
    );

    assert.notInclude(fullSnapshot.sql, "c.id = any(");
    assert.notInclude(fullSnapshot.sql, "offset 0");

    const listOnly = dialect.sqlToQuery(
      campaignRecipientsSql({
        applyExclusions: false,
        candidateContactIds: candidateIds,
        excludedListIds: [],
        excludedSegments: [],
        fieldsByKey: baseContext.fieldsByKey,
        listIds: [LIST_ID],
        organizationId: ORG_ID,
        targetSegments: [],
      })
    );

    assert.include(listOnly.sql, "where c.id = any($");
    assert.include(listOnly.sql, "coalesce(c.organization_id, '') = $");
    assert.include(listOnly.sql, "and coalesce(s.list_id, '') = any($");
    assert.include(listOnly.sql, "offset 0");

    const segmentOnly = dialect.sqlToQuery(
      campaignRecipientsSql({
        applyExclusions: false,
        candidateContactIds: candidateIds,
        excludedListIds: [],
        excludedSegments: [],
        fieldsByKey: baseContext.fieldsByKey,
        listIds: [],
        organizationId: ORG_ID,
        targetSegments: [
          {
            match: "all",
            rules: [{ kind: "locale", operator: "equals", value: "de" }],
          },
        ],
      })
    );

    assert.include(segmentOnly.sql, "where c.id = any($");
    assert.include(segmentOnly.sql, "offset 0");

    const hybrid = dialect.sqlToQuery(
      campaignRecipientsSql({
        applyExclusions: false,
        candidateContactIds: candidateIds,
        excludedListIds: [],
        excludedSegments: [],
        fieldsByKey: baseContext.fieldsByKey,
        listIds: [LIST_ID],
        organizationId: ORG_ID,
        targetSegments: [
          {
            match: "all",
            rules: [{ kind: "locale", operator: "equals", value: "fr" }],
          },
        ],
      })
    );

    assert.include(hybrid.sql, "where c.id = any($");
    assert.include(hybrid.sql, "and s.contact_id = any($");
    assert.include(hybrid.sql, "and coalesce(s.list_id, '') = any($");
    assert.include(hybrid.sql, "where tc.id = any($");
    assert.include(hybrid.sql, "coalesce(tc.organization_id, '') = $");
    assert.include(hybrid.sql, "offset 0");
  });

  it("splits plaintext and keyed-hash suppression checks into conjunctive NOT EXISTS anti-joins", () => {
    const emailable = dialect.sqlToQuery(
      emailableContactCondition(ORG_ID, sql`c`)
    );

    const fullSnapshot = dialect.sqlToQuery(
      campaignRecipientsSql({
        applyExclusions: true,
        excludedListIds: [],
        excludedSegments: [],
        fieldsByKey: baseContext.fieldsByKey,
        listIds: [LIST_ID],
        organizationId: ORG_ID,
        targetSegments: [],
      })
    );

    const microBatch = dialect.sqlToQuery(
      campaignRecipientsSql({
        applyExclusions: false,
        candidateContactIds: [
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02a"),
        ],
        excludedListIds: [],
        excludedSegments: [],
        fieldsByKey: baseContext.fieldsByKey,
        listIds: [LIST_ID],
        organizationId: ORG_ID,
        targetSegments: [],
      })
    );

    for (const query of [emailable, fullSnapshot, microBatch]) {
      const notExistsCount = (query.sql.match(/not exists \(/gu) ?? []).length;

      assert.isAtLeast(notExistsCount, 2);
      assert.include(query.sql, "lower(x.email) = lower(c.email)");
      assert.include(query.sql, "c.email_hash is null");
      assert.include(query.sql, "x.email_hash = c.email_hash");
    }

    assert.include(fullSnapshot.sql, "select c.id, c.email, c.email_hash");
    assert.include(microBatch.sql, "select c.id, c.email, c.email_hash");
  });
});
