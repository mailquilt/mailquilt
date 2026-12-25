import { IncomingWebhookIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { IncomingWebhookDetailPage } from "./incoming-webhook-page.tsx";
import { ACME, renderWithOrganizations } from "./test-organizations.tsx";

const decodeJsonObject = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, Schema.Json)
);

const ADMIN_ORG = Schema.decodeUnknownSync(Organization)(ACME);

const WEBHOOK_ID = IncomingWebhookIdSchema.make(
  "whk_01h455vb4pex5vsknk084sn02q"
);

const WEBHOOK_URL = `*/api/organizations/${ADMIN_ORG.id}/incoming-webhooks/${WEBHOOK_ID}`;
const DELIVERIES_URL = `${WEBHOOK_URL}/deliveries`;
const SAMPLES_URL = `${WEBHOOK_URL}/samples`;
const LISTS_URL = `*/api/organizations/${ADMIN_ORG.id}/lists`;
const TAGS_URL = `*/api/organizations/${ADMIN_ORG.id}/tags`;
const FIELDS_URL = `*/api/organizations/${ADMIN_ORG.id}/contact-fields`;

const SAMPLE_WEBHOOK = {
  authHeader: null,
  authMode: "hmac-typeform",
  captureMode: false,
  createdAt: "2026-12-19T08:00:00.000Z",
  enabled: true,
  endpointUrl:
    "https://mail.fernhill.co/api/webhooks/incoming/1.signedtoken.sig",
  id: WEBHOOK_ID,
  lastReceivedAt: "2026-12-19T09:58:00.000Z",
  mapping: {
    customFields: {},
    dynamicTagPath: null,
    emailPath: "form_response.answers[0].email",
    event: null,
    listId: null,
    tagIds: [],
  },
  name: "Typeform waitlist signup",
  sampleCount: 1,
  updatedAt: "2026-12-19T09:58:00.000Z",
};

const CAPTURED_SAMPLES = [
  {
    expiresAt: "2026-12-20T09:58:00.000Z",
    id: "whs_01h455vb4pex5vsknk084sn02q",
    payload: {
      form_response: {
        answers: [{ email: "priya.nair@fernhill.co" }, { text: "Priya" }],
      },
    },
    receivedAt: "2026-12-19T09:58:00.000Z",
    sizeBytes: 128,
    webhookId: WEBHOOK_ID,
  },
];

const clickHeaderSave = () => {
  const [headerSave] = screen.getAllByRole("button", { name: "Save webhook" });

  expect(headerSave).toBeDefined();

  if (headerSave !== undefined) {
    fireEvent.click(headerSave);
  }
};

