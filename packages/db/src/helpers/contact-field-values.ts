import type {
  ContactFieldValue,
  OrganizationId,
  TypedContactFieldValue,
} from "@repo/domain";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect } from "effect";

import { contactFieldValues } from "../schema.ts";

export interface ContactFieldValueRow {
  readonly contactId: string;
  readonly key: string;
  readonly type: string;
  readonly valueText: string | null;
  readonly valueNumber: number | null;
  readonly valueDate: string | null;
  readonly valueBoolean: boolean | null;
}

/** Picks the typed value column matching `row.type`, or `null` when unset. */
export const extractContactFieldValue = (
  row: Omit<ContactFieldValueRow, "contactId" | "key">
) => {
  if (row.type === "text") {
    return row.valueText;
  }

  if (row.type === "number") {
    return row.valueNumber;
  }

  if (row.type === "date") {
    return row.valueDate;
  }

  return row.valueBoolean;
};

/** Groups `contact_field_values` join rows into a key-value map per Contact. */
export const groupContactFieldValuesByContact = (
  rows: readonly ContactFieldValueRow[]
) => {
  const byContact = new Map<string, Record<string, ContactFieldValue>>();

  for (const row of rows) {
    const value = extractContactFieldValue(row);

    if (value === null) {
      continue;
    }

    let forContact = byContact.get(row.contactId);

    if (forContact === undefined) {
      forContact = {};
      byContact.set(row.contactId, forContact);
    }

    forContact[row.key] = value;
  }

  return byContact;
};

/** Builds a `contact_field_values` insert row with only the matching typed column populated. */
export const toContactFieldValueRow = (
  organizationId: OrganizationId,
  contactId: string,
  fieldId: string,
  typed: TypedContactFieldValue
) => ({
  contactId,
  fieldId,
  organizationId,
  valueBoolean: typed.type === "boolean" ? typed.value : null,
  valueDate: typed.type === "date" ? typed.value : null,
  valueNumber: typed.type === "number" ? typed.value : null,
  valueText: typed.type === "text" ? typed.value : null,
});

/** Inserts missing typed custom field values for a Contact without overwriting existing values. */
export const insertMissingContactFieldValues = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  contactId: string,
  entries: readonly {
    readonly fieldId: string;
    readonly key: string;
    readonly value: TypedContactFieldValue;
  }[]
) =>
  Effect.gen(function* insertMissingValues() {
    if (entries.length === 0) {
      return [];
    }

    const inserted = yield* db
      .insert(contactFieldValues)
      .values(
        entries.map((entry) =>
          toContactFieldValueRow(
            organizationId,
            contactId,
            entry.fieldId,
            entry.value
          )
        )
      )
      .onConflictDoNothing({
        target: [contactFieldValues.contactId, contactFieldValues.fieldId],
      })
      .returning({ fieldId: contactFieldValues.fieldId })
      .pipe(Effect.orDie);

    const insertedFieldIds = new Set(inserted.map((row) => row.fieldId));

    const written: {
      readonly key: string;
      readonly value: TypedContactFieldValue;
    }[] = [];

    for (const entry of entries) {
      if (insertedFieldIds.delete(entry.fieldId)) {
        written.push({ key: entry.key, value: entry.value });
      }
    }

    return written;
  });
