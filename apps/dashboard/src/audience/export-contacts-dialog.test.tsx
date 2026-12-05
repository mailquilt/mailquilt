import { Toasty } from "@cloudflare/kumo";
import { Organization, OrganizationIdSchema } from "@repo/domain";
import { fireEvent, render, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { server } from "../test-setup.ts";
import { ExportContactsDialog } from "./export-contacts-dialog.tsx";

const ORG = Schema.decodeSync(Organization)({
  id: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
  name: "Acme Newsletter",
  postalAddress: null,
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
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
});