describe("Incoming webhook detail & visual JSON-path mapper (Direction B)", () => {
  it("renders Direction B sections, scrollable sample viewer, Browse path picker, live preview, and saves updated mapping", async () => {
    const savedPayloads: unknown[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () => HttpResponse.json(SAMPLE_WEBHOOK)),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-19T08:00:00.000Z",
            id: "fld_01h455vb4pex5vsknk084sn02q",
            key: "first_name",
            name: "First name",
            type: "text",
          },
        ])
      ),
      http.put(WEBHOOK_URL, async ({ request }) => {
        const body = decodeJsonObject(await request.json());
        savedPayloads.push(body);

        return HttpResponse.json({
          ...SAMPLE_WEBHOOK,
          ...body,
        });
      })
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    const sampleViewer = await screen.findByLabelText(
      "Captured sample JSON fields"
    );

    expect({
      hasMaxHeight: sampleViewer.className.includes("max-h-72"),
      hasOverflowY: sampleViewer.className.includes("overflow-y-auto"),
      hasTitle:
        screen.getByRole("heading", { name: "Typeform waitlist signup" }) !==
        null,
      livePreview: screen.getByText("priya.nair@fernhill.co") !== null,
    }).toStrictEqual({
      hasMaxHeight: true,
      hasOverflowY: true,
      hasTitle: true,
      livePreview: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Add custom field" }));

    const contactSection = screen.getByRole("region", {
      name: "Contact fields",
    });

    const browseButtons = within(contactSection).getAllByRole("button", {
      name: "Browse",
    });

    const [, secondBrowse] = browseButtons;
    expect(secondBrowse).toBeDefined();

    if (secondBrowse !== undefined) {
      fireEvent.click(secondBrowse);
    }

    const pickerDialog = await screen.findByRole("dialog", {
      name: "Pick a field for first_name",
    });

    fireEvent.click(
      within(pickerDialog).getByRole("button", { name: /Priya/u })
    );

    expect(
      screen.getByRole("textbox", { name: "Path for first_name" })
    ).toHaveProperty("value", "form_response.answers[1].text");

    clickHeaderSave();

    await waitFor(() => {
      expect(savedPayloads).toHaveLength(1);
    });

    expect(savedPayloads[0]).toMatchObject({
      enabled: true,
      mapping: {
        customFields: {
          first_name: "form_response.answers[1].text",
        },
        emailPath: "form_response.answers[0].email",
      },
      name: "Typeform waitlist signup",
    });
  });

  it("shows waiting state when no samples are captured and blocks invalid JSON paths before saving", async () => {
    let saves = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () =>
        HttpResponse.json({
          ...SAMPLE_WEBHOOK,
          captureMode: true,
          enabled: false,
          mapping: {
            ...SAMPLE_WEBHOOK.mapping,
            emailPath: null,
          },
          sampleCount: 0,
        })
      ),
      http.get(SAMPLES_URL, () => HttpResponse.json([])),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([])),
      http.put(WEBHOOK_URL, () => {
        saves += 1;

        return HttpResponse.json(SAMPLE_WEBHOOK);
      })
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    await expect(
      screen.findByText("Waiting for a sample payload")
    ).resolves.toBeDefined();

    const emailInput = screen.getByRole("textbox", { name: "Email JSON path" });
    fireEvent.change(emailInput, { target: { value: "a.__proto__.email" } });

    clickHeaderSave();

    await expect(
      screen.findByText('Property "__proto__" is not allowed in a JSON path.')
    ).resolves.toBeDefined();
    expect(emailInput.className).toContain("!ring-kumo-danger");
    expect(saves).toBe(0);
  });

  it("opens the write-only Rotate signing secret ActionDialog and rotates the secret", async () => {
    const rotatedPayloads: unknown[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () => HttpResponse.json(SAMPLE_WEBHOOK)),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([])),
      http.post(`${WEBHOOK_URL}/rotate-secret`, async ({ request }) => {
        rotatedPayloads.push(await request.json());

        return HttpResponse.json(SAMPLE_WEBHOOK);
      })
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    await screen.findByRole("heading", { name: "Typeform waitlist signup" });

    fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Rotate signing secret",
    });

    fireEvent.change(within(dialog).getByLabelText("New signing secret"), {
      target: { value: "new-test-secret" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Rotate secret" })
    );

    await waitFor(() => {
      expect(rotatedPayloads).toStrictEqual([{ secret: "new-test-secret" }]);
    });
  });

  it("gates the detail form on supporting queries so a slow or failed lists fetch cannot wipe listId on save", async () => {
    let listRequests = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () =>
        HttpResponse.json({
          ...SAMPLE_WEBHOOK,
          mapping: {
            ...SAMPLE_WEBHOOK.mapping,
            listId: "lst_01h455vb4pex5vsknk084sn02q",
          },
        })
      ),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => {
        listRequests += 1;

        if (listRequests === 1) {
          return HttpResponse.json({ message: "Boom" }, { status: 500 });
        }

        return HttpResponse.json([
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
        ]);
      }),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([]))
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    await expect(
      screen.findByText("Incoming webhook details didn’t load")
    ).resolves.toBeDefined();
    expect(
      screen.queryAllByRole("button", { name: "Save webhook" })
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(
      screen.findAllByRole("button", { name: "Save webhook" })
    ).resolves.toHaveLength(1);
    expect(screen.getByText("Wholesale waitlist")).toBeDefined();
  });

  it("validates reserved event property keys, wires aria-describedby, focuses the invalid input, and clears errors on edit", async () => {
    let saves = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () =>
        HttpResponse.json({
          ...SAMPLE_WEBHOOK,
          mapping: {
            ...SAMPLE_WEBHOOK.mapping,
            event: {
              name: "waitlist_submitted",
              properties: {},
            },
            tagIds: ["tag_01h455vb4pex5vsknk084sn02q"],
          },
        })
      ),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () =>
        HttpResponse.json([
          {
            contactCount: 4,
            createdAt: "2026-12-19T08:00:00.000Z",
            id: "tag_01h455vb4pex5vsknk084sn02q",
            name: "Waitlist",
          },
        ])
      ),
      http.get(FIELDS_URL, () => HttpResponse.json([])),
      http.put(WEBHOOK_URL, () => {
        saves += 1;

        return HttpResponse.json(SAMPLE_WEBHOOK);
      })
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    await screen.findByRole("heading", { name: "Typeform waitlist signup" });

    const removeTagButton = screen.getByRole("button", {
      name: "Remove Waitlist",
    });

    expect(removeTagButton.className).toContain("size-6");

    const createAutomationLink = screen.getByRole("link", {
      name: "Create automation for this event",
    });

    expect(createAutomationLink.getAttribute("href")).toBe(
      "/automations?event=waitlist_submitted"
    );

    fireEvent.click(screen.getByRole("button", { name: "Add property" }));

    const propKeyInput = screen.getByRole("textbox", {
      name: "Event property name 1",
    });

    const propPathInput = screen.getByRole("textbox", {
      name: "Path for event property 1",
    });

    fireEvent.change(propKeyInput, { target: { value: "__proto__" } });
    fireEvent.change(propPathInput, {
      target: { value: "form_response.answers[1].text" },
    });

    clickHeaderSave();

    const errorMessage = await screen.findByText(
      "Use a valid property name (at most 128 characters, not a reserved name)."
    );

    expect({
      describedByMatches:
        propKeyInput.getAttribute("aria-describedby") === errorMessage.id,
      focusedKeyInput: document.activeElement === propKeyInput,
      keyInvalid: propKeyInput.getAttribute("aria-invalid"),
      pathInvalid: propPathInput.getAttribute("aria-invalid"),
      saves,
    }).toStrictEqual({
      describedByMatches: true,
      focusedKeyInput: true,
      keyInvalid: "true",
      pathInvalid: null,
      saves: 0,
    });

    fireEvent.change(propKeyInput, { target: { value: "first_name" } });

    expect(
      screen.queryByText(
        "Use a valid property name (at most 128 characters, not a reserved name)."
      )
    ).toBeNull();

    const guideLink = screen.getByRole("link", {
      name: "Read the guide (opens in a new tab)",
    });

    expect({
      href: guideLink.getAttribute("href"),
      rel: guideLink.getAttribute("rel"),
      target: guideLink.getAttribute("target"),
    }).toStrictEqual({
      href: "https://mailquilt.com/docs/guides/events-and-incoming-webhooks",
      rel: "noopener noreferrer",
      target: "_blank",
    });
  });

  it("renders recent delivery log entries and indicates auto-refresh while capture mode is active", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () =>
        HttpResponse.json({
          ...SAMPLE_WEBHOOK,
          captureMode: true,
        })
      ),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () =>
        HttpResponse.json([
          {
            detail: "Signature or shared secret verification failed.",
            httpStatus: 401,
            id: "whd_01h455vb4pex5vsknk084sn02q",
            outcome: "auth_failed",
            receivedAt: "2026-12-19T10:00:00.000Z",
            webhookId: WEBHOOK_ID,
          },
          {
            detail:
              "Mapped email path did not resolve to a valid email address.",
            httpStatus: 200,
            id: "whd_01h455vb4pex5vsknk084sn02r",
            outcome: "skipped",
            receivedAt: "2026-12-19T09:59:00.000Z",
            webhookId: WEBHOOK_ID,
          },
        ])
      ),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([]))
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    const logList = await screen.findByRole("list", {
      name: "Recent webhook deliveries",
    });

    expect(within(logList).getByText("Auth failed")).toBeDefined();
    expect(within(logList).getByText("Skipped")).toBeDefined();
    expect(within(logList).getByText("HTTP 401")).toBeDefined();
    expect(screen.getByText("Auto-refreshing every 3s")).toBeDefined();
  });

  it("shows a loader without empty-state copy or (0) count while deliveries are still pending", async () => {
    const { promise: deliveriesGate, resolve: releaseDeliveries } =
      Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () => HttpResponse.json(SAMPLE_WEBHOOK)),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, async () => {
        await deliveriesGate;

        return HttpResponse.json([]);
      }),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([]))
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    await screen.findByRole("heading", { name: "Typeform waitlist signup" });

    expect({
      emptyCopy: screen.queryByText("No delivery attempts recorded yet."),
      heading: screen.getByText("Delivery log") !== null,
      loader: screen.getByText("Loading recent deliveries") !== null,
      zeroHeading: screen.queryByText("Delivery log (0)"),
    }).toStrictEqual({
      emptyCopy: null,
      heading: true,
      loader: true,
      zeroHeading: null,
    });

    releaseDeliveries(undefined);

    await expect(
      screen.findByText("No delivery attempts recorded yet.")
    ).resolves.toBeDefined();
    expect(screen.getByText("Delivery log (0)")).toBeDefined();
  });

  it("rejects duplicate event property keys inline instead of silently overwriting on save", async () => {
    let saved = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () => HttpResponse.json(SAMPLE_WEBHOOK)),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([])),
      http.put(WEBHOOK_URL, () => {
        saved += 1;

        return HttpResponse.json(SAMPLE_WEBHOOK);
      })
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    await screen.findByRole("heading", { name: "Typeform waitlist signup" });

    fireEvent.change(screen.getByLabelText("Event name"), {
      target: { value: "form_submitted" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add property" }));
    fireEvent.click(screen.getByRole("button", { name: "Add property" }));

    const [firstKey, secondKey] = screen.getAllByPlaceholderText("monthly_kg");

    const [firstPath, secondPath] = screen.getAllByPlaceholderText(
      "form_response.answers[4].number"
    );

    if (
      firstKey === undefined ||
      secondKey === undefined ||
      firstPath === undefined ||
      secondPath === undefined
    ) {
      throw new Error("Expected two event property rows");
    }

    fireEvent.change(firstKey, { target: { value: "plan" } });
    fireEvent.change(firstPath, { target: { value: "data.plan" } });
    fireEvent.change(secondKey, { target: { value: "plan" } });
    fireEvent.change(secondPath, { target: { value: "data.tier" } });

    const [saveButton] = screen.getAllByRole("button", {
      name: "Save webhook",
    });

    if (saveButton === undefined) {
      throw new Error("Expected Save webhook button");
    }

    fireEvent.click(saveButton);

    await expect(
      screen.findByText("This event property is already mapped above.")
    ).resolves.toBeDefined();
    expect(saved).toBe(0);
  });

  it("flips enabled off and saves cleanly when clearing the Email JSON path on an enabled webhook", async () => {
    let savedPayload: Record<string, Schema.Json> | undefined;

    const enabledWebhook = {
      ...SAMPLE_WEBHOOK,
      enabled: true,
      mapping: {
        ...SAMPLE_WEBHOOK.mapping,
        emailPath: "form_response.answers[0].email",
      },
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () => HttpResponse.json(enabledWebhook)),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([])),
      http.put(WEBHOOK_URL, async ({ request }) => {
        savedPayload = decodeJsonObject(await request.json());

        return HttpResponse.json({
          ...enabledWebhook,
          enabled: false,
          mapping: { ...enabledWebhook.mapping, emailPath: null },
        });
      })
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    const emailInput = await screen.findByLabelText("Email JSON path");

    fireEvent.change(emailInput, { target: { value: "" } });

    const [saveButton] = screen.getAllByRole("button", {
      name: "Save webhook",
    });

    if (saveButton === undefined) {
      throw new Error("Expected Save webhook button");
    }

    fireEvent.click(saveButton);

    await expect(
      screen.findByText("Saved incoming webhook")
    ).resolves.toBeDefined();
    expect(savedPayload).toMatchObject({
      enabled: false,
      mapping: { emailPath: null },
    });
  });

  it("preserves domain schema name errors and clears header errors when switching auth preset", async () => {
    const customWebhook = {
      ...SAMPLE_WEBHOOK,
      authHeader: "X-Custom-Sig",
      authMode: "hmac-custom" as const,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () => HttpResponse.json(customWebhook)),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([]))
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    const nameInput = await screen.findByLabelText("Webhook name");
    const headerInput = screen.getByLabelText("Header name");

    fireEvent.change(nameInput, { target: { value: "a".repeat(200) } });
    fireEvent.change(headerInput, { target: { value: "bad header!" } });

    const [saveButton] = screen.getAllByRole("button", {
      name: "Save webhook",
    });

    if (saveButton === undefined) {
      throw new Error("Expected Save webhook button");
    }

    fireEvent.click(saveButton);

    await screen.findByText("Use at most 120 characters.");
    expect(
      screen.getByText(
        "Header names can contain only letters, numbers, and hyphens."
      )
    ).toBeDefined();

    const presetSelect = screen.getByRole("combobox", {
      name: "Signature preset",
    });

    fireEvent.click(presetSelect);

    const typeformOption = await screen.findByRole("option", {
      name: "Typeform (Typeform-Signature)",
    });

    fireEvent.pointerDown(typeformOption, { pointerType: "mouse" });
    fireEvent.pointerUp(typeformOption, { pointerType: "mouse" });
    fireEvent.click(typeformOption);

    await waitFor(() => {
      expect(
        screen.queryByText(
          "Header names can contain only letters, numbers, and hyphens."
        )
      ).toBeNull();
    });
  });

  it("syncs clean webhook drafts on background refetch while keeping unsaved edits", async () => {
    let serverName = "Initial hook";

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () =>
        HttpResponse.json({ ...SAMPLE_WEBHOOK, name: serverName })
      ),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([]))
    );

    const queryClient = createTestQueryClient();

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />,
      { queryClient }
    );

    const nameInput =
      await screen.findByLabelText<HTMLInputElement>("Webhook name");

    expect(nameInput.value).toBe("Initial hook");

    serverName = "Refetched clean hook";
    await queryClient.invalidateQueries({
      queryKey: ["organizations", ACME.id, "incoming-webhooks", WEBHOOK_ID],
    });

    await expect.poll(() => nameInput.value).toBe("Refetched clean hook");

    fireEvent.change(nameInput, { target: { value: "My local edit" } });
    serverName = "Server edit while dirty";
    await queryClient.invalidateQueries({
      queryKey: ["organizations", ACME.id, "incoming-webhooks", WEBHOOK_ID],
    });

    await expect(
      screen.findByRole("heading", { name: "Server edit while dirty" })
    ).resolves.toBeDefined();
    expect(nameInput.value).toBe("My local edit");
  });

  it("surfaces exact max-length schema errors for >64-char header and event names", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () =>
        HttpResponse.json({
          ...SAMPLE_WEBHOOK,
          authHeader: "X-Custom-Sig",
          authMode: "hmac-custom",
        })
      ),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () => HttpResponse.json([]))
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    const headerInput = await screen.findByLabelText("Header name");
    const eventInput = screen.getByLabelText("Event name");

    fireEvent.change(headerInput, {
      target: { value: `X-${"A".repeat(64)}` },
    });
    fireEvent.change(eventInput, {
      target: { value: `event_${"a".repeat(64)}` },
    });

    const [saveButton] = screen.getAllByRole("button", {
      name: "Save webhook",
    });

    if (saveButton === undefined) {
      throw new Error("Expected Save webhook button");
    }

    fireEvent.click(saveButton);

    const errors = await screen.findAllByText("Use at most 64 characters.");

    expect(errors).toHaveLength(2);
  });

  it("marks and focuses the custom field picker trigger when duplicate custom fields are mapped", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(WEBHOOK_URL, () =>
        HttpResponse.json({
          ...SAMPLE_WEBHOOK,
          mapping: {
            ...SAMPLE_WEBHOOK.mapping,
            customFields: { company: "data.company" },
          },
        })
      ),
      http.get(SAMPLES_URL, () => HttpResponse.json(CAPTURED_SAMPLES)),
      http.get(DELIVERIES_URL, () => HttpResponse.json([])),
      http.get(LISTS_URL, () => HttpResponse.json([])),
      http.get(TAGS_URL, () => HttpResponse.json([])),
      http.get(FIELDS_URL, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-19T08:00:00.000Z",
            id: "fld_01h455vb4pex5vsknk084sn02q",
            key: "company",
            name: "Company",
            type: "text",
          },
          {
            createdAt: "2026-12-19T08:00:00.000Z",
            id: "fld_01h455vb4pex5vsknk084sn02r",
            key: "role",
            name: "Role",
            type: "text",
          },
        ])
      )
    );

    renderWithOrganizations(
      <IncomingWebhookDetailPage
        organization={ADMIN_ORG}
        webhookId={WEBHOOK_ID}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Add custom field" })
    );

    const secondTrigger = await screen.findByRole("button", {
      name: /Custom field 2/u,
    });

    fireEvent.click(secondTrigger);

    const companyOption = await screen.findByRole("option", {
      name: /Company/u,
    });

    fireEvent.click(companyOption);

    const [saveButton] = screen.getAllByRole("button", {
      name: "Save webhook",
    });

    if (saveButton === undefined) {
      throw new Error("Expected Save webhook button");
    }

    fireEvent.click(saveButton);

    await screen.findByText("This custom field is already mapped above.");
    expect(secondTrigger.getAttribute("aria-invalid")).toBe("true");
    expect(secondTrigger.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.activeElement).toBe(secondTrigger);
  });
});
