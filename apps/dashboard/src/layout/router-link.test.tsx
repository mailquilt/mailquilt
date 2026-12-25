import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { RouterLink } from "./router-link.tsx";

const SettingsSearch = Schema.Struct({
  tab: Schema.optionalKey(Schema.String),
});

describe(RouterLink, () => {
  it("parses internal query and hash URLs so active matching and intent preloading work", async () => {
    let preloadCount = 0;

    const { promise: preloadDone, resolve: resolvePreload } =
      Promise.withResolvers<undefined>();

    const rootRoute = createRootRoute({
      component: () => (
        <div>
          <nav aria-label="Test links">
            <RouterLink href="/settings?tab=api-keys">API keys</RouterLink>
            <RouterLink href="/settings?tab=members">Members</RouterLink>
            <RouterLink href="/campaigns/new?templateId=tpl_1#body">
              Use template
            </RouterLink>
          </nav>
          <Outlet />
        </div>
      ),
    });

    const settingsRoute = createRoute({
      component: () => <div>Settings page</div>,
      getParentRoute: () => rootRoute,
      loader: () => {
        preloadCount += 1;

        if (preloadCount >= 2) {
          resolvePreload(undefined);
        }

        return { loaded: true };
      },
      loaderDeps: ({ search }) => search,
      path: "/settings",
      staleTime: 0,
      validateSearch: Schema.decodeUnknownSync(SettingsSearch),
    });

    const newCampaignRoute = createRoute({
      component: () => <div>New campaign page</div>,
      getParentRoute: () => rootRoute,
      path: "/campaigns/new",
    });

    const router = createRouter({
      defaultPreload: "intent",
      defaultPreloadDelay: 0,
      history: createMemoryHistory({
        initialEntries: ["/settings?tab=api-keys"],
      }),
      routeTree: rootRoute.addChildren([settingsRoute, newCampaignRoute]),
    });

    await act(async () => {
      await router.load();
    });

    render(<RouterProvider router={router} />);

    const apiKeysLink = await screen.findByRole("link", { name: "API keys" });
    const membersLink = screen.getByRole("link", { name: "Members" });
    const templateLink = screen.getByRole("link", { name: "Use template" });

    act(() => {
      fireEvent.focus(membersLink);
    });

    await preloadDone;

    expect({
      apiKeysCurrent: apiKeysLink.getAttribute("aria-current"),
      apiKeysHref: apiKeysLink.getAttribute("href"),
      membersCurrent: membersLink.getAttribute("aria-current"),
      preloadCount,
      templateHref: templateLink.getAttribute("href"),
    }).toStrictEqual({
      apiKeysCurrent: "page",
      apiKeysHref: "/settings?tab=api-keys",
      membersCurrent: null,
      preloadCount: 2,
      templateHref: "/campaigns/new?templateId=tpl_1#body",
    });
  });
});
