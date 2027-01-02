import { createVerify, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import {
  DomainConnectStateInvalid,
  DomainConnectUnavailable,
  DomainName,
  Organization,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  SesConnection,
  UserIdSchema,
} from "@repo/domain";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
} from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { TrackingDomainConfig } from "../delivery/tracking-domain-config.ts";
import { PublicUrl } from "../instance/instance-config.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { SecurityEvents } from "../organizations/security-events.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { signedTokensLayer } from "../security/signed-tokens.ts";
import {
  cnameRecord,
  DnsZone,
  makeScriptedDns,
  nsRecord,
  txtRecord,
} from "../sending-domains/scripted-dns.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import {
  DomainConnectConfig,
  DomainConnectConfigFromEnv,
  domainConnectConfigLayer,
} from "./domain-connect-config.ts";
import {
  DomainConnectOutbox,
  RecordingDomainConnectLive,
} from "./domain-connect-outbox.ts";
import {
  buildSignedDomainConnectUrl,
  completeSendingDomainConnect,
  completeTrackingDomainConnect,
  getSendingDomainConnect,
  getTrackingDomainConnect,
  relativeHostLabel,
  startSendingDomainConnect,
  startTrackingDomainConnect,
  validateDomainConnectSyncUxUrl,
  validateDomainConnectUrlApi,
} from "./domain-connect.ts";
import { ProviderConnections } from "./provider-connections.ts";

const { privateKey: RSA_PRIVATE_PEM, publicKey: RSA_PUBLIC_PEM } =
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });

const { privateKey: EC_PRIVATE_PEM } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});

const SIGNING_CONFIG = {
  keyLabel: "_dckey",
  privateKeyPem: Redacted.make(RSA_PRIVATE_PEM),
  providerId: "mailquilt.com",
} as const;

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const OTHER_USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02r");
const DOMAIN_ID = SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const ENCRYPTION_KEYS = Redacted.make(
  `1:${Base64.encode(new Uint8Array(32).fill(5))}`
);

const NOW = DateTime.makeUnsafe("2026-04-01T12:00:00.000Z");

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

const makeOrg = (trackingDomain: string | null) =>
  new Organization({
    brandKit: null,
    id: ORG_ID,
    grievanceOfficerContact: null,
    legalFooter: null,
    privacyNoticeUrl: null,
    name: "Fernhill Coffee",
    onboardingGoal: null,
    ownBillingAccount: true,
    requireTwoFactor: false,
    trackingPrivacyProfile: "standard",
    postalAddress: "412 Cedar Lane, Portland, OR",
    preferenceCenterShowBrandLogo: true,
    preferenceCenterShowFrequency: true,
    publicArchiveDescription: null,
    publicArchiveEnabled: false,
    publicArchiveSlug: null,
    publicArchiveTitle: null,
    publicPagesDomain: null,
    publicPagesDomainLastCheck: null,
    publicPagesDomainVerifiedAt: null,
    recipientLocale: "en",
    role: "owner",
    snoozePresetsDays: [7, 30, 60],
    suspendedAt: null,
    suspendedReason: null,
    trackingDomain:
      trackingDomain === null ? null : DomainName.make(trackingDomain),
    trackingDomainLastCheck: null,
    trackingDomainVerifiedAt: null,
    transactionalBodyRetentionDays: 30,
  });

const makeSendingDomain = (
  overrides?: Partial<ConstructorParameters<typeof SendingDomain>[0]>
) =>
  new SendingDomain({
    check: null,
    createdAt: NOW,
    dkimSelectors: ["mq1", "mq2", "mq3"],
    domain: DomainName.make("mail.fernhillcoffee.com"),
    id: DOMAIN_ID,
    returnPath: DomainName.make("bounces.mail.fernhillcoffee.com"),
    ...overrides,
  });

