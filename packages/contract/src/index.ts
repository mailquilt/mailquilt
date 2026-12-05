export { MailquiltApi } from "./api.ts";

export { mailquiltOpenApiDocument } from "./openapi.ts";

/** Header carrying a Cloudflare Turnstile token for hosted JSON auth requests. */
export const TURNSTILE_TOKEN_HEADER = "x-turnstile-token";
