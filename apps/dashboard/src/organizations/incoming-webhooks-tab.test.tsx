import { Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "./test-organizations.tsx";

const EnabledPatchSchema = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
});

const decodeEnabledPatch = Schema.decodeUnknownSync(EnabledPatchSchema);

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const WEBHOOKS_URL = `*/api/organizations/${ADMIN_ORG.id}/incoming-webhooks`;
const LISTS_URL = `*/api/organizations/${ADMIN_ORG.id}/lists`;

const TYPEFORM_HOOK = {
  authHeader: null,
  authMode: "hmac-typeform",
  captureMode: false,
  createdAt: "2026-12-19T08:00:00.000Z",
  enabled: true,
  endpointUrl:
    "https://mail.fernhill.co/api/webhooks/incoming/1.signedtoken.sig",
  id: "whk_01h455vb4pex5vsknk084sn02q",
  lastReceivedAt: "2026-12-19T09:58:00.000Z",
  mapping: {
    customFields: {},
    dynamicTagPath: null,
    emailPath: "form_response.answers[0].email",
    event: null,
    listId: "lst_01h455vb4pex5vsknk084sn02q",
    tagIds: [],
  },
  name: "Typeform waitlist signup",
  sampleCount: 2,
  updatedAt: "2026-12-19T09:58:00.000Z",
};

const UNMAPPED_HOOK = {
  authHeader: null,
  authMode: "hmac-calcom",
  captureMode: true,
  createdAt: "2026-12-19T08:30:00.000Z",
  enabled: false,
  endpointUrl:
    "https://mail.fernhill.co/api/webhooks/incoming/1.signedtoken2.sig",
  id: "whk_01h455vb4pex5vsknk084sn02r",
  lastReceivedAt: null,
  mapping: {
    customFields: {},
    dynamicTagPath: null,
    emailPath: null,
    event: null,
    listId: null,
    tagIds: [],
  },
  name: "Cal.com tasting bookings",
  sampleCount: 1,
  updatedAt: "2026-12-19T08:30:00.000Z",
};

