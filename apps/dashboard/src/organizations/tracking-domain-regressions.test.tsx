import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  instanceStatusHandler,
  makeInstanceStatus,
} from "../layout/app.fixture.ts";
import { server } from "../test-setup.ts";
import { useOrganizations } from "./organizations.tsx";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";
import { TrackingDomainPage } from "./tracking-domain-page.tsx";

const TRACKING_DOMAIN = `*/api/organizations/${BOLT.id}/tracking-domain`;
const VERIFY_TRACKING_DOMAIN = `${TRACKING_DOMAIN}/verify`;
const CLOUDFLARE_DNS = `${TRACKING_DOMAIN}/cloudflare-dns`;

const INSTANCE_STATUS = makeInstanceStatus({
  hosted: true,
  signUp: "open",
  trackingCnameTarget: "track.mailquilt.test",
});

const Page = () => {
  const { active } = useOrganizations();

  return active === null ? null : <TrackingDomainPage organization={active} />;
};

describe("TrackingDomainPage regressions", () => {
  it("disables the tracking domain input while saving so keystrokes cannot detach the in-flight mutation", async () => {
    const saveGate = Promise.withResolvers<undefined>();

    server.use(
      instanceStatusHandler(INSTANCE_STATUS),
      http.get("*/api/organizations", () =>
        HttpResponse.json([
          {
            ...BOLT,
            trackingDomain: null,
            trackingDomainLastCheck: null,
            trackingDomainVerifiedAt: null,
          },
        ])
      ),
      http.put(TRACKING_DOMAIN, async () => {
        await saveGate.promise;

        return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
      })
    );

    renderWithOrganizations(<Page />);

    const input = await screen.findByLabelText("Tracking domain");

    fireEvent.change(input, { target: { value: "track.fernhillcoffee.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

    await waitFor(() => {
      expect(input.hasAttribute("disabled")).toBeTruthy();
    });

    saveGate.resolve(undefined);

    await expect(screen.findByRole("alert")).resolves.toBeDefined();
    expect(input.hasAttribute("disabled")).toBeFalsy();
  });

  it("clears a prior verify error after Cloudflare DNS apply succeeds", async () => {
    const unverifiedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare",
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing",
        status: "unverified",
      },
      trackingDomainVerifiedAt: null,
    };

    const verifiedOrg = {
      ...unverifiedOrg,
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:05:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare",
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: ["track.mailquilt.test"],
        problem: null,
        status: "verified",
      },
      trackingDomainVerifiedAt: "2026-12-19T12:05:00.000Z",
    };

    server.use(
      instanceStatusHandler(INSTANCE_STATUS),
      http.get("*/api/organizations", () => HttpResponse.json([unverifiedOrg])),
      http.post(VERIFY_TRACKING_DOMAIN, () =>
        HttpResponse.json(
          {
            _tag: "DnsLookupFailed",
            detail: "DNS resolver timed out.",
            name: "track.fernhillcoffee.com",
          },
          { status: 502 }
        )
      ),
      http.post(CLOUDFLARE_DNS, async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ mode: Schema.String })
        )(await request.json());

        const plannedAction = {
          action: "create" as const,
          content: "track.mailquilt.test",
          name: "track.fernhillcoffee.com",
          priority: null,
          reason: "Missing CNAME record",
          type: "CNAME" as const,
        };

        if (body.mode === "preview") {
          return HttpResponse.json({
            actions: [plannedAction],
            mode: "preview",
            zoneName: "fernhillcoffee.com",
          });
        }

        return HttpResponse.json({
          actions: [plannedAction],
          appliedCount: 1,
          mode: "apply",
          organization: verifiedOrg,
          skippedCount: 0,
          zoneName: "fernhillcoffee.com",
        });
      })
    );

    renderWithOrganizations(<Page />);

    const checkNowButton = await screen.findByRole("button", {
      name: "Check now",
    });

    fireEvent.click(checkNowButton);

    await expect(screen.findByText("DNS check failed")).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Add CNAME to Cloudflare" })
    );

    const tokenInput = await screen.findByLabelText(
      "One-time Cloudflare API token"
    );

    fireEvent.change(tokenInput, {
      target: { value: "cf_valid_token_value_1234567890" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));

    const applyButton = await screen.findByRole("button", {
      name: "Add CNAME & verify",
    });

    fireEvent.click(applyButton);

    await expect(
      screen.findByText("Tracking domain verified")
    ).resolves.toBeDefined();
    expect(screen.queryByText("DNS check failed")).toBeNull();
  });

  it.each([
    {
      check: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      heading: "DNS hosted on Cloudflare",
      label: "cloudflare",
    },
    {
      check: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "unknown" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      heading: "Using Cloudflare DNS?",
      label: "unknown",
    },
    {
      check: null,
      heading: "Using Cloudflare DNS?",
      label: "unchecked",
    },
  ])(
    "shows the Cloudflare token button for $label DNS host when Domain Connect is unavailable",
    async ({ check, heading }) => {
      server.use(
        instanceStatusHandler(INSTANCE_STATUS),
        http.get("*/api/organizations", () =>
          HttpResponse.json([
            {
              ...BOLT,
              trackingDomain: "track.fernhillcoffee.com",
              trackingDomainLastCheck: check,
              trackingDomainVerifiedAt: null,
            },
          ])
        ),
        http.post(VERIFY_TRACKING_DOMAIN, () =>
          HttpResponse.json(
            {
              _tag: "DnsLookupFailed",
              detail: "DNS resolver timed out.",
              name: "track.fernhillcoffee.com",
            },
            { status: 502 }
          )
        )
      );

      renderWithOrganizations(<Page />);

      await screen.findByText(heading);
      expect(
        screen.getByRole("button", { name: "Add CNAME to Cloudflare" })
      ).toBeDefined();
    }
  );

  it("hides the Cloudflare token button and copy when a non-Cloudflare DNS host is detected", async () => {
    const godaddyOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "track.mailquilt.test",
        dnsHost: "godaddy" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      instanceStatusHandler(INSTANCE_STATUS),
      http.get("*/api/organizations", () => HttpResponse.json([godaddyOrg]))
    );

    renderWithOrganizations(<Page />);

    await screen.findByText("DNS hosted on GoDaddy");
    expect({
      cloudflareButton: screen.queryByRole("button", {
        name: "Add CNAME to Cloudflare",
      }),
      hasCloudflareCopy: document.body.textContent.includes("Cloudflare"),
      hasDescription:
        screen.queryByText(
          "Copy the CNAME record below into your GoDaddy DNS settings."
        ) !== null,
      hasShortenButton:
        screen.queryByRole("button", { name: "Show full host name" }) !== null,
    }).toStrictEqual({
      cloudflareButton: null,
      hasCloudflareCopy: false,
      hasDescription: true,
      hasShortenButton: true,
    });

    cleanup();

    const route53SelfHostedOrg = {
      ...BOLT,
      trackingDomain: "track.fernhillcoffee.com",
      trackingDomainLastCheck: {
        checkedAt: "2026-12-19T12:00:00.000Z",
        cnameTarget: "mail.fernhillcoffee.com",
        dnsHost: "route53" as const,
        dnsZoneApex: "fernhillcoffee.com",
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      trackingDomainVerifiedAt: null,
    };

    server.use(
      instanceStatusHandler(
        makeInstanceStatus({
          hosted: false,
          signUp: "invite-only",
          trackingCnameTarget: "mail.fernhillcoffee.com",
        })
      ),
      http.get("*/api/organizations", () =>
        HttpResponse.json([route53SelfHostedOrg])
      )
    );

    renderWithOrganizations(<Page />);

    await screen.findByText("DNS hosted on Amazon Route 53");
    expect({
      hasCloudflareCopy: document.body.textContent.includes("Cloudflare"),
      hasDescription:
        screen.queryByText(
          "Copy the CNAME below into your Amazon Route 53 DNS settings (DNS only)."
        ) !== null,
      shortenButton: screen.queryByRole("button", {
        name: "Show full host name",
      }),
      tokenButton: screen.queryByRole("button", { name: "Use one-time token" }),
    }).toStrictEqual({
      hasCloudflareCopy: false,
      hasDescription: true,
      shortenButton: null,
      tokenButton: null,
    });
  });
});
