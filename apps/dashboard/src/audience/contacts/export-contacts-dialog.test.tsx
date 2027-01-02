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
  brandKit: null,
  id: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
  grievanceOfficerContact: null,
  legalFooter: null,
  privacyNoticeUrl: null,
  name: "Acme Newsletter",
  onboardingGoal: null,
  ownBillingAccount: true,
  requireTwoFactor: false,
  trackingPrivacyProfile: "standard",
  postalAddress: null,
  preferenceCenterShowBrandLogo: true,
  preferenceCenterShowFrequency: true,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  publicPagesDomain: null,
  publicPagesDomainLastCheck: null,
  publicPagesDomainVerifiedAt: null,
  recipientLocale: "en",
  role: "owner",
  snoozePresetsDays: [7, 30, 60],
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  transactionalBodyRetentionDays: 30,
});

const preventAnchorNav = (event: MouseEvent) => {
  if (event.target instanceof HTMLAnchorElement) {
    event.preventDefault();
  }
};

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

  it("shows a connection error banner on network failure and falls back to contacts.csv when content-disposition is missing", async () => {
    const appendSpy = vi.spyOn(document.body, "appendChild");
    const onOpenChange = vi.fn<(open: boolean) => void>();

    document.addEventListener("click", preventAnchorNav, true);

    server.use(
      http.get(`*/api/organizations/${ORG.id}/contacts/export`, () =>
        HttpResponse.error()
      )
    );

    try {
      render(
        <Toasty>
          <ExportContactsDialog
            count={2}
            customFields={[]}
            finalFocus={{ current: null }}
            list={undefined}
            onOpenChange={onOpenChange}
            open
            organization={ORG}
            search={{}}
          />
        </Toasty>
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Download CSV" })
      );

      await expect(
        screen.findByText(
          "Mailquilt couldn’t reach its server. Check your connection, then try again."
        )
      ).resolves.toBeDefined();

      server.use(
        http.get(
          `*/api/organizations/${ORG.id}/contacts/export`,
          () =>
            new HttpResponse("email\nada@example.com\n", {
              headers: { "content-type": "text/csv" },
            })
        )
      );

      fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));

      await waitFor(() => {
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });

      const anchorCall = appendSpy.mock.calls.find(
        ([node]) => node instanceof HTMLAnchorElement
      );

      expect(
        anchorCall?.[0] instanceof HTMLAnchorElement
          ? anchorCall[0].download
          : undefined
      ).toBe("contacts.csv");
    } finally {
      document.removeEventListener("click", preventAnchorNav, true);
      appendSpy.mockRestore();
    }
  });
});