const makeTestLayer = (options?: {
  readonly domain?: SendingDomain;
  readonly organizationId?: typeof ORG_ID;
  readonly signing?: Option.Option<typeof SIGNING_CONFIG>;
  readonly trackingDomain?: string | null;
  readonly userId?: typeof USER_ID;
}) => {
  const orgId = options?.organizationId ?? ORG_ID;
  const userId = options?.userId ?? USER_ID;

  const initialOrg = makeOrg(
    options?.trackingDomain === undefined
      ? "track.fernhillcoffee.com"
      : options.trackingDomain
  );

  const initialDomain = options?.domain ?? makeSendingDomain();

  const orgRefLayer = Layer.effect(
    Organizations,
    Effect.gen(function* makeOrgs() {
      const orgRef = yield* Ref.make(initialOrg);

      return {
        addressCheckSettings: Effect.die("unused"),
        create: () => Effect.die("unused"),
        current: Ref.get(orgRef),
        isSuspended: Effect.succeed(false),
        isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
        listAll: Effect.succeed([]),
        listFor: () => Effect.succeed([]),
        ownerAlertTargetsForUser: () => Effect.succeed([]),
        ownerEmails: Effect.succeed({
          organizationName: "Fernhill Coffee",
          ownerEmails: ["maya@fernhillcoffee.com"],
        }),
        remove: Effect.die("unused"),
        roleOf: () => Effect.succeed(Option.some("owner" as const)),
        saveTrackingDomainCheck: (_domain, check) =>
          Ref.updateAndGet(
            orgRef,
            (current) =>
              new Organization({
                ...current,
                trackingDomainLastCheck: check,
                trackingDomainVerifiedAt:
                  check.status === "verified" ? check.checkedAt : null,
              })
          ),
        sidebarCounts: Effect.die("unused"),
        suspend: () => Effect.die("unused"),
        trackingDomain: Ref.get(orgRef).pipe(
          Effect.map((org) =>
            Option.some({
              domain: org.trackingDomain,
              verifiedAt: org.trackingDomainVerifiedAt,
            })
          )
        ),
        unsuspend: () => Effect.die("unused"),
        updateAddressCheckSettings: () => Effect.die("unused"),
        updateBrandKit: () => Effect.die("unused"),
        updateName: () => Effect.die("unused"),
        updateOnboardingGoal: () => Effect.die("unused"),
        updatePostalAddress: () => Effect.die("unused"),
        updatePublicArchiveSettings: () => Effect.die("unused"),
        updateRecipientSettings: () => Effect.die("unused"),
        updateTrackingDomain: () => Effect.die("unused"),
        updateTransactionalSettings: () => Effect.die("unused"),
      };
    })
  );

  const domainsLayer = Layer.effect(
    SendingDomains,
    Effect.gen(function* makeDomains() {
      const domainRef = yield* Ref.make(initialDomain);

      return {
        create: () => Effect.die("unused"),
        find: () => Ref.get(domainRef).pipe(Effect.map(Option.some)),
        get: (id) =>
          Effect.gen(function* getDomain() {
            const current = yield* Ref.get(domainRef);

            if (current.id !== id) {
              return yield* Effect.die(new Error("Unexpected domain id"));
            }

            return current;
          }),
        list: () => Ref.get(domainRef).pipe(Effect.map((domain) => [domain])),
        remove: () => Effect.die("unused"),
        saveCheck: (_id, check) =>
          Ref.updateAndGet(
            domainRef,
            (current) =>
              new SendingDomain({
                ...current,
                check,
              })
          ),
        update: () => Effect.die("unused"),
      };
    })
  );

  const connectionsLayer = Layer.succeed(ProviderConnections, {
    all: Effect.succeed([
      new SesConnection({
        createdAt: NOW,
        defaultForCampaigns: true,
        defaultForTransactional: true,
        emailsPerMinute: 600,
        from: { email: "hello@mail.fernhillcoffee.com", name: "Fernhill" },
        id: CONNECTION_ID,
        name: "SES (us-east-1)",
        provider: "ses",
        ses: {
          authMode: "access-key",
          bouncePreflight: null,
          configurationSetName: null,
          enforcementStatus: null,
          healthCheckedAt: null,
          productionAccessEnabled: null,
          region: "us-east-1",
          roleArn: null,
          sendingEnabled: null,
          snsConfirmedAt: null,
          tenantName: null,
          tenantStatus: null,
          tenantStatusCause: null,
          tenantStatusOrigin: null,
          tenantStatusUpdatedAt: null,
        },
      }),
    ]),
    create: () => Effect.die("unused"),
    defaultForTransactional: Effect.succeed(Option.none()),
    existsSesConnection: () => Effect.succeed(true),
    get: () => Effect.die("unused"),
    makeCampaignDefault: () => Effect.die("unused"),
    makeTransactionalDefault: () => Effect.die("unused"),
    markSesSnsConfirmed: () => Effect.void,
    remove: () => Effect.die("unused"),
    removeSmtpWebhookSecret: () => Effect.die("unused"),
    saveSmtpWebhookSecret: () => Effect.die("unused"),
    takeSendSlot: () => Effect.succeed(Option.none()),
    takeSendSlots: () => Effect.succeed(Option.none()),
    update: () => Effect.die("unused"),
    updateMailgunWebhookConfig: () => Effect.die("unused"),
    updatePostmarkWebhookConfig: () => Effect.die("unused"),
    updateSendGridWebhookConfig: () => Effect.die("unused"),
    withCredentials: () => Effect.die("unused"),
    withSmtpWebhookSecret: () => Effect.succeed(Option.none()),
  });

  const securityEventsLayer = Layer.succeed(SecurityEvents, {
    page: () => Effect.die("unused"),
    pruneOlderThan: () => Effect.succeed(0),
    record: () => Effect.void,
    recordForEmailOrganizations: () => Effect.void,
    recordForUserOrganizations: () => Effect.void,
    withTransaction: (effect) => effect,
  });

  const rateLimiterLayer = Layer.succeed(RateLimiter, {
    consume: () =>
      Effect.succeed({
        allowed: true as const,
        limit: 20,
        remaining: 19,
        resetSeconds: 600,
      }),
  });

  return Layer.mergeAll(
    orgRefLayer,
    domainsLayer,
    connectionsLayer,
    securityEventsLayer,
    rateLimiterLayer,
    RecordingDomainConnectLive,
    domainConnectConfigLayer(options?.signing ?? Option.some(SIGNING_CONFIG)),
    signedTokensLayer(ENCRYPTION_KEYS),
    makeScriptedDns(),
    Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.test" }),
    Layer.succeed(TrackingDomainConfig, { cnameTarget: "track.mailquilt.app" }),
    Layer.succeed(CurrentMembership, { actor: "member", role: "owner" }),
    Layer.succeed(CurrentOrganization, { id: orgId }),
    Layer.succeed(CurrentUser, {
      email: "maya@fernhillcoffee.com",
      id: userId,
      ipAddress: Option.some("198.51.100.10"),
      signedInAt: DateTime.makeUnsafe("2026-04-01T11:55:00.000Z"),
    })
  );
};

