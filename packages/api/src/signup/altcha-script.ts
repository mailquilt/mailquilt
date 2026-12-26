import { SIGNUP_ALTCHA_SCRIPT } from "@repo/core";

import { precompressText } from "../public-pages/precompressed.ts";

/** Precompressed immutable static JS asset for `SIGNUP_ALTCHA_SCRIPT`. */
export const SIGNUP_ALTCHA_SCRIPT_ASSET = precompressText(
  SIGNUP_ALTCHA_SCRIPT,
  "text/javascript; charset=utf-8"
);

export { SIGNUP_ALTCHA_SCRIPT_PATH } from "@repo/core";
