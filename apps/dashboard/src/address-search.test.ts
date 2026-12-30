import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "./routeTree.gen.ts";
import { parseRawSearch, stringifyRawSearch } from "./search-in-url.ts";

const NEWS = "lst_01h455vb4pex5vsknk084sn02q";
const ADA = "cnt_01h455vb4pex5vsknk084sn02q";
const CONNECTION = "pcn_01h455vb4pex5vsknk084sn02q";
const NEWER = "cmp_01h455vb4pex5vsknk084sn02q";
const OLDER = "cmp_01h455vb4pex5vsknk084sn02p";
const TEMPLATE = "tpl_01h455vb4pex5vsknk084sn02q";
const OLDER_TEMPLATE = "tpl_01h455vb4pex5vsknk084sn02p";
const SEGMENT = "seg_01h455vb4pex5vsknk084sn02q";
const IMPORT_JOB = "imp_01h455vb4pex5vsknk084sn02q";
const SUPPRESSION = "sup_01h455vb4pex5vsknk084sn02q";
const OLDER_SUPPRESSION = "sup_01h455vb4pex5vsknk084sn02p";
const AUTOMATION = "aut_01h455vb4pex5vsknk084sn02q";
const AUTOMATION_RUN = "aur_01h455vb4pex5vsknk084sn02q";
const OLDER_AUTOMATION_RUN = "aur_01h455vb4pex5vsknk084sn02p";
const AUTOMATION_VERSION = "auv_01h455vb4pex5vsknk084sn02q";

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const searchRoutePaths = () => {
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/"] }),
    parseSearch: parseRawSearch,
    routeTree,
    stringifySearch: stringifyRawSearch,
  });

  return new Set(
    Object.values(router.routesById)
      .filter((route) => route.options.validateSearch !== undefined)
      .map((route) => stripTrailingSlashes(route.fullPath) || "/")
  );
};