const readConfigWithEnv = (env: Record<string, string>) =>
  Effect.gen(function* readConfig() {
    return yield* DomainConnectConfig;
  }).pipe(
    Effect.provide(
      DomainConnectConfigFromEnv.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))
      )
    ),
    Effect.exit
  );

describe("Domain Connect environment configuration", () => {
  it.effect("defaults to disabled when env vars are unset", () =>
    Effect.gen(function* unset() {
      const exit = yield* readConfigWithEnv({});

      assert.isTrue(Exit.isSuccess(exit));

      if (Exit.isSuccess(exit)) {
        assert.isTrue(Option.isNone(exit.value.signing));
      }
    })
  );

  it.effect(
    "accepts a valid RSA PEM private key, key label, and optional provider ID",
    () =>
      Effect.gen(function* valid() {
        const escapedPem = RSA_PRIVATE_PEM.replaceAll("\n", "\\n");

        const exit = yield* readConfigWithEnv({
          DOMAIN_CONNECT_KEY_LABEL: "_dckey",
          DOMAIN_CONNECT_PRIVATE_KEY: escapedPem,
          DOMAIN_CONNECT_PROVIDER_ID: "Mailquilt.COM",
        });

        assert.isTrue(Exit.isSuccess(exit));

        if (Exit.isSuccess(exit)) {
          assert.isTrue(Option.isSome(exit.value.signing));

          if (Option.isSome(exit.value.signing)) {
            assert.strictEqual(exit.value.signing.value.keyLabel, "_dckey");
            assert.strictEqual(
              exit.value.signing.value.providerId,
              "mailquilt.com"
            );
            assert.strictEqual(
              Redacted.value(exit.value.signing.value.privateKeyPem),
              RSA_PRIVATE_PEM
            );
          }
        }
      })
  );

  it.effect(
    "rejects half-configured, non-RSA, or malformed env values at boot",
    () =>
      Effect.gen(function* invalidConfigs() {
        const cases: Record<string, string>[] = [
          { DOMAIN_CONNECT_PRIVATE_KEY: RSA_PRIVATE_PEM },
          { DOMAIN_CONNECT_KEY_LABEL: "_dckey" },
          {
            DOMAIN_CONNECT_KEY_LABEL: "bad label!",
            DOMAIN_CONNECT_PRIVATE_KEY: RSA_PRIVATE_PEM,
          },
          {
            DOMAIN_CONNECT_KEY_LABEL: "_dckey",
            DOMAIN_CONNECT_PRIVATE_KEY: EC_PRIVATE_PEM,
          },
          {
            DOMAIN_CONNECT_KEY_LABEL: "_dckey",
            DOMAIN_CONNECT_PRIVATE_KEY: "not-a-pem",
          },
          {
            DOMAIN_CONNECT_KEY_LABEL: "_dckey",
            DOMAIN_CONNECT_PRIVATE_KEY: RSA_PRIVATE_PEM,
            DOMAIN_CONNECT_PROVIDER_ID: "not a domain",
          },
        ];

        for (const env of cases) {
          const exit = yield* readConfigWithEnv(env);

          assert.isTrue(Exit.isFailure(exit));
        }
      })
  );
});

