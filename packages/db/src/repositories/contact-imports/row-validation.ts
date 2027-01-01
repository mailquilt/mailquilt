import { builtInAddressFlags } from "@repo/core";
import type {
  ImportEmailEvaluationOutcome,
  ImportEmailVerificationResult,
} from "@repo/core";
import type {
  AddressFlag,
  ConsentLegalBasis,
  ContactFieldType,
  ContactImportMapping,
  ContactImportRowDisposition,
  ContactImportSourcePlatform,
  RecipientLocale,
  SuppressionReason,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  addressBlockedImportReason,
  legalBasisRank,
  legalBasisSupportsExpiry,
  mergeRowDisposition,
  normalizeRecipientLocale,
  parseCsvConsentExpiresAtValue,
  parseCsvLegalBasisValue,
  parseCsvTrackingConsentValue,
  parseListmonkAttributesCell,
  parsePlatformFieldValue,
  parsePlatformTagsCell,
} from "@repo/domain";
import { DateTime, Result } from "effect";

import {
  ALL_FLAG_ORDER,
  decodeContactEmail,
  decodeRowDisposition,
  decodeStringArray,
  MAX_SKIPPED_EMAIL_LENGTH,
  VENDOR_FLAG_SET,
} from "./shared.ts";
import type {
  FieldDefinition,
  MergedImportContact,
  MergedSuppressionEntry,
  SkippedRowRecord,
} from "./shared.ts";

export const extractCandidateEmails = (
  rows: readonly {
    readonly disposition: string;
    readonly rowNumber: number;
    readonly values: unknown;
  }[],
  mapping: ContactImportMapping
) => {
  const seen = new Set<string>();
  const emails: string[] = [];

  for (const row of rows) {
    // WARNING: never let built-in MX/disposable/role blocks skip recording Suppressions, Opt-outs, or unsubscribes from a platform export.
    if (
      row.disposition !== "subscribed" &&
      row.disposition !== "non_subscribed"
    ) {
      continue;
    }

    const cells = decodeStringArray(row.values);
    const rawEmail = (cells[mapping.emailColumn] ?? "").trim();

    if (rawEmail.length === 0) {
      continue;
    }

    const emailResult = decodeContactEmail(rawEmail);

    if (Result.isFailure(emailResult)) {
      continue;
    }

    const lower = emailResult.success.toLowerCase();

    if (!seen.has(lower)) {
      seen.add(lower);
      emails.push(emailResult.success);
    }
  }

  return emails;
};

export const sameFlags = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

const mergeSuppressionReason = (
  left: SuppressionReason,
  right: SuppressionReason
) => (left === "complaint" || right === "complaint" ? "complaint" : left);

export const mergeBuiltInWithExistingVendorFlags = (
  newBuiltInFlags: readonly AddressFlag[],
  existingFlags: readonly string[]
) => {
  const merged = new Set<string>(builtInAddressFlags(newBuiltInFlags));

  for (const flag of existingFlags) {
    if (VENDOR_FLAG_SET.has(flag)) {
      merged.add(flag);
    }
  }

  return ALL_FLAG_ORDER.filter((flag) => merged.has(flag));
};

const parseContactRowFields = (
  cells: readonly string[],
  mapping: ContactImportMapping,
  mappedFields: readonly (readonly [string, number])[],
  sourcePlatform: ContactImportSourcePlatform,
  fieldDefinitionsByKey: ReadonlyMap<string, FieldDefinition>,
  fieldTypesByKey: ReadonlyMap<string, ContactFieldType>,
  allowInvalidFields: boolean
) => {
  const parsedFields = new Map<string, TypedContactFieldValue>();

  if (mapping.attributesColumn !== null) {
    const rawAttributes = cells[mapping.attributesColumn] ?? "";

    const parsedAttributes = parseListmonkAttributesCell(
      rawAttributes,
      fieldTypesByKey
    );

    if (parsedAttributes.ok) {
      for (const [key, value] of parsedAttributes.fields) {
        parsedFields.set(key, value);
      }
    } else if (!allowInvalidFields) {
      return { error: parsedAttributes.detail, ok: false as const };
    }
  }

  for (const [key, columnIndex] of mappedFields) {
    const definition = fieldDefinitionsByKey.get(key);

    if (definition === undefined) {
      continue;
    }

    const rawCell = (cells[columnIndex] ?? "").trim();

    if (rawCell.length === 0) {
      continue;
    }

    const parsed = parsePlatformFieldValue(
      definition.type,
      rawCell,
      sourcePlatform
    );

    if (!parsed.ok) {
      if (allowInvalidFields) {
        continue;
      }

      return {
        error: `Invalid value for field "${key}": ${parsed.detail}`,
        ok: false as const,
      };
    }

    parsedFields.set(key, parsed.value);
  }

  return { fields: parsedFields, ok: true as const };
};

