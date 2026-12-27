import { redactApiKey, resolveAuthConfig } from "./config.ts";
import { EXIT_CODES } from "./constants.ts";
import { createApiClient } from "./http.ts";
import type { CliIo, GlobalFlags } from "./types.ts";

const isProbeFailureStatus = (status: number) =>
  status === 0 || (status >= 400 && status !== 403);

const probeOrgAccess = async (
  client: ReturnType<typeof createApiClient>,
  orgId: string
) => {
  let authenticated: boolean | null = null;
  let templatesCount: number | null = null;
  let listsCount: number | null = null;
  let authError: string | null = null;

  const templatesRes = await client.listTemplatesPage(orgId);

  if (templatesRes.ok) {
    authenticated = true;
    templatesCount = templatesRes.data.total;
  } else if (isProbeFailureStatus(templatesRes.status)) {
    return {
      authenticated: false,
      authError: templatesRes.message,
      listsCount: null,
      templatesCount: null,
    };
  }

  const listsRes = await client.listLists(orgId);

  if (listsRes.ok) {
    authenticated = true;
    listsCount = listsRes.data.length;
  } else if (isProbeFailureStatus(listsRes.status)) {
    if (authenticated === null) {
      authenticated = false;
      authError = listsRes.message;
    }
  } else if (authenticated === null && listsRes.status === 403) {
    authenticated = true;
  }

  return { authenticated, authError, listsCount, templatesCount };
};

const emitStatusResult = (input: {
  readonly access: {
    readonly authenticated: boolean | null;
    readonly authError: string | null;
    readonly listsCount: number | null;
    readonly templatesCount: number | null;
  };
  readonly apiKey: string | undefined;
  readonly commandName: "status" | "whoami";
  readonly database: string;
  readonly io: CliIo;
  readonly json: boolean;
  readonly orgId: string | undefined;
  readonly url: string;
}) => {
  const { access, apiKey, commandName, database, io, json, orgId, url } = input;
  const ok = access.authenticated !== false;

  const payload = {
    apiKey: redactApiKey(apiKey),
    authenticated: access.authenticated,
    authError: access.authError,
    command: commandName,
    database,
    healthy: true,
    listsCount: access.listsCount,
    ok,
    orgId: orgId ?? null,
    templatesCount: access.templatesCount,
    url,
  };

  if (json) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);

    return ok ? EXIT_CODES.OK : EXIT_CODES.ERROR;
  }

  io.stdout(`Instance:  ${payload.url} (database: ${payload.database})\n`);
  io.stdout(`Org ID:    ${payload.orgId ?? "(unset)"}\n`);
  io.stdout(`API key:   ${payload.apiKey ?? "(unset)"}\n`);

  if (access.authenticated === true) {
    const counts = [
      access.templatesCount === null
        ? null
        : `${access.templatesCount} template(s)`,
      access.listsCount === null ? null : `${access.listsCount} list(s)`,
    ].filter((part): part is string => part !== null);

    io.stdout(
      `Auth:      verified${counts.length > 0 ? ` (${counts.join(", ")})` : ""}\n`
    );

    return EXIT_CODES.OK;
  }

  if (access.authenticated === false) {
    io.stderr(`Auth:      failed (${access.authError ?? "unauthorized"})\n`);

    return EXIT_CODES.ERROR;
  }

  io.stdout("Auth:      not checked (set --api-key and --org to verify)\n");

  return EXIT_CODES.OK;
};

/** Runs `mailquilt status` or `mailquilt whoami` to inspect instance health and API key validity. */
export const runStatusCommand = async (
  commandName: "status" | "whoami",
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const resolved = resolveAuthConfig(globalFlags, io);

  if (!resolved.ok) {
    io.stderr(`Error: ${resolved.error}\n`);

    return EXIT_CODES.USAGE;
  }

  const { config } = resolved;

  if (config.url === undefined) {
    io.stderr(
      "Error: Missing Mailquilt URL. Pass --url, set MAILQUILT_URL, or run `mailquilt config set --url ...`.\n"
    );

    return EXIT_CODES.USAGE;
  }

  if (
    commandName === "whoami" &&
    (config.apiKey === undefined || config.orgId === undefined)
  ) {
    io.stderr(
      "Error: `mailquilt whoami` requires --api-key (MAILQUILT_API_KEY) and --org (MAILQUILT_ORG_ID).\n"
    );

    return EXIT_CODES.USAGE;
  }

  const client = createApiClient({
    apiKey: config.apiKey,
    baseUrl: config.url,
    fetchImpl: io.fetchImpl,
  });

  const health = await client.getHealth();

  if (!health.ok) {
    if (globalFlags.json) {
      io.stdout(
        `${JSON.stringify(
          {
            command: commandName,
            error: health.tag ?? "HealthCheckFailed",
            healthy: false,
            message: health.message,
            ok: false,
            url: config.url,
          },
          null,
          2
        )}\n`
      );
    }

    io.stderr(
      `Error: Health check failed for ${config.url}: ${health.message}\n`
    );

    return EXIT_CODES.ERROR;
  }

  const access =
    config.apiKey !== undefined && config.orgId !== undefined
      ? await probeOrgAccess(client, config.orgId)
      : {
          authenticated: null,
          authError: null,
          listsCount: null,
          templatesCount: null,
        };

  return emitStatusResult({
    access,
    apiKey: config.apiKey,
    commandName,
    database: health.data.database,
    io,
    json: globalFlags.json,
    orgId: config.orgId,
    url: config.url,
  });
};
