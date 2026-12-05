import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "./routeTree.gen.ts";

const NEWS = "lst_01h455vb4pex5vsknk084sn02q";
const ADA = "cnt_01h455vb4pex5vsknk084sn02q";
const CONNECTION = "pcn_01h455vb4pex5vsknk084sn02q";
const NEWER = "cmp_01h455vb4pex5vsknk084sn02q";
const OLDER = "cmp_01h455vb4pex5vsknk084sn02p";

describe("the address of a page that keeps its search in it", () => {
  it.each([
    ["a List ID that doesn't parse", "/contacts?listId=foo", "/contacts", {}],
    [
      "an obsolete list query parameter",
      `/contacts?list=${NEWS}&status=subscribed`,
      "/contacts",
      {},
    ],
    [
      "a status without its List",
      "/contacts?status=subscribed",
      "/contacts",
      {},
    ],
    [
      "a valid Contacts search",
      `/contacts?listId=${NEWS}&status=subscribed&after=${ADA}`,
      `/contacts?listId=${NEWS}&status=subscribed&after=${ADA}`,
      { after: ADA, listId: NEWS, status: "subscribed" },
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
      "an error that isn't text",
      "/email-verified?error=1",
      "/email-verified",
      {},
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
      "an invalid twoFactorRedirect flag",
      "/sign-in?twoFactorRedirect=nope",
      "/sign-in",
      {},
    ],
    [
      "a valid twoFactorRedirect flag",
      "/sign-in?twoFactorRedirect=true",
      "/sign-in?twoFactorRedirect=true",
      { twoFactorRedirect: true },
    ],
    ["an invalid invited flag", "/sign-up?invited=nope", "/sign-up", {}],
    [
      "a valid invited flag",
      "/sign-up?invited=1",
      "/sign-up?invited=1",
      { invited: 1 },
    ],
    [
      "an empty invitation token",
      "/invitations/accept?token=",
      "/invitations/accept",
      {},
    ],
    [
      "a non-text invitation token",
      "/invitations/accept?token=1",
      "/invitations/accept",
      {},
    ],
    [
      "a valid invitation token",
      "/invitations/accept?token=invite-token-123",
      "/invitations/accept?token=invite-token-123",
      { token: "invite-token-123" },
    ],
  ])(
    "an address with %s gives the page only what its search decodes to",
    async (_, address, shownAddress, search) => {
      const router = createRouter({
        history: createMemoryHistory({ initialEntries: [address] }),
        routeTree,
      });

      await router.load();

      expect(router.state.matches.at(-1)?.search).toStrictEqual(search);
      expect(router.state.location.href).toBe(shownAddress);
    }
  );
});
