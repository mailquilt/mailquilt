import { fireEvent, screen, waitFor } from "@testing-library/react";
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
});
