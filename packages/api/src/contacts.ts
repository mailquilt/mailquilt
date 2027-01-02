import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  attachTagsBulk,
  attachTagToContact,
  createContact,
  detachTagsBulk,
  detachTagFromContact,
  exportContactData,
  exportContacts,
  getContact,
  getContactTimeline,
  identifyContact,
  listContactConsentEvents,
  listContacts,
  removeContact,
  sendReconfirmationEmail,
  unsubscribeContactFromList,
  updateContact,
  updateSubscriptionConsent,
} from "@repo/core";
import { SendFailed } from "@repo/domain";
import type {
  ApiKeyScope,
  ContactPage,
  ContactTimelineCategory,
} from "@repo/domain";
import { DateTime, Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
  requireListScopes,
  requireTagScopes,
} from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

const CONTACT_TAG_WRITE_SCOPE = {
  anyOf: ["contacts:write", "tags:write"],
} as const;

const requireTimelineScopes = (kind: ContactTimelineCategory | undefined) => {
  if (kind === "consent") {
    return [] satisfies readonly ApiKeyScope[];
  }

  if (kind === "events") {
    return ["events:read"] satisfies readonly ApiKeyScope[];
  }

  if (kind === "sends" || kind === "engagement") {
    return ["transactional:read"] satisfies readonly ApiKeyScope[];
  }

  return ["events:read", "transactional:read"] satisfies readonly ApiKeyScope[];
};

type AllJsonKeys<T> = T extends DateTime.Utc
  ? string
  : T extends readonly (infer U)[]
    ? readonly AllJsonKeys<U>[]
    : T extends object
      ? { readonly [K in keyof T]-?: AllJsonKeys<T[K]> }
      : T;

type EncodedContactPage = AllJsonKeys<typeof ContactPage.Encoded>;

type EncodedContact = EncodedContactPage["contacts"][number];

type EncodedEngagement = EncodedContact["engagement"];

type EncodedSubscription = EncodedContact["subscriptions"][number];

type EncodedSuppression = NonNullable<EncodedContact["suppression"]>;

type EncodedTag = EncodedContact["tags"][number];

const optionalIso = (value: DateTime.Utc | null) =>
  value === null ? null : DateTime.formatIso(value);

/**
 * Direct JSON encoder for `ContactPage` matching `Schema.fromJsonString(ContactPage)`
 * byte-for-byte without per-field Effect Schema AST interpretation on the hot
 * `GET /contacts` list path. Every object literal is exhaustively checked against
 * `AllKeys<Encoded*>` so adding any required or optional field to `ContactPage` or
 * its nested domain schemas fails type-checking until mapped here.
 */
export const encodeContactPageJson = (page: ContactPage) => {
  const encodedContacts = page.contacts.map(
    (contact) =>
      ({
        addressFlags: contact.addressFlags,
        addressVerificationStatus: contact.addressVerificationStatus,
        addressVerifiedAt: optionalIso(contact.addressVerifiedAt),
        clickProfilingAllowed: contact.clickProfilingAllowed,
        createdAt: DateTime.formatIso(contact.createdAt),
        email: contact.email,
        emailFrequency: contact.emailFrequency,
        engagement: {
          bounced: contact.engagement.bounced,
          clicked: contact.engagement.clicked,
          complained: contact.engagement.complained,
          humanClicked: contact.engagement.humanClicked,
          humanOpened: contact.engagement.humanOpened,
          lastClickedAt: optionalIso(contact.engagement.lastClickedAt),
          lastHumanClickedAt: optionalIso(
            contact.engagement.lastHumanClickedAt
          ),
          lastHumanOpenedAt: optionalIso(contact.engagement.lastHumanOpenedAt),
          lastOpenedAt: optionalIso(contact.engagement.lastOpenedAt),
          lastSentAt: optionalIso(contact.engagement.lastSentAt),
          opened: contact.engagement.opened,
          sent: contact.engagement.sent,
          unsubscribed: contact.engagement.unsubscribed,
        } satisfies EncodedEngagement,
        fields: contact.fields,
        id: contact.id,
        locale: contact.locale,
        openPixelAllowed: contact.openPixelAllowed,
        optedOutAt: optionalIso(contact.optedOutAt),
        snoozedUntil: optionalIso(contact.snoozedUntil),
        subscriptions: contact.subscriptions.map(
          (subscription) =>
            ({
              consentExpiresAt: optionalIso(subscription.consentExpiresAt),
              consentSource: subscription.consentSource,
              consentedAt: optionalIso(subscription.consentedAt),
              createdAt: DateTime.formatIso(subscription.createdAt),
              legalBasis: subscription.legalBasis,
              listId: subscription.listId,
              listName: subscription.listName,
              status: subscription.status,
              updatedAt: DateTime.formatIso(subscription.updatedAt),
            }) satisfies EncodedSubscription
        ),
        suppression:
          contact.suppression === null
            ? null
            : ({
                createdAt: DateTime.formatIso(contact.suppression.createdAt),
                id: contact.suppression.id,
                reason: contact.suppression.reason,
              } satisfies EncodedSuppression),
        tags: contact.tags.map(
          (tag) =>
            ({
              id: tag.id,
              name: tag.name,
            }) satisfies EncodedTag
        ),
      }) satisfies EncodedContact
  );

  const payload: Omit<EncodedContactPage, "totalCapped"> & {
    readonly totalCapped?: boolean;
  } =
    page.totalCapped === undefined
      ? ({
          contacts: encodedContacts,
          next: page.next,
          previous: page.previous,
          start: page.start,
          total: page.total,
        } satisfies Omit<EncodedContactPage, "totalCapped">)
      : ({
          contacts: encodedContacts,
          next: page.next,
          previous: page.previous,
          start: page.start,
          total: page.total,
          totalCapped: page.totalCapped,
        } satisfies EncodedContactPage);

  return JSON.stringify(payload);
};

