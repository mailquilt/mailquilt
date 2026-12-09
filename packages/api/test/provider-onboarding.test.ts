import { assert, layer } from "@effect/vitest";
import {
  CloudflareDnsOutbox,
  CloudflareEmailOutbox,
  DnsZone,
  SesOutbox,
  SmtpOutbox,
  txtRecord,
} from "@repo/core/testing";
import { SendFailed } from "@repo/domain";
import { Effect, Redacted } from "effect";
import { Dns, Host } from "effect/net";

import { ownOrganization } from "./accounts.ts";
import { TestApp } from "./harness.ts";
import { nextSnsMessageId, postSignedSns } from "./sns-helpers.ts";

const VALID_DKIM_KEY =
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7vbqajDw4o6gJy8isr3v7examplekey1234567890";

layer(TestApp, { timeout: 60_000 })(
  "Provider onboarding & DNS automation",
  (it) => {
    it.effect(
      "inspects SES, Cloudflare Email, and SMTP credentials without persisting them",
      () =>
        Effect.gen(function* inspectProviders() {
          const { client, params } = yield* ownOrganization;
          const sesOutbox = yield* SesOutbox;
          const cfOutbox = yield* CloudflareEmailOutbox;
          const smtpOutbox = yield* SmtpOutbox;

          yield* sesOutbox.setInspection({
            canListIdentities: true,
            identities: [
              {
                dkimSelectors: ["sel1", "sel2", "sel3"],
                dkimStatus: "SUCCESS",
                identity: "acme.example",
                mailFromDomain: "mail.acme.example",
                mailFromStatus: "SUCCESS",
                type: "DOMAIN",
                verified: true,
              },
            ],
            max24HourSend: 50_000,
            maxSendRate: 50,
            productionAccessEnabled: false,
            provider: "ses",
            sendingEnabled: true,
            sentLast24Hours: 12,
          });

          const sesResult = yield* client.providerConnections.inspect({
            params,
            payload: {
              credentials: {
                accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                secretAccessKey: Redacted.make(
                  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
                ),
              },
              provider: "ses",
              ses: { region: "eu-west-1" },
            },
          });

          assert.strictEqual(sesResult.provider, "ses");

          if (sesResult.provider === "ses") {
            assert.strictEqual(sesResult.productionAccessEnabled, false);
            assert.strictEqual(sesResult.maxSendRate, 50);
            assert.lengthOf(sesResult.identities, 1);
            assert.deepStrictEqual(sesResult.identities[0]?.dkimSelectors, [
              "sel1",
              "sel2",
              "sel3",
            ]);
          }

          const cfResult = yield* client.providerConnections.inspect({
            params,
            payload: {
              credentials: { apiToken: Redacted.make("cf-token-123") },
              provider: "cloudflare",
            },
          });

          assert.strictEqual(cfResult.provider, "cloudflare");

          if (cfResult.provider === "cloudflare") {
            assert.strictEqual(cfResult.sendingReady, true);
            assert.lengthOf(cfResult.accounts, 1);
          }

          const smtpResult = yield* client.providerConnections.inspect({
            params,
            payload: {
              provider: "smtp",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          });

          assert.deepStrictEqual(smtpResult, { ok: true, provider: "smtp" });

          yield* smtpOutbox.failNextVerify(
            new SendFailed({
              detail: "535 Authentication failed",
              reason: "auth",
            })
          );

          const verifyError = yield* client.providerConnections
            .inspect({
              params,
              payload: {
                provider: "smtp",
                smtp: {
                  host: "smtp.example.com",
                  port: 587,
                  security: "starttls",
                },
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(verifyError._tag, "SendFailed");

          assert.deepStrictEqual(
            yield* client.providerConnections.list({ params }),
            []
          );
          assert.isDefined(cfOutbox);
        })
    );

    it.effect(
      "confirms an SNS subscription for a guided SES setup session before the connection exists and preserves its reserved ID on save",
      () =>
        Effect.gen(function* guidedSesSetupSession() {
          const { client, params } = yield* ownOrganization;

          const session =
            yield* client.providerConnections.createSesSetupSession({
              params,
              payload: { domain: "stack.example", region: "eu-west-1" },
            });

          assert.strictEqual(session.authMode, "access-key");
          assert.strictEqual(session.snsConfirmedAt, null);
          assert.include(
            session.cloudFormationQuickCreateUrl,
            "eu-west-1.console.aws.amazon.com/cloudformation/home"
          );

          const hashQuery =
            session.cloudFormationQuickCreateUrl.split("?")[2] ?? "";

          const webhookUrl = new URLSearchParams(hashQuery).get(
            "param_WebhookUrl"
          );

          assert.isNotNull(webhookUrl);

          const status = yield* postSignedSns(webhookUrl ?? "", {
            Message:
              "You have chosen to subscribe to the topic arn:aws:sns:eu-west-1:123456789012:mailquilt-feedback.",
            MessageId: nextSnsMessageId(),
            SubscribeURL:
              "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=setup-token",
            Timestamp: new Date().toISOString(),
            Token: "setup-token",
            Type: "SubscriptionConfirmation",
          });

          assert.strictEqual(status, 200);

          const polled = yield* client.providerConnections.getSesSetupSession({
            params: { ...params, setupSessionId: session.id },
          });

          assert.isNotNull(polled.snsConfirmedAt);

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: {
                accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                secretAccessKey: Redacted.make(
                  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
                ),
              },
              from: { email: "news@stack.example", name: "CloudStack" },
              name: "SES Production",
              provider: "ses",
              ses: { region: "eu-west-1" },
              setupSessionId: session.id,
            },
          });

          assert.strictEqual(created.id, session.providerConnectionId);

          if (created.provider === "ses") {
            assert.strictEqual(
              created.ses.configurationSetName,
              session.configurationSetName
            );
          }

          const afterConsume = yield* client.providerConnections
            .getSesSetupSession({
              params: { ...params, setupSessionId: session.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(afterConsume._tag, "SesSetupSessionNotFound");

          const edited = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              from: { email: "hello@acme.example" },
              name: "SES Guided Renamed",
              provider: "ses",
              ses: {
                configurationSetName: "custom-feedback",
                region: "eu-west-1",
              },
            },
          });

          assert.strictEqual(edited.name, "SES Guided Renamed");

          const movedRegion = yield* client.providerConnections
            .update({
              params: { ...params, providerConnectionId: created.id },
              payload: {
                from: { email: "hello@acme.example" },
                name: "SES Moved",
                provider: "ses",
                ses: { region: "us-east-1" },
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(movedRegion._tag, "CredentialsRequired");
        })
    );

    it.effect(
      "updates a Sending Domain, detects DNS host, and previews/applies ephemeral Cloudflare DNS records without storing tokens",
      () =>
        Effect.gen(function* cloudflareDnsFlow() {
          const { client, params } = yield* ownOrganization;
          const zone = yield* DnsZone;
          const cfDnsOutbox = yield* CloudflareDnsOutbox;

          yield* client.providerConnections.create({
            params,
            payload: {
              credentials: {
                accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                secretAccessKey: Redacted.make(
                  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
                ),
              },
              from: { email: "hello@quiltco.example" },
              name: "SES",
              provider: "ses",
              ses: { region: "us-east-1" },
            },
          });

          const domain = yield* client.sendingDomains.create({
            params,
            payload: {
              dkimSelectors: ["old1"],
              domain: "quiltco.example",
            },
          });

          const updated = yield* client.sendingDomains.update({
            params: { ...params, sendingDomainId: domain.id },
            payload: {
              dkimSelectors: ["tok1", "tok2"],
              returnPath: "mail.quiltco.example",
            },
          });

          assert.deepStrictEqual(updated.dkimSelectors, ["tok1", "tok2"]);
          assert.strictEqual(updated.returnPath, "mail.quiltco.example");

          const tooLong = yield* client.sendingDomains
            .update({
              params: { ...params, sendingDomainId: domain.id },
              payload: {
                dkimSelectors: [
                  `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}`,
                ],
                returnPath: null,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(tooLong._tag, "SendingDomainNameTooLong");

          yield* zone.set("quiltco.example", [
            Dns.makeRecordUnsafe("NS", {
              host: Host.domainNameFromStringUnsafe("ada.ns.cloudflare.com."),
            }),
          ]);

          const checked = yield* client.sendingDomains.check({
            params: { ...params, sendingDomainId: domain.id },
          });

          assert.strictEqual(checked.check?.dnsHost, "cloudflare");
          assert.strictEqual(checked.check?.dnsZoneApex, "quiltco.example");

          const preview = yield* client.sendingDomains.publishCloudflareDns({
            params: { ...params, sendingDomainId: domain.id },
            payload: {
              apiToken: Redacted.make("cf-ephemeral-token"),
              mode: "preview",
            },
          });

          assert.strictEqual(preview.mode, "preview");
          assert.strictEqual(preview.zoneName, "quiltco.example");
          assert.isAbove(preview.actions.length, 0);
          assert.lengthOf(yield* cfDnsOutbox.created, 0);

          yield* zone.set("tok1._domainkey.quiltco.example", [
            txtRecord(`v=DKIM1; p=${VALID_DKIM_KEY}`),
          ]);
          yield* zone.set("tok2._domainkey.quiltco.example", [
            txtRecord(`v=DKIM1; p=${VALID_DKIM_KEY}`),
          ]);
          yield* zone.set("_dmarc.quiltco.example", [
            txtRecord("v=DMARC1; p=quarantine"),
          ]);

          const applied = yield* client.sendingDomains.publishCloudflareDns({
            params: { ...params, sendingDomainId: domain.id },
            payload: {
              apiToken: Redacted.make("cf-ephemeral-token"),
              mode: "apply",
            },
          });

          assert.strictEqual(applied.mode, "apply");

          if (applied.mode === "apply") {
            assert.strictEqual(applied.appliedCount, 5);
            assert.strictEqual(applied.domain.check?.status, "warning");
          }

          const writes = yield* cfDnsOutbox.created;
          assert.lengthOf(writes, 5);

          const events = yield* client.securityEvents.list({
            params,
            query: {},
          });

          assert.isTrue(
            events.events.some(
              (event) => event.kind === "sending_domain_dns_published"
            )
          );
        })
    );
  }
);
