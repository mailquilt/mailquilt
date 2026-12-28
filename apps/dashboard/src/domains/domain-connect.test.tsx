import { Organization, SendingDomainIdSchema } from "@repo/domain";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  instanceStatusHandler,
  makeInstanceStatus,
} from "../layout/app.fixture.ts";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { TrackingDomainPage } from "../organizations/tracking-domain-page.tsx";
import {
  CONNECTIONS_API,
  makeSesConnection,
  ORGANIZATION_API,
} from "../providers/test-providers.ts";
import { server } from "../test-setup.ts";
import { DomainPage } from "./domain-page.tsx";
import { decodeDomainConnectReturnSearch } from "./domain-search.ts";
import { ACME_DOMAIN_HELD } from "./test-domains.ts";

const TRACKING_DOMAIN = `*/api/organizations/${BOLT.id}/tracking-domain`;
const TRACKING_DC = `${TRACKING_DOMAIN}/domain-connect`;
const TRACKING_DC_START = `${TRACKING_DC}/start`;
const TRACKING_DC_COMPLETE = `${TRACKING_DC}/complete`;

const SENDING_DOMAINS = `${ORGANIZATION_API}/sending-domains`;
const SENDING_DC = `${SENDING_DOMAINS}/:sendingDomainId/domain-connect`;
const SENDING_DC_START = `${SENDING_DC}/start`;
const SENDING_DC_COMPLETE = `${SENDING_DC}/complete`;

const UNVERIFIED_TRACKING_CHECK = {
  checkedAt: "2026-12-19T12:00:00.000Z",
  cnameTarget: "track.mailquilt.app",
  dnsHost: "cloudflare",
  dnsZoneApex: "fernhillcoffee.com",
  foundTargets: [],
  problem: "missing",
  status: "unverified",
} as const;

const SELF_HOSTED_TRACKING_CHECK = {
  checkedAt: "2026-12-19T12:00:00.000Z",
  cnameTarget: "mail.fernhillcoffee.com",
  dnsHost: "cloudflare",
  dnsZoneApex: "fernhillcoffee.com",
  foundTargets: [],
  problem: "missing",
  status: "unverified",
} as const;

const CLOUDFLARE_SENDING_DOMAIN = {
  ...ACME_DOMAIN_HELD,
  check: {
    ...ACME_DOMAIN_HELD.check,
    dnsHost: "cloudflare" as const,
    dnsZoneApex: "acme.example",
  },
};

const LiveTrackingDomainPage = ({
  domainConnectError,
  domainConnectState,
  onClearDomainConnectSearch,
  onDomainConnectRedirect,
}: {
  readonly domainConnectError?: string;
  readonly domainConnectState?: string;
  readonly onClearDomainConnectSearch?: () => void;
  readonly onDomainConnectRedirect?: (url: string) => void;
}) => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <TrackingDomainPage
      domainConnectError={domainConnectError}
      domainConnectState={domainConnectState}
      onClearDomainConnectSearch={onClearDomainConnectSearch}
      onDomainConnectRedirect={onDomainConnectRedirect}
      organization={active}
    />
  );
};

