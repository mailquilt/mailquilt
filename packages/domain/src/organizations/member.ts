import { Schema } from "effect";

import { EmailAddress, PersonName } from "../account/account.ts";
import { MemberIdSchema } from "../ids.ts";
import { RoleSchema } from "./organization.ts";

/** One person's membership in an Organization. */
export class Member extends Schema.Class<Member>("Member")({
  id: MemberIdSchema,
  name: Schema.NullOr(PersonName),
  email: EmailAddress,
  role: RoleSchema,
  createdAt: Schema.DateTimeUtc,
}) {}
