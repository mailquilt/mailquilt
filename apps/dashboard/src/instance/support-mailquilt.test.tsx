import { Organization } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ACME_DOMAIN } from "../domains/test-domains.ts";
import { HomeOverview } from "../home/home-overview.tsx";
import {
  instanceStatusHandler,
  instanceUpdateHandler,
} from "../layout/app.fixture.ts";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { InstanceSettingsPage } from "./instance-settings-page.tsx";
import { shouldShowSupportPrompt } from "./support-mailquilt.tsx";

const organization = Schema.decodeSync(Organization)(ACME);

const ADMIN_ACCOUNT = {
  email: "admin@example.com",
  id: "u-admin",
  instanceAdmin: true,
  name: "Admin",
} as const;

const ELIGIBLE_STATE = {
  dismissed: false,
  hasDeliveredEmail: true,
  hosted: false,
  instanceAdmin: true,
  whatsNextActive: false,
  whatsNextPending: false,
} as const;

describe("Self-hosted Support Mailquilt prompt", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it.each([
    { expected: true, label: "eligible self-hosted admin", override: {} },
    { expected: false, label: "hosted install", override: { hosted: true } },
    {
      expected: false,
      label: "instance status still loading",
      override: { hosted: undefined },
    },
    {
      expected: false,
      label: "non-admin member",
      override: { instanceAdmin: false },
    },
    {
      expected: false,
      label: "already dismissed",
      override: { dismissed: true },
    },
    {
      expected: false,
      label: "What’s next still loading",
      override: { whatsNextPending: true },
    },
    {
      expected: false,
      label: "What’s next still visible",
      override: { whatsNextActive: true },
    },
    {
      expected: false,
      label: "no delivered email yet",
      override: { hasDeliveredEmail: false },
    },
  ])("evaluates gating rule: $label -> $expected", ({ expected, override }) => {
    expect(shouldShowSupportPrompt({ ...ELIGIBLE_STATE, ...override })).toBe(
      expected
    );
  });

  it("wires Support Mailquilt on HomeOverview with external links, permanent dismissal, and focus recovery", async () => {
    localStorage.setItem(
      `mailquilt.home-whats-next-dismissed.${organization.id}`,
      "1"
    );
    server.use(
      instanceStatusHandler(),
      organizationsHandler([ACME]),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 10,
        })
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/sending-domains", () =>
        HttpResponse.json([ACME_DOMAIN])
      ),
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
        HttpResponse.json({
          delivered: { campaigns: 1, sent: 10, total: 10 },
          drafts: 0,
          hasActiveCampaign: true,
          nextScheduled: null,
          total: 1,
        })
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/members", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<HomeOverview organization={organization} />, {
      account: ADMIN_ACCOUNT,
    });

    const region = await screen.findByRole("region", {
      name: "Support Mailquilt",
    });

    const starLink = within(region).getByRole("link", {
      name: /Star on GitHub/u,
    });

    const sponsorLink = within(region).getByRole("link", { name: /Sponsor/u });

    const links = {
      sponsorHref: sponsorLink.getAttribute("href"),
      sponsorRel: sponsorLink.getAttribute("rel"),
      sponsorTarget: sponsorLink.getAttribute("target"),
      starHref: starLink.getAttribute("href"),
      starRel: starLink.getAttribute("rel"),
      starTarget: starLink.getAttribute("target"),
    };

    fireEvent.click(
      within(region).getByRole("button", { name: "Dismiss support prompt" })
    );

    expect({
      dismissed:
        screen.queryByRole("region", { name: "Support Mailquilt" }) === null,
      focusedRecentHeading:
        document.activeElement ===
        screen.getByRole("heading", { name: "Recent campaigns" }),
      links,
      persisted: localStorage.getItem("mailquilt.support-prompt-dismissed"),
    }).toStrictEqual({
      dismissed: true,
      focusedRecentHeading: true,
      links: {
        sponsorHref: "https://github.com/sponsors/yourcodebuddy-in",
        sponsorRel: "noopener noreferrer",
        sponsorTarget: "_blank",
        starHref: "https://github.com/mailquilt/mailquilt",
        starRel: "noopener noreferrer",
        starTarget: "_blank",
      },
      persisted: "1",
    });
  });

  it("wires the Open source section on self-hosted Instance settings", async () => {
    server.use(
      instanceStatusHandler(),
      organizationsHandler([ACME]),
      http.get("*/api/instance/settings", () =>
        HttpResponse.json({
          imageStorage: "none",
          pendingLocalStorageSync: false,
          signUp: "invite-only",
          systemMailer: null,
          telemetry: { enabled: true, source: "settings" },
        })
      ),
      http.get("*/api/instance/organizations", () => HttpResponse.json([])),
      instanceUpdateHandler()
    );

    renderWithOrganizations(<InstanceSettingsPage />, {
      account: ADMIN_ACCOUNT,
      initialEntries: ["/instance"],
    });

    const region = await screen.findByRole("region", { name: "Open source" });

    expect({
      sponsorHref: within(region)
        .getByRole("link", { name: /Sponsor/u })
        .getAttribute("href"),
      starHref: within(region)
        .getByRole("link", { name: /Star on GitHub/u })
        .getAttribute("href"),
    }).toStrictEqual({
      sponsorHref: "https://github.com/sponsors/yourcodebuddy-in",
      starHref: "https://github.com/mailquilt/mailquilt",
    });
  });
});