const recordSuppressionRow = (
  email: string,
  lowerEmail: string,
  disposition: "complaint" | "hard_bounce",
  suppressionsByLowerEmail: Map<string, MergedSuppressionEntry>
) => {
  const reason: SuppressionReason =
    disposition === "complaint" ? "complaint" : "hard-bounce";

  const existingSuppression = suppressionsByLowerEmail.get(lowerEmail);

  if (existingSuppression === undefined) {
    suppressionsByLowerEmail.set(lowerEmail, { email, lowerEmail, reason });
  } else {
    existingSuppression.reason = mergeSuppressionReason(
      existingSuppression.reason,
      reason
    );
  }
};

const mergeTrackingConsentValue = (
  current: boolean | null | undefined,
  next: boolean | null | undefined
) => {
  if (next === undefined) {
    return current;
  }

  if (current === false || next === false) {
    return false;
  }

  return next;
};

const isLaterImpliedExpiry = (
  existingExpiry: DateTime.Utc | null | undefined,
  nextExpiry: DateTime.Utc | null | undefined
) => {
  if (nextExpiry === undefined || nextExpiry === null) {
    return false;
  }

  return (
    existingExpiry === undefined ||
    existingExpiry === null ||
    DateTime.isGreaterThan(nextExpiry, existingExpiry)
  );
};

const mergeConsentBasisAndExpiry = (
  existing: MergedImportContact,
  nextBasis: ConsentLegalBasis | null | undefined,
  nextExpiresAt: DateTime.Utc | null | undefined
) => {
  if (nextBasis === undefined || nextBasis === null) {
    if (
      nextExpiresAt !== undefined &&
      nextExpiresAt !== null &&
      existing.legalBasis !== undefined &&
      existing.legalBasis !== null &&
      legalBasisSupportsExpiry(existing.legalBasis)
    ) {
      existing.consentExpiresAt = nextExpiresAt;
    }

    return;
  }

  if (existing.legalBasis === undefined || existing.legalBasis === null) {
    existing.legalBasis = nextBasis;
    existing.consentExpiresAt = legalBasisSupportsExpiry(nextBasis)
      ? (nextExpiresAt ?? null)
      : null;

    return;
  }

  const existingRank = legalBasisRank(existing.legalBasis);
  const nextRank = legalBasisRank(nextBasis);

  if (nextRank > existingRank) {
    existing.legalBasis = nextBasis;
    existing.consentExpiresAt = legalBasisSupportsExpiry(nextBasis)
      ? (nextExpiresAt ?? null)
      : null;
  } else if (
    nextRank === existingRank &&
    legalBasisSupportsExpiry(nextBasis) &&
    isLaterImpliedExpiry(existing.consentExpiresAt, nextExpiresAt)
  ) {
    existing.consentExpiresAt = nextExpiresAt;
  }
};

