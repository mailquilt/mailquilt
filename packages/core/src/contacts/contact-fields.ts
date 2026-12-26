import type {
  ContactField,
  ContactFieldAlreadyExists,
  ContactFieldId,
  ContactFieldLimitReached,
  ContactFieldNotFound,
  ContactFieldType,
} from "@repo/domain";
import { Context, Effect, Option } from "effect";

import { SignupPageCache } from "../lists/signup-page-cache.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Input for creating a new Contact custom field definition. */
export interface NewContactField {
  readonly key: string;
  readonly name: string;
  readonly type: ContactFieldType;
}

/** Port: the Contact custom field definitions of the Organization a request acts in. */
export class ContactFields extends Context.Service<
  ContactFields,
  {
    readonly create: (
      field: NewContactField
    ) => Effect.Effect<
      ContactField,
      ContactFieldAlreadyExists | ContactFieldLimitReached,
      CurrentOrganization
    >;
    readonly list: () => Effect.Effect<
      readonly ContactField[],
      never,
      CurrentOrganization
    >;
    readonly get: (
      id: ContactFieldId
    ) => Effect.Effect<ContactField, ContactFieldNotFound, CurrentOrganization>;
    readonly update: (
      id: ContactFieldId,
      name: string
    ) => Effect.Effect<ContactField, ContactFieldNotFound, CurrentOrganization>;
    readonly remove: (
      id: ContactFieldId
    ) => Effect.Effect<void, ContactFieldNotFound, CurrentOrganization>;
  }
>()("@repo/core/ContactFields") {}

/** Lists the Organization's Contact custom field definitions, oldest first. */
export const listContactFields = Effect.gen(
  function* listOrganizationContactFields() {
    const contactFields = yield* ContactFields;

    return yield* contactFields.list();
  }
);

/** Creates a typed Contact custom field definition in the Organization. */
export const createContactField = (field: NewContactField) =>
  Effect.gen(function* createOrganizationContactField() {
    const contactFields = yield* ContactFields;
    const organizationId = yield* currentOrganizationId;
    const created = yield* contactFields.create(field);

    yield* captureTelemetry({
      event: "contact_field_created",
      organizationId,
      properties: { field_type: created.type },
    });

    return created;
  });

/** Returns one Contact custom field definition in the Organization. */
export const getContactField = (id: ContactFieldId) =>
  Effect.gen(function* getOrganizationContactField() {
    const contactFields = yield* ContactFields;

    return yield* contactFields.get(id);
  });

/** Renames a Contact custom field definition in the Organization. */
export const updateContactField = (id: ContactFieldId, name: string) =>
  Effect.gen(function* updateOrganizationContactField() {
    const contactFields = yield* ContactFields;
    const organizationId = yield* currentOrganizationId;
    const updated = yield* contactFields.update(id, name);
    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }

    return updated;
  });

/** Deletes a Contact custom field definition and all stored values for it. */
export const removeContactField = (id: ContactFieldId) =>
  Effect.gen(function* removeOrganizationContactField() {
    const contactFields = yield* ContactFields;
    const organizationId = yield* currentOrganizationId;

    yield* contactFields.remove(id);

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }
  });