describe("Organization settings: Incoming webhooks tab", () => {
  it("restricts incoming webhooks management to admins and owners", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      )
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="incoming-webhooks"
        organization={memberOrg}
      />
    );

    await expect(
      screen.findByText("Incoming webhooks are restricted")
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Add incoming webhook" })
    ).toBeNull();
  });

  it("shows the empty state and lets an admin create a webhook via ActionDialog", async () => {
    const createdPayloads: unknown[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.post(WEBHOOKS_URL, async ({ request }) => {
        createdPayloads.push(await request.json());

        return HttpResponse.json(UNMAPPED_HOOK, { status: 201 });
      })
    );

    const router = renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="incoming-webhooks"
        organization={ADMIN_ORG}
      />
    );

    await expect(
      screen.findByText("No incoming webhooks yet")
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Add incoming webhook" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Add incoming webhook",
    });

    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Webhook name" }),
      { target: { value: "Cal.com tasting bookings" } }
    );
    fireEvent.change(within(dialog).getByLabelText("Signing secret"), {
      target: { value: "cal_whsec_secret" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add webhook" })
    );

    await waitFor(() => {
      expect(createdPayloads).toHaveLength(1);
    });

    expect(createdPayloads[0]).toMatchObject({
      authMode: "hmac-typeform",
      name: "Cal.com tasting bookings",
      secret: "cal_whsec_secret",
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        `/settings/webhooks/${UNMAPPED_HOOK.id}`
      );
    });
  });

  it("renders rows with aligned switches, toggles enabled state, and disables toggle when unmapped", async () => {
    const updates: unknown[] = [];
    let currentHooks = [TYPEFORM_HOOK, UNMAPPED_HOOK];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOKS_URL, () => HttpResponse.json(currentHooks)),
      http.get(LISTS_URL, () =>
        HttpResponse.json([
          {
            confirmationEmail: {
              body: "Confirm",
              buttonLabel: "Confirm",
              providerConnectionId: null,
              subject: "Confirm",
            },
            createdAt: "2026-12-19T08:00:00.000Z",
            doubleOptIn: false,
            id: "lst_01h455vb4pex5vsknk084sn02q",
            lastImportedAt: null,
            lastSentAt: null,
            name: "Wholesale waitlist",
            signupFormUrl: null,
            subscriptions: {
              pending: 0,
              subscribed: 12,
              unsubscribed: 0,
            },
          },
        ])
      ),
      http.put(`${WEBHOOKS_URL}/${TYPEFORM_HOOK.id}`, async ({ request }) => {
        const body = decodeEnabledPatch(await request.json());
        updates.push(body);
        const updated = { ...TYPEFORM_HOOK, enabled: body.enabled ?? false };
        currentHooks = [updated, UNMAPPED_HOOK];

        return HttpResponse.json(updated);
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="incoming-webhooks"
        organization={ADMIN_ORG}
      />
    );

    await expect(
      screen.findByText("Subscribes to Wholesale waitlist")
    ).resolves.toBeDefined();

    const mappedSwitch = screen.getByRole("switch", {
      name: "Enable Typeform waitlist signup",
    });

    const unmappedSwitch = screen.getByRole("switch", {
      name: "Enable Cal.com tasting bookings",
    });

    expect({
      editButton: screen.getByRole("button", { name: "Edit" }) !== null,
      mapButton: screen.getByRole("button", { name: "Map fields" }) !== null,
      mappedChecked: mappedSwitch.getAttribute("aria-checked"),
      unmappedDisabled:
        unmappedSwitch.hasAttribute("disabled") ||
        unmappedSwitch.getAttribute("aria-disabled") === "true",
      unmappedSummary:
        screen.getByText("1 sample captured, email field not mapped yet") !==
        null,
    }).toStrictEqual({
      editButton: true,
      mapButton: true,
      mappedChecked: "true",
      unmappedDisabled: true,
      unmappedSummary: true,
    });

    fireEvent.click(mappedSwitch);

    await waitFor(() => {
      expect(updates).toStrictEqual([{ enabled: false }]);
    });
  });

  it("keeps the row switch focusable and scopes aria-busy to the toggled row, then returns focus after deleting the last webhook", async () => {
    const secondHook = {
      ...TYPEFORM_HOOK,
      enabled: false,
      id: "whk_01h455vb4pex5vsknk084sn01b",
      name: "Second hook",
    };

    let currentHooks = [TYPEFORM_HOOK, secondHook];
    let putCount = 0;

    const requestStarted = Deferred.makeUnsafe<undefined>();
    const pendingToggle = Deferred.makeUnsafe<undefined>();

    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json(currentHooks)),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.put(`${WEBHOOKS_URL}/${TYPEFORM_HOOK.id}`, async ({ request }) => {
        putCount += 1;
        Deferred.doneUnsafe(requestStarted, Effect.succeed(undefined));
        const body = decodeEnabledPatch(await request.json());

        await Effect.runPromise(Deferred.await(pendingToggle));

        const updated = { ...TYPEFORM_HOOK, enabled: body.enabled ?? false };
        currentHooks = [updated, secondHook];

        return HttpResponse.json(updated);
      }),
      http.delete(`${WEBHOOKS_URL}/${TYPEFORM_HOOK.id}`, () => {
        currentHooks = [];

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="incoming-webhooks"
        organization={ADMIN_ORG}
      />
    );

    const mappedSwitch = await screen.findByRole("switch", {
      name: "Enable Typeform waitlist signup",
    });

    const secondSwitch = screen.getByRole("switch", {
      name: "Enable Second hook",
    });

    mappedSwitch.focus();
    fireEvent.click(mappedSwitch);

    await Effect.runPromise(Deferred.await(requestStarted));
    await expect
      .poll(() => mappedSwitch.getAttribute("aria-busy"))
      .toBe("true");

    fireEvent.click(mappedSwitch);
    expect({
      active: document.activeElement === mappedSwitch,
      disabled: mappedSwitch.hasAttribute("disabled"),
      putCount,
      secondBusy: secondSwitch.getAttribute("aria-busy"),
    }).toStrictEqual({
      active: true,
      disabled: false,
      putCount: 1,
      secondBusy: null,
    });

    Deferred.doneUnsafe(pendingToggle, Effect.succeed(undefined));

    await waitFor(() => {
      expect({
        busy: mappedSwitch.getAttribute("aria-busy"),
        checked: mappedSwitch.getAttribute("aria-checked"),
      }).toStrictEqual({ busy: null, checked: "false" });
    });

    const moreActionsButton = screen.getByRole("button", {
      name: "More actions for Typeform waitlist signup",
    });

    fireEvent.click(moreActionsButton);

    const deleteItem = await screen.findByRole("menuitem", {
      name: "Delete webhook",
    });

    fireEvent.click(deleteItem);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete incoming webhook",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete webhook" })
    );

    await expect(
      screen.findByText("No incoming webhooks yet")
    ).resolves.toBeDefined();
  });

  it("clears custom header errors when switching presets and resets create error on edit", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(WEBHOOKS_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.post(WEBHOOKS_URL, () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="incoming-webhooks"
        organization={ADMIN_ORG}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Add incoming webhook" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Add incoming webhook",
    });

    fireEvent.change(within(dialog).getByLabelText("Webhook name"), {
      target: { value: "Signup hook" },
    });

    const presetSelect = within(dialog).getByRole("combobox", {
      name: "Signature verification",
    });

    fireEvent.click(presetSelect);

    const customOption = await screen.findByRole("option", {
      name: "Custom HMAC (X-Webhook-Signature)",
    });

    fireEvent.pointerDown(customOption, { pointerType: "mouse" });
    fireEvent.pointerUp(customOption, { pointerType: "mouse" });
    fireEvent.click(customOption);

    fireEvent.change(within(dialog).getByLabelText("Header name"), {
      target: { value: "bad header!" },
    });
    fireEvent.change(within(dialog).getByLabelText("Signing secret"), {
      target: { value: "test-secret-aaaa" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add webhook" })
    );

    await within(dialog).findByText(
      "Header names can contain only letters, numbers, and hyphens."
    );

    fireEvent.click(presetSelect);

    const typeformOption = await screen.findByRole("option", {
      name: "Typeform (Typeform-Signature)",
    });

    fireEvent.pointerDown(typeformOption, { pointerType: "mouse" });
    fireEvent.pointerUp(typeformOption, { pointerType: "mouse" });
    fireEvent.click(typeformOption);

    await waitFor(() => {
      expect(
        within(dialog).queryByText(
          "Header names can contain only letters, numbers, and hyphens."
        )
      ).toBeNull();
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add webhook" })
    );

    await within(dialog).findByText(
      "Mailquilt couldn’t create that incoming webhook. Check your connection, then try again."
    );

    fireEvent.change(within(dialog).getByLabelText("Webhook name"), {
      target: { value: "Signup hook 2" },
    });

    await waitFor(() => {
      expect(
        within(dialog).queryByText(
          "Mailquilt couldn’t create that incoming webhook. Check your connection, then try again."
        )
      ).toBeNull();
    });
  });

  it("surfaces toggle errors via problem toast without inline banners, omits duplicate edit menu item, and clears the toast on delete", async () => {
    let deleted = false;

    server.use(
      organizationsHandler([ACME]),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(WEBHOOKS_URL, () =>
        HttpResponse.json(deleted ? [] : [TYPEFORM_HOOK])
      ),
      http.put(`${WEBHOOKS_URL}/${TYPEFORM_HOOK.id}`, () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.delete(`${WEBHOOKS_URL}/${TYPEFORM_HOOK.id}`, () => {
        deleted = true;

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderWithOrganizations(
      <OrganizationSettingsPage
        activeTab="incoming-webhooks"
        organization={ADMIN_ORG}
      />
    );

    const toggle = await screen.findByRole("switch", {
      name: "Enable Typeform waitlist signup",
    });

    fireEvent.click(toggle);

    await expect(
      screen.findByText("Mailquilt couldn’t update that webhook. Try again.")
    ).resolves.toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "More actions for Typeform waitlist signup",
      })
    );
    expect(
      screen.queryByRole("menuitem", { name: "Edit and map fields" })
    ).toBeNull();
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete webhook" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete incoming webhook",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete webhook" })
    );

    await expect(
      screen.findByText("No incoming webhooks yet")
    ).resolves.toBeDefined();
    await waitFor(() => {
      expect(
        screen.queryByText("Mailquilt couldn’t update that webhook. Try again.")
      ).toBeNull();
    });
  });
});