const mergeValidatedContactRow = (
  mergedByLowerEmail: Map<string, MergedImportContact>,
  entry: {
    readonly addressFlags: readonly AddressFlag[];
    readonly clickProfilingAllowed?: boolean | null | undefined;
    readonly consentExpiresAt?: DateTime.Utc | null | undefined;
    readonly disposition: ContactImportRowDisposition;
    readonly email: string;
    readonly fields: Map<string, TypedContactFieldValue>;
    readonly hasAddressCheck: boolean;
    readonly legalBasis?: ConsentLegalBasis | null | undefined;
    readonly locale?: RecipientLocale | undefined;
    readonly lowerEmail: string;
    readonly openPixelAllowed?: boolean | null | undefined;
    readonly rowTags: readonly string[];
    readonly verification?: ImportEmailVerificationResult | undefined;
  }
) => {
  const existing = mergedByLowerEmail.get(entry.lowerEmail);

  if (existing === undefined) {
    const tagMap = new Map<string, string>();

    for (const tagName of entry.rowTags) {
      tagMap.set(tagName.toLowerCase(), tagName);
    }

    mergedByLowerEmail.set(entry.lowerEmail, {
      addressFlags: entry.addressFlags,
      clickProfilingAllowed: entry.clickProfilingAllowed,
      consentExpiresAt: entry.consentExpiresAt,
      disposition: entry.disposition,
      email: entry.email,
      fields: entry.fields,
      hasAddressCheck: entry.hasAddressCheck,
      legalBasis: entry.legalBasis,
      locale: entry.locale,
      lowerEmail: entry.lowerEmail,
      openPixelAllowed: entry.openPixelAllowed,
      rowCount: 1,
      tags: tagMap,
      verification: entry.verification,
    });

    return;
  }

  existing.rowCount += 1;
  existing.disposition = mergeRowDisposition(
    existing.disposition,
    entry.disposition
  );

  if (entry.hasAddressCheck && !existing.hasAddressCheck) {
    existing.addressFlags = entry.addressFlags;
    existing.hasAddressCheck = true;
  }

  if (existing.verification === undefined && entry.verification !== undefined) {
    existing.verification = entry.verification;
  }

  if (entry.locale !== undefined) {
    existing.locale = entry.locale;
  }

  mergeConsentBasisAndExpiry(
    existing,
    entry.legalBasis,
    entry.consentExpiresAt
  );

  existing.openPixelAllowed = mergeTrackingConsentValue(
    existing.openPixelAllowed,
    entry.openPixelAllowed
  );

  existing.clickProfilingAllowed = mergeTrackingConsentValue(
    existing.clickProfilingAllowed,
    entry.clickProfilingAllowed
  );

  for (const [key, typedValue] of entry.fields) {
    existing.fields.set(key, typedValue);
  }

  for (const tagName of entry.rowTags) {
    const lowerTag = tagName.toLowerCase();

    if (!existing.tags.has(lowerTag)) {
      existing.tags.set(lowerTag, tagName);
    }
  }
};

const validateRowLocaleCell = (
  cells: readonly string[],
  mapping: ContactImportMapping,
  shouldApplyAddressBlock: boolean
) => {
  if (mapping.localeColumn === undefined || mapping.localeColumn === null) {
    return { ok: true as const, value: undefined };
  }

  const rawLocale = (cells[mapping.localeColumn] ?? "").trim();

  if (rawLocale.length === 0) {
    return { ok: true as const, value: undefined };
  }

  const normalized = normalizeRecipientLocale(rawLocale);

  if (normalized !== null) {
    return { ok: true as const, value: normalized };
  }

  if (!shouldApplyAddressBlock) {
    return { ok: true as const, value: undefined };
  }

  return {
    ok: false as const,
    reason: `Unsupported locale "${rawLocale.slice(0, 35)}".`,
  };
};

const validateRowTrackingConsentCell = (
  cells: readonly string[],
  columnIndex: number | null | undefined,
  label: string,
  shouldApplyAddressBlock: boolean
) => {
  if (columnIndex === undefined || columnIndex === null) {
    return { ok: true as const, value: undefined };
  }

  const parsed = parseCsvTrackingConsentValue(cells[columnIndex] ?? "");

  if (parsed.ok) {
    return parsed;
  }

  if (!shouldApplyAddressBlock) {
    return { ok: true as const, value: undefined };
  }

  return {
    ok: false as const,
    reason: `${label}: ${parsed.detail}`,
  };
};

