import { createEmail } from "@mailquilt/core";
import type { BlocksDocument, TestPersona } from "@mailquilt/core";
import type { BrandCheckOptions } from "@mailquilt/renderer";
import {
  DEFAULT_BRAND_KIT_MAX_HTML_KB,
  resolveBrandKitStyles,
} from "@repo/domain";
import type {
  BrandKit,
  Contact,
  ContactFieldValue,
  Organization,
} from "@repo/domain";
import { Predicate } from "effect";

import type { MergeTagOption } from "./merge-tag-insert.tsx";

/**
 * Creates a blank visual `BlocksDocument` pre-styled with the Organization's
 * saved Brand Kit colors and email-safe font stack when a Brand Kit exists.
 */
export const createBrandedEmail = (
  organization: Pick<Organization, "brandKit" | "name">
) => {
  const base = createEmail();

  if (organization.brandKit === null) {
    return base satisfies BlocksDocument;
  }

  const styles = resolveBrandKitStyles(organization.brandKit);

  return {
    ...base,
    settings: {
      ...base.settings,
      backgroundColor: styles.backgroundColor,
      fontFamily: styles.fontStack,
      style: {
        ...base.settings.style,
        buttonBackgroundColor: styles.primaryColor,
        linkColor: styles.accentColor,
        textColor: styles.textColor,
      },
    },
  } satisfies BlocksDocument;
};

/**
 * Derives `@mailquilt/editor` Check Mode `BrandCheckOptions` from an
 * Organization's saved Brand Kit and guardrail settings. Returns `undefined`
 * when no Brand Kit guardrails are active.
 */
export const deriveBrandCheckOptions = (
  brandKit: BrandKit | null | undefined
) => {
  if (brandKit === null || brandKit === undefined) {
    return;
  }

  const styles = resolveBrandKitStyles(brandKit);

  const customMaxKb =
    styles.maxHtmlKilobytes !== null &&
    styles.maxHtmlKilobytes < DEFAULT_BRAND_KIT_MAX_HTML_KB
      ? styles.maxHtmlKilobytes
      : undefined;

  if (!styles.enforceBrandInCheck) {
    return customMaxKb === undefined
      ? undefined
      : ({ maxHtmlKilobytes: customMaxKb } satisfies BrandCheckOptions);
  }

  const colors = [
    { name: "Primary", value: styles.primaryColor },
    { name: "Accent", value: styles.accentColor },
    { name: "Background", value: styles.backgroundColor },
    { name: "Body text", value: styles.textColor },
  ];

  const fonts = [styles.fontStack];

  if (styles.maxHtmlKilobytes === null) {
    return { colors, fonts } satisfies BrandCheckOptions;
  }

  return {
    colors,
    fonts,
    maxHtmlKilobytes: styles.maxHtmlKilobytes,
  } satisfies BrandCheckOptions;
};

const readStringField = (
  fields: Contact["fields"],
  keys: readonly string[]
) => {
  for (const key of keys) {
    const value = fields[key];

    if (Predicate.isString(value) && value.trim() !== "") {
      return value.trim();
    }
  }

  return null;
};

const personaDisplayNameForContact = (contact: Contact) => {
  const fullName = readStringField(contact.fields, ["full_name", "name"]);

  if (fullName !== null) {
    return fullName;
  }

  const first = readStringField(contact.fields, ["first_name", "firstName"]);
  const last = readStringField(contact.fields, ["last_name", "lastName"]);

  if (first !== null && last !== null) {
    return `${first} ${last}`;
  }

  if (first !== null) {
    return first;
  }

  return contact.email;
};

const buildContactPersonaValues = (contact: Contact) => {
  const entries: (readonly [string, ContactFieldValue])[] = [];

  for (const [key, value] of Object.entries(contact.fields)) {
    if (
      key !== "email" &&
      key !== "unsubscribe_url" &&
      value !== null &&
      value !== undefined
    ) {
      entries.push([key, value]);
    }
  }

  entries.push(["email", contact.email], ["unsubscribe_url", "#unsubscribe"]);

  return Object.fromEntries(entries);
};

/**
 * Builds Check Mode `TestPersona[]` from an Organization's real Contacts sample,
 * falling back to realistic sample personas derived from `mergeTags` when the
 * Organization has zero Contacts yet.
 */
export const buildEditorPersonas = (
  contacts: readonly Contact[] | undefined,
  mergeTags: readonly MergeTagOption[]
) => {
  if (contacts !== undefined && contacts.length > 0) {
    return contacts.slice(0, 5).map((contact) => {
      const displayName = personaDisplayNameForContact(contact);
      const values = buildContactPersonaValues(contact);

      if (displayName === contact.email) {
        return {
          id: contact.id,
          name: displayName,
          values,
        } satisfies TestPersona;
      }

      return {
        description: contact.email,
        id: contact.id,
        name: displayName,
        values,
      } satisfies TestPersona;
    });
  }

  const sampleEntries: (readonly [string, string])[] = [
    ["email", "reader@example.com"],
    ["unsubscribe_url", "#unsubscribe"],
  ];

  for (const tag of mergeTags) {
    if (tag.sample !== undefined && tag.sample !== "") {
      sampleEntries.push([tag.name, tag.sample]);
    }
  }

  return [
    {
      description: "reader@example.com",
      id: "sample-subscriber",
      name: "Sample subscriber",
      values: Object.fromEntries(sampleEntries),
    },
    {
      description: "Tests merge-tag fallbacks with email only",
      id: "minimal-subscriber",
      name: "New subscriber (minimal)",
      values: {
        email: "new.reader@example.com",
        unsubscribe_url: "#unsubscribe",
      },
    },
  ] satisfies readonly TestPersona[];
};