const SEARCH_CASES = [
  ["a List ID that doesn't parse", "/contacts?listId=foo", "/contacts", {}],
  [
    "an obsolete list query parameter",
    `/contacts?list=${NEWS}&status=subscribed`,
    "/contacts",
    {},
  ],
  ["a status without its List", "/contacts?status=subscribed", "/contacts", {}],
  [
    "a valid Contacts search",
    `/contacts?listId=${NEWS}&status=subscribed&after=${ADA}`,
    `/contacts?listId=${NEWS}&status=subscribed&after=${ADA}`,
    { after: ADA, listId: NEWS, status: "subscribed" },
  ],
  [
    "an invalid event name on Automations",
    "/automations?event=bad%20event!",
    "/automations",
    {},
  ],
  [
    "a valid event name on Automations",
    "/automations?event=waitlist_submitted",
    "/automations?event=waitlist_submitted",
    { event: "waitlist_submitted" },
  ],
  [
    "an unknown List detail status",
    `/lists/${NEWS}?status=bogus`,
    `/lists/${NEWS}`,
    {},
  ],
  [
    "both List detail cursors",
    `/lists/${NEWS}?after=${ADA}&before=${ADA}`,
    `/lists/${NEWS}?after=${ADA}`,
    { after: ADA },
  ],
  [
    "a valid List detail search",
    `/lists/${NEWS}?status=pending&search=ada&after=${ADA}`,
    `/lists/${NEWS}?status=pending&search=ada&after=${ADA}`,
    { after: ADA, search: "ada", status: "pending" },
  ],
  [
    "a contact import ID that doesn't parse",
    "/contacts/import?importId=foo",
    "/contacts/import",
    {},
  ],
  [
    "a valid contact import search",
    `/contacts/import?importId=${IMPORT_JOB}`,
    `/contacts/import?importId=${IMPORT_JOB}`,
    { importId: IMPORT_JOB },
  ],
  [
    "a connection ID that doesn't parse",
    "/providers?connected=foo",
    "/providers",
    {},
  ],
  [
    "a valid Providers search",
    `/providers?connected=${CONNECTION}`,
    `/providers?connected=${CONNECTION}`,
    { connected: CONNECTION },
  ],
  [
    "a domain that doesn't parse",
    "/domains/new?domain=not%20a%20domain",
    "/domains/new",
    {},
  ],
  [
    "a valid add-domain search",
    "/domains/new?domain=acme.example",
    "/domains/new?domain=acme.example",
    { domain: "acme.example" },
  ],
  [
    "an invalid returnToCampaign on Domains",
    "/domains?returnToCampaign=https://evil.example",
    "/domains",
    {},
  ],
  [
    "a valid returnToCampaign on Domains",
    `/domains?returnToCampaign=${NEWER}`,
    `/domains?returnToCampaign=${NEWER}`,
    { returnToCampaign: NEWER },
  ],
  [
    "an invalid returnToCampaign on a Sending Domain page",
    `/domains/sdm_01h455vb4pex5vsknk084sn02q?returnToCampaign=../evil`,
    `/domains/sdm_01h455vb4pex5vsknk084sn02q`,
    {},
  ],
  [
    "a valid returnToCampaign on a Sending Domain page",
    `/domains/sdm_01h455vb4pex5vsknk084sn02q?returnToCampaign=${NEWER}`,
    `/domains/sdm_01h455vb4pex5vsknk084sn02q?returnToCampaign=${NEWER}`,
    { returnToCampaign: NEWER },
  ],
  [
    "an invalid returnToCampaign on Tracking Domain",
    "/settings/tracking-domain?returnToCampaign=not-a-campaign",
    "/settings/tracking-domain",
    {},
  ],
  [
    "a valid returnToCampaign on Tracking Domain",
    `/settings/tracking-domain?returnToCampaign=${NEWER}`,
    `/settings/tracking-domain?returnToCampaign=${NEWER}`,
    { returnToCampaign: NEWER },
  ],
  [
    "a valid returnToCampaign on Settings",
    `/settings?returnToCampaign=${NEWER}`,
    `/settings?returnToCampaign=${NEWER}`,
    { returnToCampaign: NEWER },
  ],
  [
    "a valid returnToCampaign on Settings General tab",
    `/settings?tab=general&returnToCampaign=${NEWER}`,
    `/settings?tab=general&returnToCampaign=${NEWER}`,
    { returnToCampaign: NEWER, tab: "general" },
  ],
  [
    "returnToCampaign dropped on a non-general Settings tab",
    `/settings?tab=members&returnToCampaign=${NEWER}`,
    "/settings?tab=members",
    { tab: "members" },
  ],
  [
    "a campaign cursor that doesn't parse",
    "/campaigns?after=foo",
    "/campaigns",
    {},
  ],
  [
    "both campaign cursors",
    `/campaigns?after=${OLDER}&before=${NEWER}`,
    `/campaigns?after=${OLDER}`,
    { after: OLDER },
  ],
  [
    "a valid Campaigns search",
    `/campaigns?before=${NEWER}`,
    `/campaigns?before=${NEWER}`,
    { before: NEWER },
  ],
  [
    "a new-campaign templateId that doesn't parse",
    "/campaigns/new?templateId=foo",
    "/campaigns/new",
    {},
  ],
  [
    "a valid new-campaign templateId",
    `/campaigns/new?templateId=${TEMPLATE}`,
    `/campaigns/new?templateId=${TEMPLATE}`,
    { templateId: TEMPLATE },
  ],
  [
    "a new-campaign segmentId that doesn't parse",
    "/campaigns/new?segmentId=foo",
    "/campaigns/new",
    {},
  ],
  [
    "a valid new-campaign segmentId",
    `/campaigns/new?segmentId=${SEGMENT}`,
    `/campaigns/new?segmentId=${SEGMENT}`,
    { segmentId: SEGMENT },
  ],
  [
    "a suppression cursor that doesn't parse",
    "/suppressions?after=foo",
    "/suppressions",
    {},
  ],
  [
    "both suppression cursors",
    `/suppressions?after=${OLDER_SUPPRESSION}&before=${SUPPRESSION}`,
    `/suppressions?after=${OLDER_SUPPRESSION}`,
    { after: OLDER_SUPPRESSION },
  ],
  [
    "a template cursor that doesn't parse",
    "/templates?after=foo",
    "/templates",
    {},
  ],
  [
    "both template cursors",
    `/templates?after=${OLDER_TEMPLATE}&before=${TEMPLATE}`,
    `/templates?after=${OLDER_TEMPLATE}`,
    { after: OLDER_TEMPLATE },
  ],
  [
    "a valid template starters flag",
    "/templates?starters=1",
    "/templates?starters=1",
    { starters: "1" },
  ],
  [
    "a numeric email-verified error code preserved as raw text",
    "/email-verified?error=1",
    "/email-verified?error=1",
    { error: "1" },
  ],
  [
    "a valid email-verified search",
    "/email-verified?error=TOKEN_EXPIRED",
    "/email-verified?error=TOKEN_EXPIRED",
    { error: "TOKEN_EXPIRED" },
  ],
  ["an unknown Account tab", "/account?tab=bogus", "/account", {}],
  [
    "a valid Account tab",
    "/account?tab=sessions",
    "/account?tab=sessions",
    { tab: "sessions" },
  ],
  ["an unknown Settings tab", "/settings?tab=bogus", "/settings", {}],
  [
    "a valid Settings tab",
    "/settings?tab=members",
    "/settings?tab=members",
    { tab: "members" },
  ],
  [
    "an unknown Billing checkout status",
    "/billing?checkout=bogus",
    "/billing",
    {},
  ],
  [
    "a valid Billing checkout status",
    "/billing?checkout=success",
    "/billing?checkout=success",
    { checkout: "success" },
  ],
  ["an unknown Billing tab", "/billing?tab=bogus", "/billing", {}],
  [
    "a valid Billing plan tab",
    "/billing?tab=plan",
    "/billing?tab=plan",
    { tab: "plan" },
  ],
  [
    "an unknown sign-in callback error",
    "/sign-in?error=not_a_real_error",
    "/sign-in",
    {},
  ],
  [
    "an unlinked OAuth account callback error",
    "/sign-in?error=account_not_linked",
    "/sign-in?error=account_not_linked",
    { error: "account_not_linked" },
  ],
  [
    "an invalid twoFactorRedirect flag",
    "/sign-in?twoFactorRedirect=nope",
    "/sign-in",
    {},
  ],
  [
    "a valid twoFactorRedirect flag",
    "/sign-in?twoFactorRedirect=true",
    "/sign-in?twoFactorRedirect=true",
    { twoFactorRedirect: "true" },
  ],
  [
    "an untrusted sign-in next redirect",
    "/sign-in?next=https://evil.example",
    "/sign-in",
    {},
  ],
  [
    "a protocol-relative sign-in next redirect",
    "/sign-in?next=//evil.example",
    "/sign-in",
    {},
  ],
  [
    "a valid settings sign-in next redirect",
    "/sign-in?next=%2Fsettings%3Ftab%3Dmembers",
    "/sign-in?next=%2Fsettings%3Ftab%3Dmembers",
    { next: "/settings?tab=members" },
  ],
  [
    "a valid sign-in next redirect",
    "/sign-in?next=%2Finvitations%2Faccept",
    "/sign-in?next=%2Finvitations%2Faccept",
    { next: "/invitations/accept" },
  ],
  [
    "an invalid sign-in verified flag",
    "/sign-in?verified=nope",
    "/sign-in",
    {},
  ],
  [
    "a valid sign-in verified flag",
    "/sign-in?verified=1",
    "/sign-in?verified=1",
    { verified: "1" },
  ],
  [
    "an empty invitation token",
    "/invitations/accept?token=",
    "/invitations/accept",
    {},
  ],
  [
    "a numeric invitation token preserved as raw text",
    "/invitations/accept?token=1",
    "/invitations/accept?token=1",
    { token: "1" },
  ],
  [
    "a valid invitation token",
    "/invitations/accept?token=invite-token-123",
    "/invitations/accept?token=invite-token-123",
    { token: "invite-token-123" },
  ],
  [
    "an empty reset-password token",
    "/reset-password?token=",
    "/reset-password",
    {},
  ],
  [
    "an unknown reset-password error",
    "/reset-password?error=BOGUS&extra=1",
    "/reset-password",
    {},
  ],
  [
    "a valid reset-password token",
    "/reset-password?token=reset-token-123",
    "/reset-password?token=reset-token-123",
    { token: "reset-token-123" },
  ],
  [
    "a valid reset-password error",
    "/reset-password?error=EXPIRED_TOKEN",
    "/reset-password?error=EXPIRED_TOKEN",
    { error: "EXPIRED_TOKEN" },
  ],
  [
    "an unknown automation detail tab and status",
    `/automations/${AUTOMATION}?tab=bogus&status=bogus`,
    `/automations/${AUTOMATION}`,
    {},
  ],
  [
    "both automation runs cursors",
    `/automations/${AUTOMATION}?tab=runs&after=${OLDER_AUTOMATION_RUN}&before=${AUTOMATION_RUN}`,
    `/automations/${AUTOMATION}?tab=runs&after=${OLDER_AUTOMATION_RUN}`,
    { after: OLDER_AUTOMATION_RUN, tab: "runs" },
  ],
  [
    "a valid automation runs search",
    `/automations/${AUTOMATION}?email=ada&runId=${AUTOMATION_RUN}&status=waiting&stepId=send_1&tab=runs&versionId=${AUTOMATION_VERSION}`,
    `/automations/${AUTOMATION}?email=ada&runId=${AUTOMATION_RUN}&status=waiting&stepId=send_1&tab=runs&versionId=${AUTOMATION_VERSION}`,
    {
      email: "ada",
      runId: AUTOMATION_RUN,
      status: "waiting",
      stepId: "send_1",
      tab: "runs",
      versionId: AUTOMATION_VERSION,
    },
  ],
  [
    "invalid runId and stepId on automation runs",
    `/automations/${AUTOMATION}?tab=runs&runId=not-a-run&stepId=bad%20step!`,
    `/automations/${AUTOMATION}?tab=runs`,
    { tab: "runs" },
  ],
  [
    "an invalid transactional message ID",
    "/transactional?messageId=not-a-trx-id",
    "/transactional",
    {},
  ],
  [
    "a valid transactional message ID",
    "/transactional?messageId=trx_01h455vb4pex5vsknk084sn02q",
    "/transactional?messageId=trx_01h455vb4pex5vsknk084sn02q",
    { messageId: "trx_01h455vb4pex5vsknk084sn02q" },
  ],
  [
    "transactional filters with both cursors and an invalid messageId",
    "/transactional?after=trx_01h455vb4pex5vsknk084sn02q&before=trx_01h455vb4pex5vsknk084sn02r&messageId=invalid&search=ada&status=failed&templateId=tpl_01h455vb4pex5vsknk084sn02q",
    "/transactional?search=ada&status=failed&templateId=tpl_01h455vb4pex5vsknk084sn02q&after=trx_01h455vb4pex5vsknk084sn02q",
    {
      after: "trx_01h455vb4pex5vsknk084sn02q",
      search: "ada",
      status: "failed",
      templateId: "tpl_01h455vb4pex5vsknk084sn02q",
    },
  ],
  [
    "an invalid campaign sendTest flag",
    `/campaigns/${NEWER}?sendTest=yes`,
    `/campaigns/${NEWER}`,
    {},
  ],
  [
    "a valid campaign sendTest flag",
    `/campaigns/${NEWER}?sendTest=1`,
    `/campaigns/${NEWER}?sendTest=1`,
    { sendTest: "1" },
  ],
  [
    "a default or invalid growth window and list filter",
    "/growth?days=30&listId=not-a-list",
    "/growth",
    {},
  ],
  [
    "a valid growth window and list filter",
    "/growth?days=90&listId=lst_01h455vb4pex5vsknk084sn02q",
    "/growth?days=90&listId=lst_01h455vb4pex5vsknk084sn02q",
    { days: "90", listId: "lst_01h455vb4pex5vsknk084sn02q" },
  ],
  [
    "valid MCP OAuth authorize parameters with an unknown extra key",
    "/oauth/authorize?client_id=https%3A%2F%2Fagent.example%2Fclient.json&redirect_uri=https%3A%2F%2Fagent.example%2Fcb&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256&response_type=code&scope=mcp%3Aread&state=st-1&extra=drop",
    "/oauth/authorize?client_id=https%3A%2F%2Fagent.example%2Fclient.json&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256&redirect_uri=https%3A%2F%2Fagent.example%2Fcb&response_type=code&scope=mcp%3Aread&state=st-1",
    {
      client_id: "https://agent.example/client.json",
      code_challenge: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      code_challenge_method: "S256",
      redirect_uri: "https://agent.example/cb",
      response_type: "code",
      scope: "mcp:read",
      state: "st-1",
    },
  ],
  [
    "MCP OAuth authorize with numeric/bigint state and an extra key",
    "/oauth/authorize?client_id=https%3A%2F%2Fagent.example%2Fclient.json&redirect_uri=https%3A%2F%2Fagent.example%2Fcb&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256&response_type=code&scope=mcp%3Aread&state=12345678901234567890&extra=drop",
    "/oauth/authorize?client_id=https%3A%2F%2Fagent.example%2Fclient.json&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256&redirect_uri=https%3A%2F%2Fagent.example%2Fcb&response_type=code&scope=mcp%3Aread&state=12345678901234567890",
    {
      client_id: "https://agent.example/client.json",
      code_challenge: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      code_challenge_method: "S256",
      redirect_uri: "https://agent.example/cb",
      response_type: "code",
      scope: "mcp:read",
      state: "12345678901234567890",
    },
  ],
  [
    "an ownership transfer token and an unknown extra key",
    "/transfers/accept?token=1.payload.sig&extra=drop",
    "/transfers/accept?token=1.payload.sig",
    { token: "1.payload.sig" },
  ],
  [
    "an empty ownership transfer token",
    "/transfers/accept?token=",
    "/transfers/accept",
    {},
  ],
] as const;