const validateRowCaslConsentCells = (
  cells: readonly string[],
  mapping: ContactImportMapping,
  shouldApplyAddressBlock: boolean
) => {
  let legalBasis: ConsentLegalBasis | null = null;
  let consentExpiresAt: DateTime.Utc | null = null;

  if (
    mapping.legalBasisColumn !== undefined &&
    mapping.legalBasisColumn !== null
  ) {
    const parsedBasis = parseCsvLegalBasisValue(
      cells[mapping.legalBasisColumn] ?? ""
    );

    if (!parsedBasis.ok) {
      return shouldApplyAddressBlock
        ? { ok: false as const, reason: parsedBasis.detail }
        : { consentExpiresAt: null, legalBasis: null, ok: true as const };
    }

    legalBasis = parsedBasis.value;
  }

  if (
    mapping.consentExpiresAtColumn !== undefined &&
    mapping.consentExpiresAtColumn !== null
  ) {
    const parsedExpiry = parseCsvConsentExpiresAtValue(
      cells[mapping.consentExpiresAtColumn] ?? ""
    );

    if (!parsedExpiry.ok) {
      return shouldApplyAddressBlock
        ? { ok: false as const, reason: parsedExpiry.detail }
        : { consentExpiresAt: null, legalBasis, ok: true as const };
    }

    consentExpiresAt = parsedExpiry.value;
  }

  if (consentExpiresAt !== null && legalBasis === null) {
    return shouldApplyAddressBlock
      ? {
          ok: false as const,
          reason:
            "Provide an implied_purchase or implied_inquiry legal basis when setting consent_expires_at.",
        }
      : { consentExpiresAt: null, legalBasis: null, ok: true as const };
  }

  if (
    consentExpiresAt !== null &&
    legalBasis !== null &&
    !legalBasisSupportsExpiry(legalBasis)
  ) {
    return shouldApplyAddressBlock
      ? {
          ok: false as const,
          reason:
            "Consent expiry can only be set for implied_purchase or implied_inquiry legal bases.",
        }
      : { consentExpiresAt: null, legalBasis, ok: true as const };
  }

  return { consentExpiresAt, legalBasis, ok: true as const };
};

const validateRowTrackingConsentCells = (
  cells: readonly string[],
  mapping: ContactImportMapping,
  shouldApplyAddressBlock: boolean
) => {
  const openPixelCheck = validateRowTrackingConsentCell(
    cells,
    mapping.openPixelAllowedColumn,
    "Open tracking",
    shouldApplyAddressBlock
  );

  if (!openPixelCheck.ok) {
    return openPixelCheck;
  }

  const clickProfilingCheck = validateRowTrackingConsentCell(
    cells,
    mapping.clickProfilingAllowedColumn,
    "Click tracking",
    shouldApplyAddressBlock
  );

  if (!clickProfilingCheck.ok) {
    return clickProfilingCheck;
  }

  return {
    clickProfilingAllowed: clickProfilingCheck.value,
    ok: true as const,
    openPixelAllowed: openPixelCheck.value,
  };
};

const resolveRowExtras = (
  cells: readonly string[],
  mapping: ContactImportMapping,
  shouldApplyAddressBlock: boolean
) => {
  const localeCheck = validateRowLocaleCell(
    cells,
    mapping,
    shouldApplyAddressBlock
  );

  if (!localeCheck.ok) {
    return localeCheck;
  }

  const trackingCheck = validateRowTrackingConsentCells(
    cells,
    mapping,
    shouldApplyAddressBlock
  );

  if (!trackingCheck.ok) {
    return trackingCheck;
  }

  const caslCheck = validateRowCaslConsentCells(
    cells,
    mapping,
    shouldApplyAddressBlock
  );

  if (!caslCheck.ok) {
    return caslCheck;
  }

  return {
    clickProfilingAllowed: trackingCheck.clickProfilingAllowed,
    consentExpiresAt: caslCheck.consentExpiresAt,
    legalBasis: caslCheck.legalBasis,
    locale: localeCheck.value,
    ok: true as const,
    openPixelAllowed: trackingCheck.openPixelAllowed,
  };
};

