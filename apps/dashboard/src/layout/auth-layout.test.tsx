import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AuthLayout } from "./auth-layout.tsx";

const renderAuthLayout = (props: {
  readonly footerNote?: React.ReactNode;
  readonly hosted?: boolean;
}) => {
  const root = createRootRoute({
    component: () => (
      <AuthLayout footerNote={props.footerNote} hosted={props.hosted}>
        <p>Sign in form</p>
      </AuthLayout>
    ),
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/sign-in"] }),
    routeTree: root,
  });

  return render(<RouterProvider router={router} />);
};

describe(AuthLayout, () => {
  afterEach(() => {
    cleanup();
  });

  it("renders self-hosted SES cost label and GitHub OSS footer by default", async () => {
    renderAuthLayout({});

    await expect(screen.findByText("Sign in form")).resolves.toBeDefined();

    expect({
      githubLink:
        screen.queryByRole("link", { name: /Read the code on GitHub/u }) !==
        null,
      hasFooter: screen.queryByRole("contentinfo") !== null,
      hostedHeadline: screen.queryByText(/Unlimited subscribers\./u) !== null,
      sesLabel: screen.queryByText(/\$1\.25 to send it\./u) !== null,
    }).toStrictEqual({
      githubLink: true,
      hasFooter: true,
      hostedHeadline: false,
      sesLabel: true,
    });
  });

  it("renders hosted flat-pricing quilt copy and omits footer when footerNote is absent", async () => {
    renderAuthLayout({ hosted: true });

    await expect(screen.findByText("Sign in form")).resolves.toBeDefined();

    expect({
      githubLink:
        screen.queryByRole("link", { name: /Read the code on GitHub/u }) !==
        null,
      hasFooter: screen.queryByRole("contentinfo") !== null,
      hostedHeadline: screen.queryByText(/\$19\/mo on Starter\./u) !== null,
      sesLabel: screen.queryByText(/\$1\.25 to send it\./u) !== null,
    }).toStrictEqual({
      githubLink: false,
      hasFooter: false,
      hostedHeadline: true,
      sesLabel: false,
    });
  });

  it("keeps footer with footerNote on hosted sign-up without the GitHub OSS line", async () => {
    renderAuthLayout({
      footerNote: <p>Terms and Privacy</p>,
      hosted: true,
    });

    await expect(screen.findByText("Terms and Privacy")).resolves.toBeDefined();

    expect({
      githubLink:
        screen.queryByRole("link", { name: /Read the code on GitHub/u }) !==
        null,
      hasFooter: screen.queryByRole("contentinfo") !== null,
    }).toStrictEqual({
      githubLink: false,
      hasFooter: true,
    });
  });
});