describe("the address of a page that keeps its search in it", () => {
  it("covers every route that declares validateSearch (ADR 0012)", async () => {
    const resolvedPaths = await Promise.all(
      SEARCH_CASES.map(async ([, address]) => {
        const router = createRouter({
          history: createMemoryHistory({ initialEntries: [address] }),
          parseSearch: parseRawSearch,
          routeTree,
          stringifySearch: stringifyRawSearch,
        });

        await router.load();

        const fullPath = router.state.matches.at(-1)?.fullPath;

        return fullPath === undefined
          ? undefined
          : stripTrailingSlashes(fullPath) || "/";
      })
    );

    const testedPaths = new Set(
      resolvedPaths.filter((entry): entry is string => entry !== undefined)
    );

    expect(testedPaths).toStrictEqual(searchRoutePaths());
  });

  it.each(SEARCH_CASES)(
    "an address with %s gives the page only what its search decodes to",
    async (_, address, shownAddress, search) => {
      const router = createRouter({
        history: createMemoryHistory({ initialEntries: [address] }),
        parseSearch: parseRawSearch,
        routeTree,
        stringifySearch: stringifyRawSearch,
      });

      await router.load();

      expect(router.state.matches.at(-1)?.search).toStrictEqual(search);
      expect(router.state.location.href).toBe(shownAddress);
    }
  );
});
