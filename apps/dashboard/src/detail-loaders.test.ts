import {
  AutomationIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  Organization,
  TemplateIdSchema,
} from "@repo/domain";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { organizationsQueryKey } from "./organizations/organizations.tsx";
import { ACME } from "./organizations/test-organizations.tsx";
import { routeTree } from "./routeTree.gen.ts";
import { createTestQueryClient } from "./test-query-client.ts";
import { server } from "./test-setup.ts";

const ORG = Schema.decodeUnknownSync(Organization)(ACME);
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const loadRouteWith = async (
  path: string,
  queryClient?: ReturnType<typeof createTestQueryClient>
) => {
  const router = createRouter({
    context: queryClient === undefined ? {} : { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree,
  });

  await router.load();

  return router;
};

describe("detail route ensureQueryData loaders", () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("stays silent without cached organizations or for invalid resource IDs", async () => {
    const queryClient = createTestQueryClient();

    await loadRouteWith(`/campaigns/${CAMPAIGN_ID}`, queryClient);
    await loadRouteWith(`/contacts/${CONTACT_ID}`, queryClient);
    await loadRouteWith(`/templates/${TEMPLATE_ID}`, queryClient);
    await loadRouteWith(`/automations/${AUTOMATION_ID}`, queryClient);

    queryClient.setQueryData(organizationsQueryKey("u1"), [ORG]);

    await loadRouteWith("/campaigns/not-a-campaign-id", queryClient);
    await loadRouteWith("/contacts/not-a-contact-id", queryClient);
    await loadRouteWith("/templates/not-a-template-id", queryClient);
    await loadRouteWith("/automations/not-an-automation-id", queryClient);

    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
  });

  it("warms campaign, contact, template, and automation queries when organizations are cached", async () => {
    let campaignFetches = 0;
    let contactFetches = 0;
    let templateFetches = 0;
    let automationFetches = 0;

    server.use(
      http.get(`*/api/organizations/${ORG.id}/campaigns/${CAMPAIGN_ID}`, () => {
        campaignFetches += 1;

        return HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 });
      }),
      http.get(`*/api/organizations/${ORG.id}/contacts/${CONTACT_ID}`, () => {
        contactFetches += 1;

        return HttpResponse.json({ _tag: "ContactNotFound" }, { status: 404 });
      }),
      http.get(`*/api/organizations/${ORG.id}/templates/${TEMPLATE_ID}`, () => {
        templateFetches += 1;

        return HttpResponse.json({ _tag: "TemplateNotFound" }, { status: 404 });
      }),
      http.get(
        `*/api/organizations/${ORG.id}/automations/${AUTOMATION_ID}`,
        () => {
          automationFetches += 1;

          return HttpResponse.json(
            { _tag: "AutomationNotFound" },
            { status: 404 }
          );
        }
      )
    );

    const queryClient = createTestQueryClient();
    queryClient.setQueryData(organizationsQueryKey("u1"), [ORG]);

    await loadRouteWith(`/campaigns/${CAMPAIGN_ID}`, queryClient);
    await loadRouteWith(`/campaigns/${CAMPAIGN_ID}/edit`, queryClient);
    await loadRouteWith(`/contacts/${CONTACT_ID}`, queryClient);
    await loadRouteWith(`/templates/${TEMPLATE_ID}`, queryClient);
    await loadRouteWith(`/automations/${AUTOMATION_ID}`, queryClient);

    await expect
      .poll(() => ({
        automationFetches,
        campaignFetches,
        contactFetches,
        templateFetches,
      }))
      .toStrictEqual({
        automationFetches: 1,
        campaignFetches: 1,
        contactFetches: 1,
        templateFetches: 1,
      });
  });
});
