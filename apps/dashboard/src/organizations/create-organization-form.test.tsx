import type { OnboardingGoal } from "@repo/domain";
import { fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { server } from "../test-setup.ts";
import { CreateOrganizationForm } from "./create-organization-form.tsx";
import { useCreateOrganization, useOrganizations } from "./organizations.tsx";
import { ACME, renderWithOrganizations } from "./test-organizations.tsx";

const FormOnHome = () => {
  const create = useCreateOrganization();
  const [goal, setGoal] = useState<OnboardingGoal | null>(null);

  return (
    <CreateOrganizationForm
      create={create}
      layout="step"
      onGoalChange={setGoal}
      selectedGoal={goal}
    />
  );
};

const FormInDialog = ({
  billingAction,
  onSwitchToOwnBillingOrg,
  ownBillingOrgName,
}: {
  readonly billingAction: "open" | "switch-org" | "none";
  readonly onSwitchToOwnBillingOrg?: () => void;
  readonly ownBillingOrgName?: string;
}) => {
  const create = useCreateOrganization();

  return (
    <>
      <CreateOrganizationForm
        billingAction={billingAction}
        create={create}
        id="dialog-org-form"
        layout="dialog"
        onSwitchToOwnBillingOrg={onSwitchToOwnBillingOrg}
        ownBillingOrgName={ownBillingOrgName}
      />
      <button form="dialog-org-form" type="submit">
        Create organization
      </button>
    </>
  );
};

const ActiveName = () => {
  const { active } = useOrganizations();

  return <p data-testid="active">{active?.name ?? "none"}</p>;
};

const submitName = async (name: string) => {
  fireEvent.change(await screen.findByLabelText("Organization name"), {
    target: { value: name },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create organization" }));
};

describe("create organization form", () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("creates the organization and works in it from then on", async () => {
    let created: unknown;
    let organizations: readonly (typeof ACME)[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.post("*/api/organizations", async ({ request }) => {
        created = await request.json();
        organizations = [ACME];

        return HttpResponse.json(ACME, { status: 201 });
      })
    );

    renderWithOrganizations(
      <>
        <FormOnHome />
        <ActiveName />
      </>
    );
    await expect
      .poll(() => screen.getByTestId("active").textContent)
      .toBe("none");
    await submitName("  Acme Newsletter ");

    await expect
      .poll(() => screen.getByTestId("active").textContent)
      .toBe("Acme Newsletter");
    expect(created).toStrictEqual({ name: "Acme Newsletter" });
    expect(screen.queryByText("Created Acme Newsletter")).toBeNull();
  });

  it("asks for a name instead of sending only spaces", async () => {
    let requested = false;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post("*/api/organizations", () => {
        requested = true;

        return HttpResponse.json(ACME, { status: 201 });
      })
    );

    renderWithOrganizations(<FormOnHome />);
    await submitName("   ");

    await expect(
      screen.findByText("Enter a name for your organization.")
    ).resolves.toBeDefined();
    expect(requested).toBeFalsy();

    fireEvent.change(screen.getByLabelText("Organization name"), {
      target: { value: "A" },
    });

    expect(
      screen.queryByText("Enter a name for your organization.")
    ).toBeNull();
  });

  it("moves focus to the first goal radio when Clear is clicked", async () => {
    server.use(http.get("*/api/organizations", () => HttpResponse.json([])));

    renderWithOrganizations(<FormOnHome />);

    const goalGroup = await screen.findByRole("radiogroup", {
      name: /What are you starting with\?/u,
    });

    expect(goalGroup).toBeDefined();

    const firstRadio = screen.getByRole("radio", {
      name: /Migrate a list/u,
    });

    const lastRadio = screen.getByRole("radio", {
      name: /Transactional API/u,
    });

    fireEvent.click(lastRadio);

    const clearButton = screen.getByRole("button", { name: "Clear" });

    clearButton.focus();
    fireEvent.click(clearButton);

    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(document.activeElement).toBe(firstRadio);
  });

  it("disables the name field, goal radios, and Clear button while creating an organization", async () => {
    const createRequest = Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post("*/api/organizations", async () => {
        await createRequest.promise;

        return HttpResponse.json(ACME, { status: 201 });
      })
    );

    renderWithOrganizations(<FormOnHome />);

    fireEvent.click(
      await screen.findByRole("radio", { name: /Transactional API/u })
    );
    await submitName("Acme Newsletter");

    await expect
      .poll(() => screen.queryByRole("button", { name: "Creating…" }))
      .not.toBeNull();

    const nameInput = screen.getByLabelText("Organization name");
    const clearButton = screen.getByRole("button", { name: "Clear" });

    expect({
      clearDisabled:
        clearButton instanceof HTMLButtonElement && clearButton.disabled,
      nameDisabled: nameInput instanceof HTMLInputElement && nameInput.disabled,
      radiosDisabled: screen
        .getAllByRole("radio")
        .every((radio) => radio.getAttribute("aria-disabled") === "true"),
    }).toStrictEqual({
      clearDisabled: true,
      nameDisabled: true,
      radiosDisabled: true,
    });

    createRequest.resolve(undefined);
    await expect
      .poll(() => screen.queryByRole("button", { name: "Creating…" }))
      .toBeNull();
  });

  it("clears a stale server error banner when the organization name changes", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post("*/api/organizations", () => HttpResponse.error())
    );

    renderWithOrganizations(<FormOnHome />);
    await submitName("Acme Newsletter");

    await expect(
      screen.findByText(
        "Mailquilt couldn’t create the organization. Check your connection, then try again."
      )
    ).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Organization name"), {
      target: { value: "" },
    });

    await expect
      .poll(() =>
        screen.queryByText(
          "Mailquilt couldn’t create the organization. Check your connection, then try again."
        )
      )
      .toBeNull();
  });

  it("says so when the organization couldn't be created", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post("*/api/organizations", () => HttpResponse.error())
    );

    renderWithOrganizations(<FormOnHome />);
    await submitName("Acme Newsletter");

    await expect(
      screen.findByText(
        "Mailquilt couldn’t create the organization. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("shows rate-limit wait guidance from matchApiError when organization creation is throttled", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 15 },
          { status: 429 }
        )
      )
    );

    renderWithOrganizations(<FormOnHome />);
    await submitName("Acme Newsletter");

    await expect(
      screen.findByText("Too many requests. Wait 15 seconds and try again.")
    ).resolves.toBeDefined();
  });

  it("shows contact-support guidance without an Open billing link on step layout when OrganizationLimitReached is returned", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            _tag: "OrganizationLimitReached",
            limit: 1,
            plan: "pro",
            status: "active",
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<FormOnHome />);
    await submitName("First Org");

    await expect(
      screen.findByText(
        "Your Pro plan limit of 1 organization has been reached. Contact support to upgrade to Agency or adjust your plan limit."
      )
    ).resolves.toBeDefined();
    expect(
      screen.queryByText(/Check your connection, then try again/u)
    ).toBeNull();
    expect(screen.queryByText(/Settings → Billing/u)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open billing" })).toBeNull();
  });

  it("shows contact-support guidance without an Open billing link on step layout when BillingAccountReadOnly is returned", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post("*/api/organizations", () =>
        HttpResponse.json({ _tag: "BillingAccountReadOnly" }, { status: 403 })
      )
    );

    renderWithOrganizations(<FormOnHome />);
    await submitName("First Org");

    await expect(
      screen.findByText(
        "Your billing account is read-only, so you can’t create a new organization right now. Contact support to pick or reactivate a plan."
      )
    ).resolves.toBeDefined();
    expect(
      screen.queryByText(/Check your connection, then try again/u)
    ).toBeNull();
    expect(screen.queryByText(/Settings → Billing/u)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open billing" })).toBeNull();
  });

  it("shows an actionable billing error and link in dialog layout when billingAction is open", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            _tag: "OrganizationLimitReached",
            limit: 1,
            plan: "pro",
            status: "active",
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<FormInDialog billingAction="open" />);
    await submitName("Second Org");

    await expect(
      screen.findByText(
        "Your Pro plan limit of 1 organization has been reached. Go to Billing to upgrade to Agency for more organizations."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open billing" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("shows a read-only billing error and link in dialog layout when billingAction is open", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post("*/api/organizations", () =>
        HttpResponse.json({ _tag: "BillingAccountReadOnly" }, { status: 403 })
      )
    );

    renderWithOrganizations(<FormInDialog billingAction="open" />);
    await submitName("Second Org");

    await expect(
      screen.findByText(
        "Your billing account is read-only, so you can’t create a new organization right now. Go to Billing to pick or reactivate a plan."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open billing" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("shows a direct switch-and-open-billing button when own billing org callback is provided", async () => {
    const onSwitch = vi.fn<() => void>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            _tag: "OrganizationLimitReached",
            limit: 1,
            plan: "pro",
            status: "active",
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(
      <FormInDialog
        billingAction="switch-org"
        onSwitchToOwnBillingOrg={onSwitch}
        ownBillingOrgName="Northstar Studio"
      />
    );
    await submitName("Second Org");

    await expect(
      screen.findByText(
        "Your Pro plan limit of 1 organization has been reached. Switch to Northstar Studio and open Billing to upgrade to Agency for more organizations."
      )
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Switch to Northstar Studio & open billing",
      })
    );
    expect(onSwitch).toHaveBeenCalledOnce();
  });

  it("shows fallback switch-org copy without a button when no own billing org callback is provided", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            _tag: "OrganizationLimitReached",
            limit: 1,
            plan: "pro",
            status: "active",
          },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<FormInDialog billingAction="switch-org" />);
    await submitName("Second Org");

    await expect(
      screen.findByText(
        "Your Pro plan limit of 1 organization has been reached. Switch to an organization on your own billing account and open Billing to upgrade to Agency for more organizations."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: /open billing/iu })).toBeNull();
  });
});