describe("Domain Connect validation, signing, and templates", () => {
  it("validates urlAPI hostnames, urlSyncUX HTTPS URLs, and relative host labels", () => {
    assert.strictEqual(
      validateDomainConnectUrlApi("domainconnect.cloudflare.com."),
      "domainconnect.cloudflare.com"
    );
    assert.isNull(validateDomainConnectUrlApi("https://api.cloudflare.com"));
    assert.isNull(validateDomainConnectUrlApi("127.0.0.1"));
    assert.isNull(validateDomainConnectUrlApi("api.example.com/path"));
    assert.isNull(validateDomainConnectUrlApi("api.example.com:443"));

    assert.strictEqual(
      validateDomainConnectSyncUxUrl(
        "https://dash.cloudflare.com/domainconnect/"
      ),
      "https://dash.cloudflare.com/domainconnect"
    );
    assert.strictEqual(
      validateDomainConnectSyncUxUrl(
        "https://dash.cloudflare.com:443/domainconnect/"
      ),
      "https://dash.cloudflare.com/domainconnect"
    );
    assert.isNull(
      validateDomainConnectSyncUxUrl(
        "https://dash.cloudflare.com:8443/domainconnect"
      )
    );
    assert.isNull(
      validateDomainConnectSyncUxUrl("http://dash.cloudflare.com/domainconnect")
    );
    assert.isNull(
      validateDomainConnectSyncUxUrl("https://user:pass@dash.cloudflare.com")
    );
    assert.isNull(validateDomainConnectSyncUxUrl("https://192.0.2.1/dc"));

    assert.strictEqual(
      relativeHostLabel("track.fernhillcoffee.com", "fernhillcoffee.com"),
      "track"
    );
    assert.strictEqual(
      relativeHostLabel("fernhillcoffee.com", "fernhillcoffee.com"),
      "@"
    );
    assert.isNull(relativeHostLabel("track.other.com", "fernhillcoffee.com"));
  });

  it("signs canonical sorted RFC 3986 Sync UX query strings with RSA-SHA256 and excludes caller sig/key", () => {
    const signedUrl = buildSignedDomainConnectUrl({
      params: {
        target: "track.mailquilt.app",
        state: "signed-state-token",
        sig: "forged-sig",
        redirect_uri: "https://app.mailquilt.test/settings/tracking-domain",
        note: "hello world! '(*)'",
        key: "forged-key",
        host: "track",
        domain: "fernhillcoffee.com",
      },
      serviceId: "tracking-cname",
      signing: SIGNING_CONFIG,
      urlSyncUX: "https://dash.cloudflare.com/domainconnect",
    });

    assert.isNotNull(signedUrl);

    if (signedUrl === null) {
      return;
    }

    const parsed = new URL(signedUrl);
    const sig = parsed.searchParams.get("sig") ?? "";
    const key = parsed.searchParams.get("key");

    assert.strictEqual(parsed.protocol, "https:");
    assert.strictEqual(parsed.hostname, "dash.cloudflare.com");
    assert.strictEqual(
      parsed.pathname,
      "/domainconnect/v2/domainTemplates/providers/mailquilt.com/services/tracking-cname/apply"
    );
    assert.strictEqual(key, "_dckey");
    assert.isNotEmpty(sig);
    assert.deepStrictEqual(parsed.searchParams.getAll("sig"), [sig]);
    assert.deepStrictEqual(parsed.searchParams.getAll("key"), ["_dckey"]);

    const rawQuery = signedUrl.slice(signedUrl.indexOf("?") + 1);
    const sigMarker = rawQuery.lastIndexOf("&sig=");

    assert.isAbove(sigMarker, 0);

    const rawUnsignedPrefix = rawQuery.slice(0, sigMarker);

    assert.strictEqual(
      rawUnsignedPrefix,
      "domain=fernhillcoffee.com&host=track&note=hello%20world%21%20%27%28%2A%29%27&redirect_uri=https%3A%2F%2Fapp.mailquilt.test%2Fsettings%2Ftracking-domain&state=signed-state-token&target=track.mailquilt.app"
    );
    assert.isFalse(rawUnsignedPrefix.includes("+"));

    const verifier = createVerify("RSA-SHA256");
    verifier.update(rawUnsignedPrefix, "utf-8");
    verifier.end();

    assert.isTrue(verifier.verify(RSA_PUBLIC_PEM, sig, "base64"));
  });

  it("ships valid versioned JSON templates with syncPubKeyDomain parity, hostRequired, and additive SPFM semantics", () => {
    const TemplateSchema = Schema.Struct({
      hostRequired: Schema.optionalKey(Schema.Boolean),
      providerId: Schema.String,
      records: Schema.Array(
        Schema.Struct({
          host: Schema.String,
          type: Schema.String,
        })
      ),
      serviceId: Schema.String,
      syncPubKeyDomain: Schema.String,
      version: Schema.Number,
    });

    const trackingRaw: unknown = JSON.parse(
      readFileSync(
        path.join(
          REPO_ROOT,
          "infra/domain-connect/mailquilt.com.tracking-cname.json"
        ),
        "utf-8"
      )
    );

    const sendingRaw: unknown = JSON.parse(
      readFileSync(
        path.join(
          REPO_ROOT,
          "infra/domain-connect/mailquilt.com.sending-domain.json"
        ),
        "utf-8"
      )
    );

    const tracking = Schema.decodeUnknownSync(TemplateSchema)(trackingRaw);
    const sending = Schema.decodeUnknownSync(TemplateSchema)(sendingRaw);

    assert.strictEqual(tracking.providerId, "mailquilt.com");
    assert.strictEqual(tracking.serviceId, "tracking-cname");
    assert.strictEqual(tracking.syncPubKeyDomain, tracking.providerId);
    assert.isTrue(tracking.hostRequired);
    assert.deepStrictEqual(
      tracking.records.map((record) => record.type),
      ["CNAME"]
    );
    assert.deepStrictEqual(
      tracking.records.map((record) => record.host),
      ["@"]
    );

    assert.strictEqual(sending.providerId, "mailquilt.com");
    assert.strictEqual(sending.serviceId, "sending-domain");
    assert.strictEqual(sending.syncPubKeyDomain, sending.providerId);
    assert.include(
      sending.records.map((record) => record.type),
      "SPFM"
    );
    assert.isFalse(
      sending.records.some(
        (record) => record.type === "TXT" && record.host === "%spfHost%"
      )
    );
  });
});

