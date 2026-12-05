import { MailquiltApi } from "@repo/contract";
import { checkHealth } from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

/**
 * Ports are request requirements provided via `HttpRouter.provideRequest`
 * (ADR 0003).
 */
export const SystemHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "system",
  (handlers) => handlers.handle("health", () => checkHealth)
);
