export { MailquiltApi } from "./api.ts";

export { mailquiltOpenApiDocument } from "./openapi.ts";

/** Canonical header carrying a captcha token (Turnstile or hCaptcha) for hosted JSON auth requests. */
export const CAPTCHA_TOKEN_HEADER = "x-captcha-token";

/** Legacy header carrying a Cloudflare Turnstile token for hosted JSON auth requests. */
export const TURNSTILE_TOKEN_HEADER = "x-turnstile-token";
