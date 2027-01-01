import { ContactField, ContactIdSchema, Organization } from "@repo/domain";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { useRenameList, useSegments, useUpdateList } from "./audience-api.ts";
import {
  AUDIENCE_LIST_ID,
  AUDIENCE_OTHER_LIST_ID,
  makeContactFixture,
  makeListFixture,
} from "./audience.fixture.ts";
import { ContactDetailPage } from "./contacts/contact-detail-page.tsx";
import type { ContactSearch } from "./contacts/contact-search.ts";
import { FieldFilterDialog } from "./contacts/field-filter-dialog.tsx";
import { SegmentImpactNotice } from "./segments/segment-impact-notice.tsx";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);
const decodeField = Schema.decodeUnknownSync(ContactField);

const FailingSegmentsNotice = () => {
  const segmentsQuery = useSegments(ORG.id);

  if (segmentsQuery.isPending) {
    return null;
  }

  return (
    <SegmentImpactNotice
      itemNoun="tag"
      matches={() => false}
      segmentsQuery={segmentsQuery}
    />
  );
};

describe("audience regressions", () => {
  afterEach(cleanup);

  it("invalidates contactsKey when useUpdateList and useRenameList succeed", async () => {
    const updatedList = makeListFixture({ name: "Renamed weekly" });

    server.use(
      http.put("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(updatedList)
      )
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result: updateHook } = renderHook(
      () => useUpdateList(ORG.id, AUDIENCE_LIST_ID),
      { wrapper }
    );

    await updateHook.current.mutateAsync({
      doubleOptIn: false,
      name: "Renamed weekly",
    });

    const { result: renameHook } = renderHook(() => useRenameList(ORG.id), {
      wrapper,
    });

    await renameHook.current.mutateAsync({
      doubleOptIn: false,
      listId: AUDIENCE_LIST_ID,
      name: "Renamed weekly",
    });

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => call[0]?.queryKey
    );

    const expectedContactsKey = [
      "organizations",
      ORG.id,
      "audience",
      "contacts",
    ];

    expect(
      invalidatedKeys.filter(
        (key) => JSON.stringify(key) === JSON.stringify(expectedContactsKey)
      )
    ).toHaveLength(2);
  });

  it("preserves leading and trailing whitespace for text fields in FieldFilterDialog", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    const onApply = vi.fn<(next: Partial<ContactSearch>) => void>();

    const textField = decodeField({
      createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00.000Z"),
      id: "fld_01h455vb4pex5vsknk084sn02q",
      key: "note",
      name: "Note",
      type: "text",
    });

    renderWithOrganizations(
      <FieldFilterDialog
        fields={[textField]}
        finalFocus={{ current: null }}
        onApply={onApply}
        onOpenChange={() => {}}
        open
      />
    );

    const valueInput = await screen.findByLabelText("Value");

    fireEvent.change(valueInput, { target: { value: "  vip  " } });
    fireEvent.submit(valueInput.closest("form") ?? document.body);

    expect(onApply).toHaveBeenCalledWith({
      fieldKey: "note",
      fieldOp: undefined,
      fieldValue: "  vip  ",
    });
  });

  it("offers Try again inside SegmentImpactNotice when segments fail to load", async () => {
    let attempts = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/segments", () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json(
            { _tag: "ServiceUnavailable" },
            { status: 503 }
          );
        }

        return HttpResponse.json([]);
      })
    );

    renderWithOrganizations(<FailingSegmentsNotice />);

    const retry = await screen.findByRole("button", { name: "Try again" });

    fireEvent.click(retry);

    await waitFor(() => {
      expect(attempts).toBe(2);
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("disables sibling Resend confirmation buttons while one resend is in flight", async () => {
    const resendGate = Promise.withResolvers<undefined>();

    const contact = makeContactFixture({
      subscriptions: [
        {
          consentExpiresAt: null,
          consentSource: null,
          legalBasis: "express",
          consentedAt: null,
          createdAt: "2026-12-01T09:00:00.000Z",
          listId: AUDIENCE_LIST_ID,
          listName: "First list",
          status: "pending",
          updatedAt: "2026-12-01T09:00:00.000Z",
        },
        {
          consentExpiresAt: null,
          consentSource: null,
          legalBasis: "express",
          consentedAt: null,
          createdAt: "2026-12-01T09:00:00.000Z",
          listId: AUDIENCE_OTHER_LIST_ID,
          listName: "Second list",
          status: "pending",
          updatedAt: "2026-12-01T09:00:00.000Z",
        },
      ],
    });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(contact)
      ),
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/consent-events",
        () => HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          makeListFixture({ id: AUDIENCE_LIST_ID, name: "First list" }),
          makeListFixture({ id: AUDIENCE_OTHER_LIST_ID, name: "Second list" }),
        ])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation",
        async () => {
          await resendGate.promise;

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(
      <ContactDetailPage
        contactId={ContactIdSchema.make(contact.id)}
        organization={ORG}
      />
    );

    const firstResend = await screen.findByRole("button", {
      name: "Resend confirmation for First list",
    });

    const secondResend = screen.getByRole("button", {
      name: "Resend confirmation for Second list",
    });

    fireEvent.click(firstResend);

    await waitFor(() => {
      expect(secondResend.hasAttribute("disabled")).toBeTruthy();
    });

    resendGate.resolve(undefined);
  });
});
