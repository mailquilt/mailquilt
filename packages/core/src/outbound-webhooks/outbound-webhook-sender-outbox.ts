import {
  OutboundWebhookUrlBlocked,
  parseOutboundWebhookUrl,
} from "@repo/domain";
import { Context, Effect, Layer } from "effect";

import { OutboundWebhookSender } from "./outbound-webhooks.ts";
import type {
  OutboundWebhookSendOutcome,
  OutboundWebhookSendRequest,
} from "./outbound-webhooks.ts";

/** In-memory recorder and response scripter for `OutboundWebhookSender` in tests. */
export class OutboundWebhookSenderOutbox extends Context.Service<
  OutboundWebhookSenderOutbox,
  {
    readonly clear: Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly OutboundWebhookSendRequest[]>;
    readonly setBlockedHosts: (hosts: readonly string[]) => Effect.Effect<void>;
    readonly setNextOutcomes: (
      outcomes: readonly OutboundWebhookSendOutcome[]
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/OutboundWebhookSenderOutbox") {}

const DEFAULT_BLOCKED_HOSTS = new Set([
  "127.0.0.1",
  "localhost",
  "169.254.169.254",
  "10.0.0.1",
  "192.168.1.1",
  "::1",
]);

/** Recording fake `OutboundWebhookSender` for API and unit tests. */
export const RecordingOutboundWebhookSenderLive = Layer.effectContext(
  Effect.sync(() => {
    const sent: OutboundWebhookSendRequest[] = [];
    const nextOutcomes: OutboundWebhookSendOutcome[] = [];
    let blockedHosts = new Set(DEFAULT_BLOCKED_HOSTS);

    const outbox: OutboundWebhookSenderOutbox["Service"] = {
      clear: Effect.sync(() => {
        sent.length = 0;
        nextOutcomes.length = 0;
        blockedHosts = new Set(DEFAULT_BLOCKED_HOSTS);
      }),
      requests: Effect.sync(() => [...sent]),
      setBlockedHosts: (hosts) =>
        Effect.sync(() => {
          blockedHosts = new Set(hosts.map((host) => host.toLowerCase()));
        }),
      setNextOutcomes: (outcomes) =>
        Effect.sync(() => {
          nextOutcomes.length = 0;
          nextOutcomes.push(...outcomes);
        }),
    };

    const sender: OutboundWebhookSender["Service"] = {
      send: (request) =>
        Effect.sync(() => {
          const parsed = parseOutboundWebhookUrl(request.url);

          if (
            parsed === null ||
            blockedHosts.has(parsed.hostname.toLowerCase())
          ) {
            return {
              errorMessage: "Webhook host was refused by the outbound guard.",
              httpStatus: null,
              ok: false,
              responseSnippet: null,
            } satisfies OutboundWebhookSendOutcome;
          }

          sent.push(request);

          const scripted = nextOutcomes.shift();

          if (scripted !== undefined) {
            return scripted;
          }

          return {
            httpStatus: 200,
            ok: true,
            responseSnippet: '{"ok":true}',
          } satisfies OutboundWebhookSendOutcome;
        }),
      validateUrl: (url) =>
        Effect.gen(function* validate() {
          const parsed = parseOutboundWebhookUrl(url);

          if (parsed === null) {
            return yield* new OutboundWebhookUrlBlocked({
              detail:
                "Enter a valid https:// URL without embedded credentials.",
            });
          }

          if (blockedHosts.has(parsed.hostname.toLowerCase())) {
            return yield* new OutboundWebhookUrlBlocked({
              detail:
                "That webhook host resolves to a private, loopback, or restricted network address.",
            });
          }
        }),
    };

    return Context.make(OutboundWebhookSender, sender).pipe(
      Context.add(OutboundWebhookSenderOutbox, outbox)
    );
  })
);
