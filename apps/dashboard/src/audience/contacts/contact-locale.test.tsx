import { ContactIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ContactDetailPage } from "./contact-detail-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const ContactLocaleUpdatePayload = Schema.Struct({
  locale: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const decodeContactLocaleUpdate = Schema.decodeUnknownSync(
  ContactLocaleUpdatePayload
);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const BASE_CONTACT = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-03-18T09:00:00.000Z",
  email: "maya.lin@fernhillcoffee.com",
  emailFrequency: "all",
  engagement: {
    bounced: 0,
    clicked: 2,
    complained: 0,
    humanClicked: 2,
    humanOpened: 4,
    lastClickedAt: "2026-11-09T09:00:00.000Z",
    lastHumanClickedAt: "2026-11-09T09:00:00.000Z",
    lastHumanOpenedAt: "2026-11-14T09:00:00.000Z",
    lastOpenedAt: "2026-11-14T09:00:00.000Z",
    lastSentAt: "2026-11-14T09:00:00.000Z",
    opened: 4,
    sent: 6,
    unsubscribed: 0,
  },
  fields: {},
  id: CONTACT_ID,
  locale: null,
  optedOutAt: null,
  openPixelAllowed: null,
  clickProfilingAllowed: null,
  snoozedUntil: null,
  subscriptions: [],
  suppression: null,
  tags: [],
};

const setupContactHandlers = () => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/organizations/:organizationId/lists", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/contact-fields", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/tags", () =>
      HttpResponse.json([])
    ),
    http.get(
      "*/api/organizations/:organizationId/contacts/:contactId/events",
      () => HttpResponse.json({ events: [], next: null })
    ),
    http.get(
      "*/api/organizations/:organizationId/contacts/:contactId/consent-events",
      () => HttpResponse.json([])
    ),
    http.get(
      "*/api/organizations/:organizationId/contacts/:contactId/activity",
      () => HttpResponse.json({ items: [], next: null })
    )
  );
};

describe("Contact preferred language", () => {
  it("instant-saves preferred language on selection and clears immediately with RTL isolation", async () => {
    const payloads: { locale?: string | null }[] = [];
    let currentLocale: string | null = null;

    setupContactHandlers();
    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json({ ...BASE_CONTACT, locale: currentLocale })
      ),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        async ({ request }) => {
          const payload = decodeContactLocaleUpdate(await request.json());
          payloads.push(payload);
          currentLocale = payload.locale ?? null;

          return HttpResponse.json({
            ...BASE_CONTACT,
            locale: currentLocale,
          });
        }
      )
    );

    renderWithOrganizations(
      <ContactDetailPage contactId={CONTACT_ID} organization={organization} />
    );

    const section = await screen.findByRole("region", {
      name: "Preferred language",
    });

    const initialControls = {
      hasClear:
        within(section).queryByRole("button", { name: "Clear" }) !== null,
      hasSave:
        within(section).queryByRole("button", { name: "Save changes" }) !==
        null,
    };

    fireEvent.click(
      within(section).getByRole("button", { name: /Preferred language/u })
    );

    const search = await screen.findByRole("combobox", {
      name: "Search preferred language",
    });

    fireEvent.change(search, { target: { value: "Arabic" } });
    fireEvent.click(await screen.findByRole("option", { name: /Arabic/u }));

    await screen.findByText("Saved preferred language (ar)");

    const trigger = within(section).getByRole("button", {
      name: /Preferred language/u,
    });

    const bdi = trigger.querySelector("bdi");

    expect({
      bdiDir: bdi?.getAttribute("dir"),
      bdiText: bdi?.textContent,
      hasRtlChip: within(section).queryByText("RTL") !== null,
      initialControls,
      payloads: [...payloads],
    }).toStrictEqual({
      bdiDir: "rtl",
      bdiText: "العربية",
      hasRtlChip: true,
      initialControls: { hasClear: false, hasSave: false },
      payloads: [{ locale: "ar" }],
    });

    fireEvent.click(within(section).getByRole("button", { name: "Clear" }));

    await screen.findByText("Cleared preferred language");
    expect({
      hasClear:
        within(section).queryByRole("button", { name: "Clear" }) !== null,
      payloads,
    }).toStrictEqual({
      hasClear: false,
      payloads: [{ locale: "ar" }, { locale: null }],
    });
  });

  it("reverts preferred language selection and shows an error toast when saving fails", async () => {
    setupContactHandlers();
    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json({ ...BASE_CONTACT, locale: "de" })
      ),
      http.put("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(
          { _tag: "InternalServerError", message: "boom" },
          { status: 500 }
        )
      )
    );

    renderWithOrganizations(
      <ContactDetailPage contactId={CONTACT_ID} organization={organization} />
    );

    const section = await screen.findByRole("region", {
      name: "Preferred language",
    });

    fireEvent.click(
      within(section).getByRole("button", { name: /Preferred language/u })
    );

    const search = await screen.findByRole("combobox", {
      name: "Search preferred language",
    });

    fireEvent.change(search, { target: { value: "French" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /French — Français \(fr\)/u })
    );

    await screen.findByText(
      "Mailquilt couldn’t save the preferred language. Try again."
    );

    const trigger = within(section).getByRole("button", {
      name: /Preferred language/u,
    });

    expect(trigger.textContent).toContain("German");
  });
});
