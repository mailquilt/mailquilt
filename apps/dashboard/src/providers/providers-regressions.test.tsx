import { Organization } from "@repo/domain";
import { cleanup, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ProvidersPage } from "./providers-page.tsx";
import { CONNECTIONS_API, makeSmtpConnection } from "./test-providers.ts";

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const MEMBER_ORG = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  role: "member",
});

const POSTMARK = makeSmtpConnection({
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
});

describe("ProvidersPage regressions", () => {
  afterEach(cleanup);

  it("links provider names to the edit route for admins and owners", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([POSTMARK]))
    );

    renderWithOrganizations(
      <ProvidersPage organization={ADMIN_ORG} testEmailTo="you@acme.example" />
    );

    const row = await screen.findByRole("row", { name: /^Postmark/u });

    expect(
      within(row).getByRole("link", { name: "Postmark" }).getAttribute("href")
    ).toBe(`/providers/${POSTMARK.id}/edit`);
  });

  it("renders provider names as plain text without an edit link for read-only members", async () => {
    server.use(
      organizationsHandler([{ ...ACME, role: "member" }]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([POSTMARK]))
    );

    renderWithOrganizations(
      <ProvidersPage organization={MEMBER_ORG} testEmailTo="you@acme.example" />
    );

    await expect(screen.findByText("Postmark")).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Postmark" })).toBeNull();
  });
});
