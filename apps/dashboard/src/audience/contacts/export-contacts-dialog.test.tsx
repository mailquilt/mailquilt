import { Toasty } from "@cloudflare/kumo";
import { ListIdSchema, Organization, OrganizationIdSchema } from "@repo/domain";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { authClient } from "../../auth/auth-client.ts";
import { server } from "../../test-setup.ts";
import { ExportContactsDialog } from "./export-contacts-dialog.tsx";

const ORG = Schema.decodeSync(Organization)({
  id: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
  name: "Acme Newsletter",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: null,
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
});

describe(ExportContactsDialog, () => {
  it("notifies the session signal when the CSV export endpoint returns 401 SignInRequired", async () => {
    let notified = false;

    const unsubscribe = authClient.$store.atoms.$sessionSignal?.listen(() => {
      notified = true;
    });

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts/export`, () =>
        HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    render(
      <Toasty>
        <ExportContactsDialog
          count={5}
          customFields={[]}
          finalFocus={{ current: null }}
          list={undefined}
          onOpenChange={() => {}}
          open
          organization={ORG}
          search={{}}
        />
      </Toasty>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Download CSV" })
    );

    await expect.poll(() => notified).toBeTruthy();

    unsubscribe?.();
  });

  it("shows a rate-limit message from matchApiError when CSV export is rate limited", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts/export`, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 45 },
          { status: 429 }
        )
      )
    );

    render(
      <Toasty>
        <ExportContactsDialog
          count={5}
          customFields={[]}
          finalFocus={{ current: null }}
          list={undefined}
          onOpenChange={() => {}}
          open
          organization={ORG}
          search={{}}
        />
      </Toasty>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Download CSV" })
    );

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("45 seconds");
  });

  it("aborts an in-flight CSV export when the dialog unmounts", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const started = Deferred.makeUnsafe<boolean>();

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts/export`, async () => {
        Deferred.doneUnsafe(started, Effect.succeed(true));
        await delay(5000);

        return new HttpResponse("email\nada@example.com\n", {
          headers: { "content-type": "text/csv" },
        });
      })
    );

    const rendered = render(
      <Toasty>
        <ExportContactsDialog
          count={5}
          customFields={[]}
          finalFocus={{ current: null }}
          list={undefined}
          onOpenChange={() => {}}
          open
          organization={ORG}
          search={{}}
        />
      </Toasty>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Download CSV" })
    );

    await Effect.runPromise(Deferred.await(started));

    const [, init] = fetchSpy.mock.calls[0] ?? [];

    expect(init?.signal?.aborted).toBeFalsy();

    rendered.unmount();

    expect(init?.signal?.aborted).toBeTruthy();
    fetchSpy.mockRestore();
  });

  it("explains that all matching contacts are exported when totalCapped is true", async () => {
    const unfiltered = render(
      <Toasty>
        <ExportContactsDialog
          count={10_000}
          customFields={[]}
          finalFocus={{ current: null }}
          list={undefined}
          onOpenChange={() => {}}
          open
          organization={ORG}
          search={{}}
          totalCapped
        />
      </Toasty>
    );

    await expect(
      screen.findByText(
        "Exports all 10,000+ contacts in Acme Newsletter in a spreadsheet-safe CSV."
      )
    ).resolves.toBeDefined();

    unfiltered.unmount();

    render(
      <Toasty>
        <ExportContactsDialog
          count={10_000}
          customFields={[]}
          finalFocus={{ current: null }}
          list={undefined}
          onOpenChange={() => {}}
          open
          organization={ORG}
          search={{ search: "ada" }}
          totalCapped
        />
      </Toasty>
    );

    await expect(
      screen.findByText(
        "Exports all 10,000+ matching contacts (Email contains “ada”) in a spreadsheet-safe CSV."
      )
    ).resolves.toBeDefined();
  });

  it("sends canonical listId query parameter when exporting a filtered list", async () => {
    let requestedUrl: URL | undefined;

    server.use(
      http.get(
        `*/api/organizations/${ORG.id}/contacts/export`,
        ({ request }) => {
          requestedUrl = new URL(request.url);

          return HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 });
        }
      )
    );

    render(
      <Toasty>
        <ExportContactsDialog
          count={5}
          customFields={[]}
          finalFocus={{ current: null }}
          list={undefined}
          onOpenChange={() => {}}
          open
          organization={ORG}
          search={{
            listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q"),
            status: "subscribed",
          }}
        />
      </Toasty>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Download CSV" })
    );

    await waitFor(() => {
      expect(requestedUrl).toBeDefined();
    });

    expect(requestedUrl?.searchParams.get("listId")).toBe(
      "lst_01h455vb4pex5vsknk084sn02q"
    );
    expect(requestedUrl?.searchParams.get("list")).toBeNull();
    expect(requestedUrl?.searchParams.get("status")).toBe("subscribed");
  });
});