/** An Organization's Contacts, for its members or scoped API keys (ADR 0007). */
export const ContactsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "contacts",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listContacts(query).pipe(
          Effect.map((page) =>
            HttpServerResponse.text(encodeContactPageJson(page), {
              contentType: "application/json",
            })
          ),
          authorizeOrganization(params.organizationId, {
            extraScopes: [
              ...requireListScopes("read", query),
              ...requireTagScopes("read", query),
            ],
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("export", ({ params, query }) =>
        exportContacts(query).pipe(
          Effect.map((body) =>
            HttpApiSchema.withHeaders({
              body,
              headers: {
                "cache-control": "no-store",
                "content-disposition": 'attachment; filename="contacts.csv"',
              },
            })
          ),
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) => {
        const consentManagerRef =
          payload.consentManagerId !== undefined &&
          payload.externalRef !== undefined
            ? {
                consentManagerId: payload.consentManagerId,
                externalRef: payload.externalRef,
              }
            : null;

        return createContact(
          payload.email,
          payload.listIds ?? [],
          payload.fields ?? {},
          {
            clickProfilingAllowed: payload.clickProfilingAllowed,
            consentExpiresAt: payload.consentExpiresAt,
            consentManagerRef,
            legalBasis: payload.legalBasis,
            locale: payload.locale,
            openPixelAllowed: payload.openPixelAllowed,
            testContact: payload.testContact,
          }
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            extraScopes: requireListScopes("write", payload),
            role: "member",
            scope: "contacts:write",
          })
        );
      })
      .handle("get", ({ params }) =>
        getContact(params.contactId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("consentEvents", ({ params }) =>
        listContactConsentEvents(params.contactId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("timeline", ({ params, query }) =>
        getContactTimeline(params.contactId, query).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: requireTimelineScopes(query.kind),
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("identify", ({ params, payload }) => {
        const consentManagerRef =
          payload.consentManagerId !== undefined &&
          payload.externalRef !== undefined
            ? {
                consentManagerId: payload.consentManagerId,
                externalRef: payload.externalRef,
              }
            : null;

        return identifyContact({
          consentExpiresAt: payload.consentExpiresAt,
          consentManagerRef,
          email: payload.email,
          legalBasis: payload.legalBasis,
          listIds: payload.listIds,
          traits: payload.traits,
          userId: payload.userId,
        }).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            extraScopes: requireListScopes("write", payload),
            role: "member",
            scope: "contacts:write",
          })
        );
      })
      .handle("exportContact", ({ params }) =>
        exportContactData(params.contactId).pipe(
          Effect.map((body) =>
            HttpApiSchema.withHeaders({
              body,
              headers: {
                "cache-control": "no-store",
                "content-disposition": `attachment; filename="contact-${params.contactId}.json"`,
              },
            })
          ),
          authorizeOrganization(params.organizationId, {
            extraScopes: ["events:read"],
            role: "member",
            scope: "contacts:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateContact(params.contactId, {
          clickProfilingAllowed: payload.clickProfilingAllowed,
          email: payload.email,
          emailFrequency: payload.emailFrequency,
          fields: payload.fields,
          locale: payload.locale,
          openPixelAllowed: payload.openPixelAllowed,
          snoozedUntil: payload.snoozedUntil,
        }).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("updateSubscriptionConsent", ({ params, payload }) =>
        updateSubscriptionConsent(params.contactId, params.listId, {
          consentExpiresAt: payload.consentExpiresAt,
          legalBasis: payload.legalBasis,
        }).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("sendReconfirmation", ({ params }) =>
        sendReconfirmationEmail(params.contactId, params.listId, {
          onRateLimit: attachRateLimitHeaders,
        }).pipe(
          Effect.catchTags({
            CredentialsUnreadable: () =>
              Effect.fail(
                new SendFailed({
                  detail:
                    "Could not read the provider connection credentials for this organization.",
                  reason: "auth",
                })
              ),
            ProviderConnectionNotFound: () =>
              Effect.fail(
                new SendFailed({
                  detail:
                    "The provider connection configured for this list no longer exists.",
                  reason: "unavailable",
                })
              ),
            SendBounced: (error) =>
              Effect.fail(
                new SendFailed({
                  detail: error.failed.detail,
                  reason: "rejected",
                })
              ),
            SendDeferred: (error) =>
              Effect.fail(
                new SendFailed({
                  detail: error.failed.detail,
                  reason: error.failed.reason,
                })
              ),
          }),
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("unsubscribe", ({ params }) =>
        unsubscribeContactFromList(params.contactId, params.listId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        removeContact(params.contactId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "contacts:write",
          })
        )
      )
      .handle("addTag", ({ params }) =>
        attachTagToContact(params.contactId, params.tagId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: CONTACT_TAG_WRITE_SCOPE,
          })
        )
      )
      .handle("removeTag", ({ params }) =>
        detachTagFromContact(params.contactId, params.tagId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: CONTACT_TAG_WRITE_SCOPE,
          })
        )
      )
      .handle("attachTags", ({ params, payload }) =>
        attachTagsBulk(payload.contactIds, payload.tagIds).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: CONTACT_TAG_WRITE_SCOPE,
          })
        )
      )
      .handle("detachTags", ({ params, payload }) =>
        detachTagsBulk(payload.contactIds, payload.tagIds).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: CONTACT_TAG_WRITE_SCOPE,
          })
        )
      )
);
