import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import type { McpAuthorizeQueryParams } from "../organizations/mcp-api.ts";
import { McpOAuthAuthorizePage } from "../organizations/mcp-oauth-authorize-page.tsx";
import { droppedIfInvalid } from "../search-in-url.ts";

const AuthorizeSearch = Schema.Struct({
  client_id: Schema.optionalKey(droppedIfInvalid(Schema.String)),
  code_challenge: Schema.optionalKey(droppedIfInvalid(Schema.String)),
  code_challenge_method: Schema.optionalKey(droppedIfInvalid(Schema.String)),
  redirect_uri: Schema.optionalKey(droppedIfInvalid(Schema.String)),
  resource: Schema.optionalKey(droppedIfInvalid(Schema.String)),
  response_type: Schema.optionalKey(droppedIfInvalid(Schema.String)),
  scope: Schema.optionalKey(droppedIfInvalid(Schema.String)),
  state: Schema.optionalKey(droppedIfInvalid(Schema.String)),
});

const decodeAuthorizeSearch = Schema.decodeUnknownSync(AuthorizeSearch);

const OAuthAuthorizeRoute = () => {
  const raw = Route.useSearch();

  const params: McpAuthorizeQueryParams = {
    client_id: raw.client_id ?? "",
    code_challenge: raw.code_challenge ?? "",
    code_challenge_method: raw.code_challenge_method ?? "",
    redirect_uri: raw.redirect_uri ?? "",
    response_type: raw.response_type ?? "",
  };

  const withOptional: McpAuthorizeQueryParams = {
    ...params,
    resource: raw.resource,
    scope: raw.scope,
    state: raw.state,
  };

  return <McpOAuthAuthorizePage params={withOptional} />;
};

export const Route = createFileRoute("/oauth/authorize")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeAuthorizeSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/oauth/authorize" });
    }
  },
  component: OAuthAuthorizeRoute,
  head: () => ({ meta: [{ title: "Authorize MCP client – Mailquilt" }] }),
  validateSearch: decodeAuthorizeSearch,
});