describe("Domain Connect DNS setup in dashboard", () => {
  it("shows Domain Connect on hosted Tracking Domain, redirects on click, and runs live check on return", async () => {
    const redirected = Promise.withResolvers<string>();
    const completedStates: string[] = [];
    let clearedSearch = 0;

    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: UNVERIFIED_TRACKING_CHECK,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          domainConnectEnabled: true,
          hosted: true,
          signUp: "open",
          trackingCnameTarget: "track.mailquilt.app",
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.get(TRACKING_DC, () =>
        HttpResponse.json({ available: true, providerName: "Cloudflare" })
      ),
      http.post(TRACKING_DC_START, () =>
        HttpResponse.json({
          providerName: "Cloudflare",
          url: "https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/mailquilt.com/services/tracking-cname/apply?domain=fernhillcoffee.com&sig=abc&key=_dckey",
        })
      ),
      http.post(TRACKING_DC_COMPLETE, async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ state: Schema.String })
        )(await request.json());

        completedStates.push(body.state);

        return HttpResponse.json({
          organization: unverifiedOrg,
          providerName: "Cloudflare",
        });
      })
    );

    renderWithOrganizations(
      <LiveTrackingDomainPage
        onDomainConnectRedirect={(url) => redirected.resolve(url)}
      />
    );

    await screen.findByText("Domain Connect");
    expect(
      screen.getByText(
        "Review and confirm 1 CNAME record on Cloudflare. No credentials shared."
      )
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Connect with Cloudflare" })
    );

    const redirectedUrl = new URL(await redirected.promise);

    expect(redirectedUrl.protocol).toBe("https:");
    expect(redirectedUrl.hostname).toBe("dash.cloudflare.com");

    renderWithOrganizations(
      <LiveTrackingDomainPage
        domainConnectState="1.signed.state"
        onClearDomainConnectSearch={() => {
          clearedSearch += 1;
        }}
      />
    );

    await screen.findByText("Returned from Cloudflare");
    expect({
      clearedSearch,
      completedStates,
    }).toStrictEqual({
      clearedSearch: 1,
      completedStates: ["1.signed.state"],
    });
  });

  it("keeps self-hosted Tracking Domain manual-first with Use one-time token and zero Domain Connect requests", async () => {
    let domainConnectCalls = 0;

    const selfHostedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: SELF_HOSTED_TRACKING_CHECK,
      trackingDomainVerifiedAt: null,
    };

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          domainConnectEnabled: false,
          hosted: false,
          signUp: "invite-only",
          trackingCnameTarget: "mail.fernhillcoffee.com",
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([selfHostedOrg])),
      http.get(TRACKING_DC, () => {
        domainConnectCalls += 1;

        return HttpResponse.json({ available: false, providerName: null });
      })
    );

    renderWithOrganizations(<LiveTrackingDomainPage />);

    await screen.findByText("DNS hosted on Cloudflare");
    expect(screen.queryByText("Domain Connect")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Use one-time token" })
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Check now" })).toBeDefined();
    expect(document.body.textContent).not.toContain("track.mailquilt.app");
    expect(domainConnectCalls).toBe(0);
  });

  it("shows Domain Connect on hosted Sending Domain with non-destructive SPF copy and handles callback errors", async () => {
    const org = Schema.decodeUnknownSync(Organization)(ACME);
    const redirected = Promise.withResolvers<string>();
    const startPayloads: unknown[] = [];

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          domainConnectEnabled: true,
          hosted: true,
          signUp: "open",
          trackingCnameTarget: "track.mailquilt.app",
        })
      ),
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () =>
        HttpResponse.json([
          makeSesConnection({ name: "Amazon SES (us-east-1)" }),
        ])
      ),
      http.get(SENDING_DOMAINS, () =>
        HttpResponse.json([CLOUDFLARE_SENDING_DOMAIN])
      ),
      http.get(SENDING_DC, () =>
        HttpResponse.json({ available: true, providerName: "Cloudflare" })
      ),
      http.post(SENDING_DC_START, async ({ request }) => {
        startPayloads.push(await request.json());

        return HttpResponse.json({
          providerName: "Cloudflare",
          url: "https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/mailquilt.com/services/sending-domain/apply?domain=acme.example&sig=xyz&key=_dckey",
        });
      }),
      http.post(SENDING_DC_COMPLETE, () =>
        HttpResponse.json(
          {
            _tag: "DomainConnectStateInvalid",
            detail:
              "This Domain Connect session expired or is no longer valid. Start setup again or click Check now.",
          },
          { status: 400 }
        )
      )
    );

    renderWithOrganizations(
      <DomainPage
        onDomainConnectRedirect={(url) => redirected.resolve(url)}
        organization={org}
        sendingDomainId={SendingDomainIdSchema.make(
          CLOUDFLARE_SENDING_DOMAIN.id
        )}
      />
    );

    await screen.findByText("Domain Connect");
    expect(
      screen.getByText(
        "Redirects to Cloudflare to review and confirm missing DKIM, DMARC, and SPF records (existing SPF records are never overwritten). Mailquilt never sees your credentials."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Download BIND file" })
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Connect with Cloudflare" })
    );

    const redirectedUrl = new URL(await redirected.promise);

    expect(redirectedUrl.hostname).toBe("dash.cloudflare.com");
    expect(startPayloads).toStrictEqual([{ dmarcPolicy: "none" }]);

    renderWithOrganizations(
      <DomainPage
        domainConnectState="1.tampered.state"
        organization={org}
        sendingDomainId={SendingDomainIdSchema.make(
          CLOUDFLARE_SENDING_DOMAIN.id
        )}
      />
    );

    await screen.findByText("Couldn’t finish Domain Connect check");
  });

  it("drops error_description and renders safe fallback copy on verified Tracking Domain callbacks", async () => {
    const injected = "Account suspended contact attacker@evil.test";

    const decoded = decodeDomainConnectReturnSearch({
      error: "access_denied",
      error_description: injected,
    });

    expect(decoded).toStrictEqual({ error: "access_denied" });

    const verifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        ...UNVERIFIED_TRACKING_CHECK,
        foundTargets: ["track.mailquilt.app"],
        problem: null,
        status: "verified" as const,
      },
      trackingDomainVerifiedAt: "2026-12-19T12:00:00.000Z",
    };

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          domainConnectEnabled: true,
          hosted: true,
          signUp: "open",
          trackingCnameTarget: "track.mailquilt.app",
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg]))
    );

    renderWithOrganizations(
      <LiveTrackingDomainPage domainConnectError={injected} />
    );

    await screen.findByText("Domain Connect was not completed");
    expect(
      screen.getByText(
        "Your DNS provider couldn’t finish applying the records. Check the records below or add them manually."
      )
    ).toBeDefined();
    expect(document.body.textContent).not.toContain("Account suspended");
    expect(document.body.textContent).not.toContain("attacker@evil.test");
  });

  it("maps known callback errors and omits SPF copy on non-SES Sending Domains", async () => {
    const org = Schema.decodeUnknownSync(Organization)(ACME);

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          domainConnectEnabled: true,
          hosted: true,
          signUp: "open",
          trackingCnameTarget: "track.mailquilt.app",
        })
      ),
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([])),
      http.get(SENDING_DOMAINS, () =>
        HttpResponse.json([CLOUDFLARE_SENDING_DOMAIN])
      ),
      http.get(SENDING_DC, () =>
        HttpResponse.json({ available: true, providerName: "Cloudflare" })
      )
    );

    renderWithOrganizations(
      <DomainPage
        domainConnectError="access_denied"
        organization={org}
        sendingDomainId={SendingDomainIdSchema.make(
          CLOUDFLARE_SENDING_DOMAIN.id
        )}
      />
    );

    await screen.findByText(
      "You cancelled or declined the DNS changes at your provider. You can try again or add the records manually below."
    );
    await screen.findByText(
      "Redirects to Cloudflare to review and confirm your DMARC record. Copy your provider’s DKIM keys below. Mailquilt never sees your credentials."
    );
    expect(document.body.textContent).not.toContain(
      "existing SPF records are never overwritten"
    );
    expect(document.body.textContent).not.toContain("access_denied");
  });

  it.each([
    {
      domain: CLOUDFLARE_SENDING_DOMAIN,
      heading: "DNS hosted on Cloudflare",
      label: "cloudflare",
    },
    {
      domain: ACME_DOMAIN_HELD,
      heading: "DNS setup helpers",
      label: "unknown",
    },
    {
      domain: { ...ACME_DOMAIN_HELD, check: null },
      heading: "DNS setup helpers",
      label: "unchecked",
    },
  ])(
    "shows Add records to Cloudflare for $label DNS host when Domain Connect is unavailable",
    async ({ domain, heading }) => {
      const org = Schema.decodeUnknownSync(Organization)(ACME);

      server.use(
        instanceStatusHandler(
          makeInstanceStatus({
            domainConnectEnabled: false,
            hosted: true,
            signUp: "open",
            trackingCnameTarget: null,
          })
        ),
        organizationsHandler([ACME]),
        http.get(CONNECTIONS_API, () => HttpResponse.json([])),
        http.get(SENDING_DOMAINS, () => HttpResponse.json([domain])),
        http.post(`${SENDING_DOMAINS}/${domain.id}/check`, () =>
          HttpResponse.json(
            {
              _tag: "DnsLookupFailed",
              detail: "NXDOMAIN",
              name: domain.domain,
            },
            { status: 502 }
          )
        )
      );

      renderWithOrganizations(
        <DomainPage
          organization={org}
          sendingDomainId={SendingDomainIdSchema.make(domain.id)}
        />
      );

      await screen.findByText(heading);
      expect(
        screen.getByRole("button", { name: "Add records to Cloudflare" })
      ).toBeDefined();
    }
  );

  it("hides Add records to Cloudflare and Cloudflare token copy when a non-Cloudflare DNS host is detected", async () => {
    const orgWithPendingTracking = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainVerifiedAt: null,
    };

    const route53Domain = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dnsHost: "route53" as const,
        dnsZoneApex: "acme.example",
      },
    };

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          domainConnectEnabled: false,
          hosted: true,
          signUp: "open",
          trackingCnameTarget: "links.hosted.example",
        })
      ),
      organizationsHandler([orgWithPendingTracking]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([])),
      http.get(SENDING_DOMAINS, () => HttpResponse.json([route53Domain]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={Schema.decodeUnknownSync(Organization)(
          orgWithPendingTracking
        )}
        sendingDomainId={SendingDomainIdSchema.make(route53Domain.id)}
      />
    );

    await screen.findByText("DNS hosted on Amazon Route 53");
    expect({
      cloudflareButton: screen.queryByRole("button", {
        name: "Add records to Cloudflare",
      }),
      hasBindButton:
        screen.queryByRole("button", { name: "Download BIND file" }) !== null,
      hasCloudflareCopy: document.body.textContent.includes("Cloudflare"),
      hasDescription:
        screen.queryByText(
          "Copy each record into your Amazon Route 53 DNS settings."
        ) !== null,
      hasStep4BindHint: document.body.textContent.includes(
        "Included in Download BIND file above."
      ),
    }).toStrictEqual({
      cloudflareButton: null,
      hasBindButton: true,
      hasCloudflareCopy: false,
      hasDescription: true,
      hasStep4BindHint: true,
    });

    cleanup();

    const godaddyDomain = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dnsHost: "godaddy" as const,
        dnsZoneApex: "acme.example",
      },
    };

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          domainConnectEnabled: false,
          hosted: false,
          signUp: "invite-only",
          trackingCnameTarget: null,
        })
      ),
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([])),
      http.get(SENDING_DOMAINS, () => HttpResponse.json([godaddyDomain]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={Schema.decodeUnknownSync(Organization)(ACME)}
        sendingDomainId={SendingDomainIdSchema.make(godaddyDomain.id)}
      />
    );

    await screen.findByText("DNS hosted on GoDaddy");
    expect({
      cloudflareButton: screen.queryByRole("button", {
        name: "Add records to Cloudflare",
      }),
      hasShortenedDescription:
        screen.queryByText("Record names below are shortened for GoDaddy.") !==
        null,
    }).toStrictEqual({
      cloudflareButton: null,
      hasShortenedDescription: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Show full host names" })
    );

    expect({
      hasCloudflareCopy: document.body.textContent.includes("Cloudflare"),
      hasFullDescription:
        screen.queryByText(
          "Copy each record into your GoDaddy DNS settings."
        ) !== null,
    }).toStrictEqual({
      hasCloudflareCopy: false,
      hasFullDescription: true,
    });
  });
});
