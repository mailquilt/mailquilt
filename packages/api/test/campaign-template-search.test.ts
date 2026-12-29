import { assert, layer } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
  clientWithCookie,
  ownOrganization,
  send as request,
  signedInPerson,
} from "./accounts.ts";
import { TestApp } from "./harness.ts";

const decodeTotalBody = Schema.decodeUnknownSync(
  Schema.Struct({ total: Schema.Number })
);

layer(TestApp, { timeout: "120 seconds" })(
  "campaigns and templates search API",
  (it) => {
    it.effect(
      "filters campaigns and templates with ?search=, escapes SQL wildcards, trims whitespace, isolates organizations, and rejects blank search",
      () =>
        Effect.gen(function* testCampaignAndTemplateSearchApi() {
          const cookieA = yield* signedInPerson;
          const clientA = yield* clientWithCookie(cookieA);

          const createdOrgA = yield* clientA.organizations.create({
            payload: { name: "Acme Search" },
          });

          const orgA = {
            client: clientA,
            cookie: cookieA,
            params: { organizationId: createdOrgA.id },
          };

          const orgB = yield* ownOrganization;

          const campaignMatch = yield* orgA.client.campaigns.create({
            params: orgA.params,
            payload: {
              html: "<p>Harvest</p>",
              providerConnectionId: null,
              subject: "Spring 50%_off launch",
            },
          });

          yield* orgA.client.campaigns.create({
            params: orgA.params,
            payload: {
              html: "<p>Other</p>",
              providerConnectionId: null,
              subject: "Spring 500Xoff launch",
            },
          });

          yield* orgB.client.campaigns.create({
            params: orgB.params,
            payload: {
              html: "<p>Other org</p>",
              providerConnectionId: null,
              subject: "Spring 50%_off launch",
            },
          });

          const campaignPage = yield* orgA.client.campaigns.list({
            params: orgA.params,
            query: { search: "50%_OFF" },
          });

          assert.deepStrictEqual(
            campaignPage.campaigns.map((campaign) => campaign.id),
            [campaignMatch.id]
          );
          assert.strictEqual(campaignPage.total, 1);

          const trimmedCampaignResponse = yield* request(
            "GET",
            `/api/organizations/${orgA.params.organizationId}/campaigns?search=${encodeURIComponent("  50%_OFF  ")}`,
            { headers: { cookie: orgA.cookie } }
          );

          assert.strictEqual(trimmedCampaignResponse.status, 200);

          const trimmedCampaignJson = decodeTotalBody(
            yield* Effect.promise(() => trimmedCampaignResponse.json())
          );

          assert.strictEqual(trimmedCampaignJson.total, 1);

          const templateByName = yield* orgA.client.templates.create({
            params: orgA.params,
            payload: {
              format: "html",
              html: "<p>Welcome</p>",
              name: "Roaster 10%_vip",
              subject: null,
            },
          });

          const templateBySubject = yield* orgA.client.templates.create({
            params: orgA.params,
            payload: {
              format: "html",
              html: "<p>Digest</p>",
              name: "Weekly Shell",
              subject: "Nordic 10%_vip notes",
            },
          });

          yield* orgA.client.templates.create({
            params: orgA.params,
            payload: {
              format: "html",
              html: "<p>Noise</p>",
              name: "Roaster 100Xvip",
              subject: "Nordic 100Xvip notes",
            },
          });

          yield* orgB.client.templates.create({
            params: orgB.params,
            payload: {
              format: "html",
              html: "<p>Foreign</p>",
              name: "Roaster 10%_vip",
              subject: "Nordic 10%_vip notes",
            },
          });

          const templatePage = yield* orgA.client.templates.list({
            params: orgA.params,
            query: { search: "10%_VIP" },
          });

          assert.deepStrictEqual(
            templatePage.templates.map((template) => template.id),
            [templateBySubject.id, templateByName.id]
          );
          assert.strictEqual(templatePage.total, 2);

          const trimmedTemplateResponse = yield* request(
            "GET",
            `/api/organizations/${orgA.params.organizationId}/templates?search=${encodeURIComponent("  10%_VIP  ")}`,
            { headers: { cookie: orgA.cookie } }
          );

          assert.strictEqual(trimmedTemplateResponse.status, 200);

          const trimmedTemplateJson = decodeTotalBody(
            yield* Effect.promise(() => trimmedTemplateResponse.json())
          );

          assert.strictEqual(trimmedTemplateJson.total, 2);

          const blankCampaign = yield* request(
            "GET",
            `/api/organizations/${orgA.params.organizationId}/campaigns?search=%20%20`,
            { headers: { cookie: orgA.cookie } }
          );

          assert.strictEqual(blankCampaign.status, 400);

          const blankTemplate = yield* request(
            "GET",
            `/api/organizations/${orgA.params.organizationId}/templates?search=%20%20`,
            { headers: { cookie: orgA.cookie } }
          );

          assert.strictEqual(blankTemplate.status, 400);
        })
    );
  }
);
