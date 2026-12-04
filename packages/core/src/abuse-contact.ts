import { Context } from "effect";
import type { Option } from "effect";

/**
 * Optional contact email address shown on the `/abuse` page for reporting
 * unwanted or abusive email (`ABUSE_EMAIL`).
 */
export class AbuseContact extends Context.Service<
  AbuseContact,
  { readonly email: Option.Option<string> }
>()("@repo/core/AbuseContact") {}
