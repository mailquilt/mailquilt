import { Schema } from "effect";

import { MAX_PASSWORD_LENGTH } from "./account.ts";

/** Current password submitted to refresh the signed-in session's recent sign-in window. */
export const ConfirmStepUpInput = Schema.Struct({
  password: Schema.Redacted(
    Schema.String.check(
      Schema.isNonEmpty({ message: "Enter your password." }),
      Schema.isMaxLength(MAX_PASSWORD_LENGTH, {
        message: `Use at most ${MAX_PASSWORD_LENGTH} characters.`,
      })
    )
  ),
});
