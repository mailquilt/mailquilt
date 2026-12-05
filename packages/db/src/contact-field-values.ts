import type {
  ContactFieldValue,
  OrganizationId,
  TypedContactFieldValue,
} from "@repo/domain";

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