describe("Domain Connect use cases", () => {
  it.effect(
    "degrades cleanly to unavailable when Domain Connect is not configured",
    () =>
      Effect.gen(function* unconfigured() {
        const tracking = yield* getTrackingDomainConnect;
        const sending = yield* getSendingDomainConnect(DOMAIN_ID);

        assert.deepStrictEqual(tracking, {
          available: false,
          providerName: null,
        });
        assert.deepStrictEqual(sending, {
          available: false,
          providerName: null,
        });

        const startExit = yield* startTrackingDomainConnect.pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(startExit));

        if (Exit.isFailure(startExit)) {
          const failure = Option.getOrUndefined(
            Exit.findErrorOption(startExit)
          );

          assert.instanceOf(failure, DomainConnectUnavailable);
        }
      }).pipe(Effect.provide(makeTestLayer({ signing: Option.none() })))
  );

  it.effect(
    "starts signed Tracking Domain Connect, verifies state binding, and requires live DNS before marking verified",
    () =>
      Effect.gen(function* trackingFlow() {
        const outbox = yield* DomainConnectOutbox;
        const zone = yield* DnsZone;

        yield* outbox.setDiscovery("fernhillcoffee.com", {
          providerId: "cloudflare.com",
          providerName: "Cloudflare",
          urlSyncUX: "https://dash.cloudflare.com/domainconnect",
          zoneDomain: "fernhillcoffee.com",
        });

        const discovered = yield* getTrackingDomainConnect;

        assert.deepStrictEqual(discovered, {
          available: true,
          providerName: "Cloudflare",
        });

        const started = yield* startTrackingDomainConnect;
        const parsed = new URL(started.url);
        const state = parsed.searchParams.get("state") ?? "";

        assert.strictEqual(started.providerName, "Cloudflare");
        assert.strictEqual(parsed.searchParams.get("host"), "track");
        assert.strictEqual(
          parsed.searchParams.get("target"),
          "track.mailquilt.app"
        );
        assert.strictEqual(
          parsed.searchParams.get("redirect_uri"),
          "https://app.mailquilt.test/settings/tracking-domain"
        );
        assert.isNotEmpty(state);

        const unverifiedReturn = yield* completeTrackingDomainConnect(state);

        assert.strictEqual(unverifiedReturn.providerName, "Cloudflare");
        assert.isNull(unverifiedReturn.organization.trackingDomainVerifiedAt);
        assert.strictEqual(
          unverifiedReturn.organization.trackingDomainLastCheck?.status,
          "unverified"
        );

        yield* zone.set("track.fernhillcoffee.com", [
          cnameRecord("track.mailquilt.app"),
        ]);
        yield* zone.set("fernhillcoffee.com", [
          nsRecord("amy.ns.cloudflare.com"),
        ]);

        const verifiedReturn = yield* completeTrackingDomainConnect(state);

        assert.isNotNull(verifiedReturn.organization.trackingDomainVerifiedAt);
        assert.strictEqual(
          verifiedReturn.organization.trackingDomainLastCheck?.status,
          "verified"
        );

        yield* TestClock.adjust("31 minutes");

        const expiredExit = yield* completeTrackingDomainConnect(state).pipe(
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(expiredExit));

        if (Exit.isFailure(expiredExit)) {
          const failure = Option.getOrUndefined(
            Exit.findErrorOption(expiredExit)
          );

          assert.instanceOf(failure, DomainConnectStateInvalid);
        }
      }).pipe(Effect.provide(makeTestLayer()))
  );

  it.effect(
    "refuses state tokens belonging to another user or organization",
    () =>
      Effect.gen(function* stateBinding() {
        const outbox = yield* DomainConnectOutbox;

        yield* outbox.setDiscovery("fernhillcoffee.com", {
          providerId: "cloudflare.com",
          providerName: "Cloudflare",
          urlSyncUX: "https://dash.cloudflare.com/domainconnect",
          zoneDomain: "fernhillcoffee.com",
        });

        const started = yield* startTrackingDomainConnect;
        const state = new URL(started.url).searchParams.get("state") ?? "";

        const wrongUserExit = yield* completeTrackingDomainConnect(state).pipe(
          Effect.provide(makeTestLayer({ userId: OTHER_USER_ID })),
          Effect.exit
        );

        const wrongOrgExit = yield* completeTrackingDomainConnect(state).pipe(
          Effect.provide(makeTestLayer({ organizationId: OTHER_ORG_ID })),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(wrongUserExit));
        assert.isTrue(Exit.isFailure(wrongOrgExit));
      }).pipe(Effect.provide(makeTestLayer()))
  );

  it.effect(
    "starts signed Sending Domain Connect with SES DKIM, DMARC, additive SPF, and return-path MX and runs live DNS check on return",
    () =>
      Effect.gen(function* sendingFlow() {
        const outbox = yield* DomainConnectOutbox;
        const zone = yield* DnsZone;

        yield* outbox.setDiscovery("fernhillcoffee.com", {
          providerId: "cloudflare.com",
          providerName: "Cloudflare",
          urlSyncUX: "https://dash.cloudflare.com/domainconnect",
          zoneDomain: "fernhillcoffee.com",
        });

        const started = yield* startSendingDomainConnect(DOMAIN_ID, {
          dmarcPolicy: "quarantine",
        });

        const parsed = new URL(started.url);
        const state = parsed.searchParams.get("state") ?? "";

        assert.strictEqual(
          parsed.searchParams.get("groupId"),
          "dkim1,dkim2,dkim3,spf,return-path,dmarc"
        );
        assert.strictEqual(
          parsed.searchParams.get("dkim1Host"),
          "mq1._domainkey.mail"
        );
        assert.strictEqual(
          parsed.searchParams.get("dkim1Target"),
          "mq1.dkim.amazonses.com"
        );
        assert.strictEqual(parsed.searchParams.get("dmarcHost"), "_dmarc.mail");
        assert.strictEqual(
          parsed.searchParams.get("dmarcPolicy"),
          "quarantine"
        );
        assert.strictEqual(parsed.searchParams.get("spfHost"), "bounces.mail");
        assert.strictEqual(
          parsed.searchParams.get("spfRule"),
          "include:amazonses.com"
        );
        assert.strictEqual(
          parsed.searchParams.get("returnPathMx"),
          "feedback-smtp.us-east-1.amazonses.com"
        );
        assert.strictEqual(
          parsed.searchParams.get("redirect_uri"),
          `https://app.mailquilt.test/domains/${DOMAIN_ID}`
        );

        for (const selector of ["mq1", "mq2", "mq3"]) {
          yield* zone.set(`${selector}._domainkey.mail.fernhillcoffee.com`, [
            txtRecord("v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4"),
          ]);
        }

        yield* zone.set("_dmarc.mail.fernhillcoffee.com", [
          txtRecord("v=DMARC1; p=quarantine"),
        ]);

        const completed = yield* completeSendingDomainConnect(DOMAIN_ID, state);

        assert.strictEqual(completed.providerName, "Cloudflare");
        assert.isNotNull(completed.domain.check);
        assert.strictEqual(completed.domain.check?.dmarc.status, "pass");
      }).pipe(Effect.provide(makeTestLayer()))
  );

  it.effect(
    "omits dmarc and already-passing DNS groups when an existing DMARC record or passing records exist",
    () => {
      const partiallyPassingDomain = makeSendingDomain({
        check: {
          checkedAt: NOW,
          dkim: [
            {
              name: "mq1._domainkey.mail.fernhillcoffee.com",
              problem: null,
              selector: "mq1",
              status: "pass",
            },
            {
              name: "mq2._domainkey.mail.fernhillcoffee.com",
              problem: "missing",
              selector: "mq2",
              status: "fail",
            },
            {
              name: "mq3._domainkey.mail.fernhillcoffee.com",
              problem: "missing",
              selector: "mq3",
              status: "fail",
            },
          ],
          dmarc: {
            name: "_dmarc.fernhillcoffee.com",
            policy: "reject",
            problem: null,
            record: "v=DMARC1; p=reject",
            status: "pass",
          },
          dnsHost: "cloudflare",
          dnsZoneApex: DomainName.make("fernhillcoffee.com"),
          returnPath: {
            aligned: true,
            hasMx: true,
            name: "bounces.mail.fernhillcoffee.com",
            status: "pass",
          },
          spf: {
            name: "bounces.mail.fernhillcoffee.com",
            problem: "missing",
            record: null,
            status: "warn",
          },
          status: "blocked",
        },
      });

      return Effect.gen(function* partialSendingFlow() {
        const outbox = yield* DomainConnectOutbox;

        yield* outbox.setDiscovery("fernhillcoffee.com", {
          providerId: "cloudflare.com",
          providerName: "Cloudflare",
          urlSyncUX: "https://dash.cloudflare.com/domainconnect",
          zoneDomain: "fernhillcoffee.com",
        });

        const discovered = yield* getSendingDomainConnect(DOMAIN_ID);

        assert.deepStrictEqual(discovered, {
          available: true,
          providerName: "Cloudflare",
        });

        const started = yield* startSendingDomainConnect(DOMAIN_ID, {
          dmarcPolicy: "quarantine",
        });

        const parsed = new URL(started.url);

        assert.strictEqual(
          parsed.searchParams.get("groupId"),
          "dkim2,dkim3,spf"
        );
        assert.isNull(parsed.searchParams.get("dmarcHost"));
        assert.isNull(parsed.searchParams.get("dmarcPolicy"));
        assert.isNull(parsed.searchParams.get("dkim1Host"));
        assert.isNull(parsed.searchParams.get("returnPathHost"));
        assert.strictEqual(
          parsed.searchParams.get("dkim2Host"),
          "mq2._domainkey.mail"
        );
        assert.strictEqual(parsed.searchParams.get("spfHost"), "bounces.mail");
      }).pipe(
        Effect.provide(makeTestLayer({ domain: partiallyPassingDomain }))
      );
    }
  );

  it.effect(
    "returns unavailable and fails with DomainConnectUnavailable when all Sending Domain records already pass",
    () => {
      const fullyPassingDomain = makeSendingDomain({
        check: {
          checkedAt: NOW,
          dkim: [
            {
              name: "mq1._domainkey.mail.fernhillcoffee.com",
              problem: null,
              selector: "mq1",
              status: "pass",
            },
            {
              name: "mq2._domainkey.mail.fernhillcoffee.com",
              problem: null,
              selector: "mq2",
              status: "pass",
            },
            {
              name: "mq3._domainkey.mail.fernhillcoffee.com",
              problem: null,
              selector: "mq3",
              status: "pass",
            },
          ],
          dmarc: {
            name: "_dmarc.fernhillcoffee.com",
            policy: "reject",
            problem: null,
            record: "v=DMARC1; p=reject",
            status: "pass",
          },
          dnsHost: "cloudflare",
          dnsZoneApex: DomainName.make("fernhillcoffee.com"),
          returnPath: {
            aligned: true,
            hasMx: true,
            name: "bounces.mail.fernhillcoffee.com",
            status: "pass",
          },
          spf: {
            name: "bounces.mail.fernhillcoffee.com",
            problem: null,
            record: "v=spf1 include:amazonses.com ~all",
            status: "pass",
          },
          status: "ready",
        },
      });

      return Effect.gen(function* alreadyPassingFlow() {
        const outbox = yield* DomainConnectOutbox;

        yield* outbox.setDiscovery("fernhillcoffee.com", {
          providerId: "cloudflare.com",
          providerName: "Cloudflare",
          urlSyncUX: "https://dash.cloudflare.com/domainconnect",
          zoneDomain: "fernhillcoffee.com",
        });

        const discovered = yield* getSendingDomainConnect(DOMAIN_ID);

        assert.deepStrictEqual(discovered, {
          available: false,
          providerName: null,
        });

        const startExit = yield* startSendingDomainConnect(DOMAIN_ID, {}).pipe(
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(startExit));

        if (Exit.isFailure(startExit)) {
          const failure = Option.getOrUndefined(
            Exit.findErrorOption(startExit)
          );

          assert.instanceOf(failure, DomainConnectUnavailable);
        }
      }).pipe(Effect.provide(makeTestLayer({ domain: fullyPassingDomain })));
    }
  );
});
