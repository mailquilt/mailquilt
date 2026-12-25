import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { compileSegmentDefinition } from "./segment-compiler.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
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
});
