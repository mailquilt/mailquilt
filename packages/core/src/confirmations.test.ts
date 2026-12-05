import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  SesConnection,
  SmtpConnection,
} from "@repo/domain";
import type { ProviderConnectionId } from "@repo/domain";
import { DateTime, Effect, Fiber, Layer, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { CloudflareEmailProvider } from "./cloudflare-email-provider.ts";
import { Confirmations, sendConfirmationEmail } from "./confirmations.ts";
import type { PendingConfirmation } from "./confirmations.ts";
import { ProviderConnections } from "./provider-connections.ts";
import type { OutgoingEmail } from "./provider-port.ts";
import type { ProviderConnectionWithCredentials } from "./provider.ts";
import { PublicPagesUrl } from "./public-pages-url.ts";
import { SendConfirmationEmail } from "./send-confirmation-email.ts";
import { SesProvider } from "./ses-provider.ts";
import { SignedTokens } from "./signed-tokens.ts";
import { SmtpProvider } from "./smtp-provider.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const CONN_A = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CONN_B = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
);

const CREATED_AT = DateTime.makeUnsafe("2026-11-27T10:00:00Z");

const MESSAGE = new SendConfirmationEmail({
  contactId: CONTACT_ID,
  listId: LIST_ID,
  organizationId: ORG_ID,
});

const pendingWith = (providerConnectionId: ProviderConnectionId | null) =>
  ({
    body: "Please confirm your subscription.",
    buttonLabel: "Confirm",
    email: "ada@example.com",
    listName: "Newsletter",
    organizationName: "Acme",
    postalAddress: "123 Main St",
    providerConnectionId,
    subject: "Confirm your subscription",
  }) satisfies PendingConfirmation;

const smtpConnection = (
  id: ProviderConnectionId,
  fromEmail: string,
  emailsPerMinute: number | null
) =>
  ({
    connection: new SmtpConnection({
      createdAt: CREATED_AT,
      defaultForCampaigns: true,
      emailsPerMinute,
      from: { email: fromEmail, name: "Acme" },
      id,
      name: `SMTP ${id}`,
      provider: "smtp",
      signsIn: true,
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
    }),
    credentials: Option.some({
      password: Redacted.make(`pass-${id}`),
      username: Redacted.make(`user-${id}`),
    }),
    provider: "smtp",
  }) satisfies ProviderConnectionWithCredentials;

const sesConnection = (id: ProviderConnectionId) =>
  ({
    connection: new SesConnection({
      createdAt: CREATED_AT,
      defaultForCampaigns: true,
      emailsPerMinute: null,
      from: { email: "ses@acme.example", name: "Acme" },
      id,
      name: "SES",
      provider: "ses",
      ses: { region: "eu-west-1" },
    }),
    credentials: {
      accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
      secretAccessKey: Redacted.make(
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
      ),
    },
    provider: "ses",
  }) satisfies ProviderConnectionWithCredentials;

const unused = () => {
  throw new Error("Unexpected call in test");
};

const unusedEffect = Effect.die(new Error("Unexpected effect in test"));

const baseLayers = Layer.mergeAll(
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: false,
  }),
  Layer.succeed(SignedTokens, {
    sign: () => Effect.succeed("signed-token"),
    verify: unused,
  }),
  Layer.succeed(CloudflareEmailProvider, { send: unused })
);

describe(sendConfirmationEmail, () => {
  it.effect(
    "reloads the freshly re-read providerConnectionId after waiting for a send slot",
    () =>
      Effect.gen(function* reloadsChangedConnection() {
        const sent: {
          readonly hostUser: string;
          readonly email: OutgoingEmail;
        }[] = [];

        let pendingReads = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () =>
            Effect.sync(() => {
              pendingReads += 1;

              return Option.some(
                pendingWith(pendingReads === 1 ? CONN_A : CONN_B)
              );
            }),
        });

        const connections = new Map<
          ProviderConnectionId,
          ProviderConnectionWithCredentials
        >([
          [CONN_A, smtpConnection(CONN_A, "old@acme.example", 60)],
          [CONN_B, smtpConnection(CONN_B, "new@acme.example", 60)],
        ]);

        const connectionsLayer = Layer.succeed(ProviderConnections, {
          all: unusedEffect,
          create: unused,
          makeCampaignDefault: unused,
          remove: unused,
          takeSendSlot: (_id, _interval, now) =>
            Effect.succeed(Option.some(DateTime.add(now, { seconds: 5 }))),
          update: unused,
          withCredentials: (id) => {
            const found = connections.get(id);

            return found === undefined
              ? Effect.fail(new ProviderConnectionNotFound())
              : Effect.succeed(found);
          },
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: (settings, email) =>
            Effect.sync(() => {
              const user = settings.credentials.pipe(
                Option.map(({ username }) => Redacted.value(username)),
                Option.getOrElse(() => "")
              );

              sent.push({ email, hostUser: user });

              return { messageId: "msg-1" };
            }),
        });

        const sesLayer = Layer.succeed(SesProvider, {
          maxSendRate: unused,
          send: unused,
        });

        const fiber = yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("6 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(pendingReads, 2);
        assert.lengthOf(sent, 1);
        assert.strictEqual(sent[0]?.email.from.email, "new@acme.example");
        assert.strictEqual(sent[0]?.hostUser, `user-${CONN_B}`);
      })
  );

  it.effect(
    "skips sending cleanly if the provider connection is cleared during the rate-limit wait",
    () =>
      Effect.gen(function* skipsWhenCleared() {
        let sentCount = 0;
        let pendingReads = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () =>
            Effect.sync(() => {
              pendingReads += 1;

              return Option.some(
                pendingWith(pendingReads === 1 ? CONN_A : null)
              );
            }),
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
          all: unusedEffect,
          create: unused,
          makeCampaignDefault: unused,
          remove: unused,
          takeSendSlot: (_id, _interval, now) =>
            Effect.succeed(Option.some(DateTime.add(now, { seconds: 5 }))),
          update: unused,
          withCredentials: () =>
            Effect.succeed(smtpConnection(CONN_A, "old@acme.example", 60)),
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: () =>
            Effect.sync(() => {
              sentCount += 1;

              return { messageId: "msg-1" };
            }),
        });

        const sesLayer = Layer.succeed(SesProvider, {
          maxSendRate: unused,
          send: unused,
        });

        const fiber = yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("6 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(pendingReads, 2);
        assert.strictEqual(sentCount, 0);
      })
  );

  it.effect(
    "rechecks pendingFor after an external SES maxSendRate lookup even without waiting for a slot",
    () =>
      Effect.gen(function* rechecksAfterSesRateLookup() {
        let sentCount = 0;
        let pendingReads = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () =>
            Effect.sync(() => {
              pendingReads += 1;

              return pendingReads === 1
                ? Option.some(pendingWith(CONN_A))
                : Option.none();
            }),
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
          all: unusedEffect,
          create: unused,
          makeCampaignDefault: unused,
          remove: unused,
          takeSendSlot: (_id, _interval, now) =>
            Effect.succeed(Option.some(now)),
          update: unused,
          withCredentials: () => Effect.succeed(sesConnection(CONN_A)),
        });

        const sesLayer = Layer.succeed(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.some(14)),
          send: () =>
            Effect.sync(() => {
              sentCount += 1;

              return { messageId: "ses-1" };
            }),
        });

        const smtpLayer = Layer.succeed(SmtpProvider, { send: unused });

        yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer
            )
          )
        );

        assert.strictEqual(pendingReads, 2);
        assert.strictEqual(sentCount, 0);
      })
  );
});
