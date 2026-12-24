import { Context } from "effect";
import type { Option } from "effect";

/**
 * Optional physical postal address included in the footer of hosted
 * onboarding lifecycle emails (`OPERATOR_POSTAL_ADDRESS`).
 */
export class OperatorPostalAddress extends Context.Service<
  OperatorPostalAddress,
  { readonly address: Option.Option<string> }
>()("@repo/core/OperatorPostalAddress") {}
