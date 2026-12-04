import { Context } from "effect";

/**
 * Where public pages (`/unsubscribe`, `/preferences`, `/confirm`,
 * `/subscribe/*`, `/abuse`, `/legal/*`) are served. On hosted installs this is
 * a separate cookieless origin (`PUBLIC_PAGES_URL`); on a single-domain
 * self-host it falls back to `APP_URL` (`separateDomain: false`).
 */
export class PublicPagesUrl extends Context.Service<
  PublicPagesUrl,
  {
    readonly origin: string;
    /** `true` when `PUBLIC_PAGES_URL` is a distinct origin from `APP_URL`. */
    readonly separateDomain: boolean;
  }
>()("@repo/core/PublicPagesUrl") {}
