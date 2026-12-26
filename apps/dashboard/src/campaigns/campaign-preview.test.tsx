import {
  CampaignIdSchema,
  Organization,
  withFooterHtml,
  withFooterText,
} from "@repo/domain";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { CampaignPreviewFrame } from "./campaign-preview.tsx";

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const LEGAL_FOOTER = "Angaben gemäß § 5 DDG\nMusterfirma GmbH";

describe(CampaignPreviewFrame, () => {
  afterEach(() => {
    cleanup();
  });

  it("places the missing postal address placeholder between unsubscribe and legalFooter in HTML and plain-text server previews", async () => {
    const orgWithoutAddress = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      legalFooter: LEGAL_FOOTER,
      postalAddress: null,
      recipientLocale: "de",
    });

    const serverHtml = withFooterHtml(
      "<!doctype html><html><body><p>Hallo Welt</p></body></html>",
      {
        addressLine: null,
        legalFooter: LEGAL_FOOTER,
        locale: "de",
        preferencesUrl: null,
        unsubscribeUrl: null,
      }
    );

    const serverText = withFooterText("Hallo Welt", {
      addressLine: null,
      legalFooter: LEGAL_FOOTER,
      locale: "de",
      preferencesUrl: null,
      unsubscribeUrl: null,
    });

    server.use(
      organizationsHandler([orgWithoutAddress]),
      http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          nextCursor: null,
          total: 0,
          totalCapped: false,
        })
      ),
      http.post(
        `*/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/preview`,
        () =>
          HttpResponse.json({
            html: serverHtml,
            subject: "Neuigkeiten",
            text: serverText,
          })
      )
    );

    renderWithOrganizations(
      <CampaignPreviewFrame
        campaignId={CAMPAIGN_ID}
        from={{ email: "news@acme.example", name: "Acme" }}
        html="<p>Hallo Welt</p>"
        organization={orgWithoutAddress}
        subject="Neuigkeiten"
        useServerPreview
      />
    );

    await expect
      .poll(() =>
        screen.getByTitle("Preview of the email").getAttribute("srcdoc")
      )
      .toContain("Angaben gemäß § 5 DDG");

    const srcdoc =
      screen.getByTitle("Preview of the email").getAttribute("srcdoc") ?? "";

    const unsubscribePos = srcdoc.indexOf("Abmelden");
    const placeholderPos = srcdoc.indexOf("Your postal address goes here");
    const legalPos = srcdoc.indexOf("Angaben gemäß § 5 DDG");

    fireEvent.click(screen.getByRole("button", { name: "Plain text" }));

    const preText = screen.getByText(/Hallo Welt/u).textContent;

    const textUnsubPos = preText.indexOf("Abmelden");
    const textPlaceholderPos = preText.indexOf("Your postal address goes here");
    const textLegalPos = preText.indexOf("Angaben gemäß § 5 DDG");

    expect({
      htmlHasLtrPlaceholder: srcdoc.includes('dir="ltr" lang="en"'),
      htmlOrderCorrect:
        unsubscribePos !== -1 &&
        placeholderPos > unsubscribePos &&
        legalPos > placeholderPos,
      textOrderCorrect:
        textUnsubPos !== -1 &&
        textPlaceholderPos > textUnsubPos &&
        textLegalPos > textPlaceholderPos,
    }).toStrictEqual({
      htmlHasLtrPlaceholder: true,
      htmlOrderCorrect: true,
      textOrderCorrect: true,
    });
  });
});