export const validateBatchRows = (
  rows: readonly {
    readonly disposition: string;
    readonly rowNumber: number;
    readonly values: unknown;
  }[],
  mapping: ContactImportMapping,
  sourcePlatform: ContactImportSourcePlatform,
  fieldDefinitionsByKey: ReadonlyMap<string, FieldDefinition>,
  addressOutcomes: ReadonlyMap<string, ImportEmailEvaluationOutcome>
) => {
  const mergedByLowerEmail = new Map<string, MergedImportContact>();
  const suppressionsByLowerEmail = new Map<string, MergedSuppressionEntry>();
  const skipped: SkippedRowRecord[] = [];
  const mappedFields = Object.entries(mapping.fields);

  const fieldTypesByKey = new Map<string, ContactFieldType>(
    [...fieldDefinitionsByKey.entries()].map(([key, def]) => [key, def.type])
  );

  for (const row of rows) {
    const disposition = decodeRowDisposition(row.disposition);
    const cells = decodeStringArray(row.values);
    const rawEmail = (cells[mapping.emailColumn] ?? "").trim();

    if (rawEmail.length === 0) {
      skipped.push({
        email: null,
        reason: "Missing email address.",
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const emailResult = decodeContactEmail(rawEmail);

    if (Result.isFailure(emailResult)) {
      skipped.push({
        email: rawEmail.slice(0, MAX_SKIPPED_EMAIL_LENGTH),
        reason: "Invalid email address.",
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const email = emailResult.success;
    const lowerEmail = email.toLowerCase();

    if (disposition === "hard_bounce" || disposition === "complaint") {
      recordSuppressionRow(
        email,
        lowerEmail,
        disposition,
        suppressionsByLowerEmail
      );
      continue;
    }

    const shouldApplyAddressBlock =
      disposition === "subscribed" || disposition === "non_subscribed";

    const addressOutcome = shouldApplyAddressBlock
      ? addressOutcomes.get(lowerEmail)
      : undefined;

    if (addressOutcome?.status === "blocked") {
      skipped.push({
        email,
        reason: addressBlockedImportReason(addressOutcome.reason),
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const addressFlags =
      addressOutcome?.status === "allowed" ? addressOutcome.flags : [];

    const verification =
      addressOutcome?.status === "allowed"
        ? addressOutcome.verification
        : undefined;

    // WARNING: never drop opted_out or unsubscribed rows on custom-field or listmonk-attributes errors, or consent revocations are silently discarded.
    const fieldsResult = parseContactRowFields(
      cells,
      mapping,
      mappedFields,
      sourcePlatform,
      fieldDefinitionsByKey,
      fieldTypesByKey,
      !shouldApplyAddressBlock
    );

    if (!fieldsResult.ok) {
      skipped.push({
        email,
        reason: fieldsResult.error,
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const extrasCheck = resolveRowExtras(
      cells,
      mapping,
      shouldApplyAddressBlock
    );

    if (!extrasCheck.ok) {
      skipped.push({
        email,
        reason: extrasCheck.reason,
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const rowTags =
      mapping.tagsColumn === null
        ? []
        : parsePlatformTagsCell(cells[mapping.tagsColumn] ?? "");

    mergeValidatedContactRow(mergedByLowerEmail, {
      addressFlags,
      clickProfilingAllowed: extrasCheck.clickProfilingAllowed,
      consentExpiresAt: extrasCheck.consentExpiresAt,
      disposition,
      email,
      fields: fieldsResult.fields,
      hasAddressCheck: shouldApplyAddressBlock,
      legalBasis: extrasCheck.legalBasis,
      locale: extrasCheck.locale,
      lowerEmail,
      openPixelAllowed: extrasCheck.openPixelAllowed,
      rowTags,
      verification,
    });
  }

  return {
    mergedByLowerEmail,
    skipped,
    suppressionsByLowerEmail,
  };
};
