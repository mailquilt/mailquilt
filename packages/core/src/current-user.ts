import type { UserId } from "@repo/domain";
import { Context } from "effect";
import type { DateTime, Option } from "effect";

/** The signed-in person making this request. */
export class CurrentUser extends Context.Service<
  CurrentUser,
  {
    readonly id: UserId;
    readonly email: string;
    readonly signedInAt: DateTime.Utc;
    readonly ipAddress: Option.Option<string>;
  }
>()("@repo/core/CurrentUser") {}
