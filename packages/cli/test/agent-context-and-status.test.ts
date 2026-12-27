import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runCli } from "../src/cli.ts";
import { CLI_VERSION, EXIT_CODES } from "../src/constants.ts";
import { createApiClient } from "../src/http.ts";
import { isJsonArray, isJsonObject, parseJsonText } from "../src/json.ts";
import { createFakeMailquiltApi, createTestIo } from "./helpers.ts";

const ORG_ID = "org_01h455vb4pex5vsknk084sn02q";
const API_KEY = "mq_dddd_dddd_dddd_4444";
const BASE_URL = "https://mailquilt.test";

const inspectAgentManifest = (rawStdout: string) => {
  const parsed = parseJsonText(rawStdout);

  const manifest =
    parsed.ok && isJsonObject(parsed.value) ? parsed.value : null;

  const auth =
    manifest !== null && isJsonObject(manifest.auth) ? manifest.auth : null;

  const commands =
    manifest !== null && isJsonArray(manifest.commands)
      ? manifest.commands
      : [];

  const pushCommand = commands.find(
    (cmd) => isJsonObject(cmd) && cmd.name === "templates push"
  );

  const safetyRules =
    manifest !== null && isJsonArray(manifest.safetyRules)
      ? manifest.safetyRules
      : [];

  return {
    configPermissions: auth?.configPermissions,
    exitCodes: manifest?.exitCodes,
    hasApiKeyEnvVar:
      auth !== null &&
      isJsonArray(auth.envVars) &&
      auth.envVars.includes("MAILQUILT_API_KEY"),
    hasSafetyRules: safetyRules.length >= 4,
    name: manifest?.name,
    pushMutating: isJsonObject(pushCommand) ? pushCommand.mutating : null,
    pushSupportsDryRun: isJsonObject(pushCommand)
      ? pushCommand.supportsDryRun
      : null,
    schemaVersion: manifest?.schemaVersion,
    version: manifest?.version,
  };
};

const makeProbeFetch = (mode: "302" | "429" | "500" | "network") => {
  const impl = (input: Request | string | URL) => {
    const urlStr = input instanceof Request ? input.url : String(input);

    if (urlStr.endsWith("/health")) {
      return Promise.resolve(
        Response.json({ database: "connected" }, { status: 200 })
      );
    }

    if (mode === "network") {
      return Promise.reject(new Error("connection reset"));
    }

    if (mode === "302") {
      return Promise.resolve(
        new Response(null, {
          headers: { location: "https://sso.example/login" },
          status: 302,
        })
      );
    }

    const status = mode === "500" ? 500 : 429;

    return Promise.resolve(
      Response.json(
        { _tag: mode === "500" ? "InternalError" : "RateLimited" },
        { status }
      )
    );
  };

  // SAFETY: Mock fetch satisfies the fetch signature for CLI status probe tests.
  return impl as typeof fetch;
};

const partialStatusProbeImpl = (input: Request | string | URL) => {
  const urlStr = input instanceof Request ? input.url : String(input);

  if (urlStr.endsWith("/health")) {
    return Promise.resolve(
      Response.json({ database: "connected" }, { status: 200 })
    );
  }

  if (urlStr.includes("/templates")) {
    return Promise.resolve(
      Response.json(
        { next: null, previous: null, start: 0, templates: [], total: 3 },
        { status: 200 }
      )
    );
  }

  return Promise.resolve(
    Response.json({ _tag: "InternalError" }, { status: 500 })
  );
};

// SAFETY: Mock fetch satisfies the fetch signature for partial status probe tests.
const partialStatusProbeFetch = partialStatusProbeImpl as typeof fetch;

describe("mailquilt agent-context, status, whoami, and single-binary compile", () => {
  it("emits deterministic agent-context JSON matching package version and contract rules", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-ctx-"));

    try {
      const pkgParsed = parseJsonText(
        readFileSync(
          path.resolve(import.meta.dirname, "../package.json"),
          "utf-8"
        )
      );

      const pkgVersion =
        pkgParsed.ok && isJsonObject(pkgParsed.value)
          ? pkgParsed.value.version
          : null;

      const ctxIo = createTestIo({ cwd: tempDir, homeDir: tempDir });
      const exitCode = await runCli(["agent-context"], ctxIo.io);
      const summary = inspectAgentManifest(ctxIo.getStdout());

      expect({
        ...summary,
        exitCode,
        versionMatchesCli: summary.version === CLI_VERSION,
        versionMatchesPkg: summary.version === pkgVersion,
      }).toStrictEqual({
        configPermissions: "0600",
        exitCode: EXIT_CODES.OK,
        exitCodes: {
          "0": "success",
          "1": "runtime_or_api_error",
          "2": "usage_or_validation_error",
          "3": "template_revision_conflict",
        },
        hasApiKeyEnvVar: true,
        hasSafetyRules: true,
        name: "mailquilt",
        pushMutating: true,
        pushSupportsDryRun: true,
        schemaVersion: 1,
        version: CLI_VERSION,
        versionMatchesCli: true,
        versionMatchesPkg: true,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("checks /health and validates API key access in status and whoami without printing raw secrets", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-status-"));

    try {
      const api = createFakeMailquiltApi({
        apiKey: API_KEY,
        lists: [
          {
            createdAt: "2026-12-26T10:00:00.000Z",
            doubleOptIn: false,
            id: "lst_01h455vb4pex5vsknk084sn02q",
            name: "Newsletter",
          },
        ],
        orgId: ORG_ID,
        templates: [],
      });

      const whoamiIo = createTestIo({
        cwd: tempDir,
        env: {
          MAILQUILT_API_KEY: API_KEY,
          MAILQUILT_ORG_ID: ORG_ID,
          MAILQUILT_URL: BASE_URL,
        },
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const whoamiExit = await runCli(["whoami", "--json"], whoamiIo.io);
      const whoamiParsed = parseJsonText(whoamiIo.getStdout());

      const badKeyIo = createTestIo({
        cwd: tempDir,
        env: {
          MAILQUILT_API_KEY: "mq_zzzz_zzzz_zzzz_9999",
          MAILQUILT_ORG_ID: ORG_ID,
          MAILQUILT_URL: BASE_URL,
        },
        fetchImpl: api.fetchImpl,
        homeDir: tempDir,
      });

      const badKeyExit = await runCli(["whoami", "--json"], badKeyIo.io);

      const scopedApi = createFakeMailquiltApi({
        apiKey: API_KEY,
        listsForbidden: true,
        orgId: ORG_ID,
        templates: [],
      });

      const statusIo = createTestIo({
        cwd: tempDir,
        env: {
          MAILQUILT_API_KEY: API_KEY,
          MAILQUILT_ORG_ID: ORG_ID,
          MAILQUILT_URL: BASE_URL,
        },
        fetchImpl: scopedApi.fetchImpl,
        homeDir: tempDir,
      });

      const statusExit = await runCli(["status", "--json"], statusIo.io);
      const statusParsed = parseJsonText(statusIo.getStdout());

      expect({
        badKeyExit,
        leakedKey: whoamiIo.getStdout().includes(API_KEY),
        statusData: statusParsed.ok ? statusParsed.value : null,
        statusExit,
        whoamiData: whoamiParsed.ok ? whoamiParsed.value : null,
        whoamiExit,
      }).toStrictEqual({
        badKeyExit: EXIT_CODES.ERROR,
        leakedKey: false,
        statusData: {
          apiKey: "mq_ddd...4444",
          authError: null,
          authenticated: true,
          command: "status",
          database: "connected",
          healthy: true,
          listsCount: null,
          ok: true,
          orgId: ORG_ID,
          templatesCount: 0,
          url: BASE_URL,
        },
        statusExit: EXIT_CODES.OK,
        whoamiData: {
          apiKey: "mq_ddd...4444",
          authError: null,
          authenticated: true,
          command: "whoami",
          database: "connected",
          healthy: true,
          listsCount: 1,
          ok: true,
          orgId: ORG_ID,
          templatesCount: 0,
          url: BASE_URL,
        },
        whoamiExit: EXIT_CODES.OK,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("exits with code 1 in status and whoami when org probes return 500, 429, or network errors", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-probe-err-"));

    const env = {
      MAILQUILT_API_KEY: API_KEY,
      MAILQUILT_ORG_ID: ORG_ID,
      MAILQUILT_URL: BASE_URL,
    };

    try {
      const status500Io = createTestIo({
        cwd: tempDir,
        env,
        fetchImpl: makeProbeFetch("500"),
        homeDir: tempDir,
      });

      const status500Exit = await runCli(["status", "--json"], status500Io.io);

      const whoami429Io = createTestIo({
        cwd: tempDir,
        env,
        fetchImpl: makeProbeFetch("429"),
        homeDir: tempDir,
      });

      const whoami429Exit = await runCli(["whoami", "--json"], whoami429Io.io);

      const statusNetIo = createTestIo({
        cwd: tempDir,
        env,
        fetchImpl: makeProbeFetch("network"),
        homeDir: tempDir,
      });

      const statusNetExit = await runCli(["status", "--json"], statusNetIo.io);

      const whoamiNetIo = createTestIo({
        cwd: tempDir,
        env,
        fetchImpl: makeProbeFetch("network"),
        homeDir: tempDir,
      });

      const whoamiNetExit = await runCli(["whoami", "--json"], whoamiNetIo.io);

      const whoami302Io = createTestIo({
        cwd: tempDir,
        env,
        fetchImpl: makeProbeFetch("302"),
        homeDir: tempDir,
      });

      const whoami302Exit = await runCli(["whoami", "--json"], whoami302Io.io);
      const whoami302Parsed = parseJsonText(whoami302Io.getStdout());

      const whoami302Payload =
        whoami302Parsed.ok && isJsonObject(whoami302Parsed.value)
          ? whoami302Parsed.value
          : null;

      expect({
        status500Exit,
        statusNetExit,
        whoami302Authenticated: whoami302Payload?.authenticated,
        whoami302Exit,
        whoami302Ok: whoami302Payload?.ok,
        whoami429Exit,
        whoamiNetExit,
      }).toStrictEqual({
        status500Exit: EXIT_CODES.ERROR,
        statusNetExit: EXIT_CODES.ERROR,
        whoami302Authenticated: false,
        whoami302Exit: EXIT_CODES.ERROR,
        whoami302Ok: false,
        whoami429Exit: EXIT_CODES.ERROR,
        whoamiNetExit: EXIT_CODES.ERROR,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("compiles into a working standalone Bun single binary answering --version and agent-context", () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-bin-"));

    try {
      const entryPoint = path.resolve(import.meta.dirname, "../src/main.ts");
      const binaryPath = path.join(tempDir, "mailquilt-bin");

      const compileResult = Bun.spawnSync(
        ["bun", "build", "--compile", entryPoint, "--outfile", binaryPath],
        { stderr: "pipe", stdout: "pipe" }
      );

      const versionRun = Bun.spawnSync([binaryPath, "--version"], {
        stderr: "pipe",
        stdout: "pipe",
      });

      const contextRun = Bun.spawnSync([binaryPath, "agent-context"], {
        stderr: "pipe",
        stdout: "pipe",
      });

      const parsed = parseJsonText(contextRun.stdout.toString());

      const manifest =
        parsed.ok && isJsonObject(parsed.value) ? parsed.value : null;

      expect({
        compileExit: compileResult.exitCode,
        contextExit: contextRun.exitCode,
        manifestName: manifest?.name,
        manifestVersion: manifest?.version,
        versionExit: versionRun.exitCode,
        versionText: versionRun.stdout.toString().trim(),
      }).toStrictEqual({
        compileExit: 0,
        contextExit: 0,
        manifestName: "mailquilt",
        manifestVersion: CLI_VERSION,
        versionExit: 0,
        versionText: CLI_VERSION,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- invokes `bun build --compile` to produce and execute a standalone native binary.
  }, 30_000);

  it("sets redirect manual and timeout signal in createApiClient and reports 3xx redirects as errors", async () => {
    let seenRedirect: RequestInit["redirect"] | undefined;
    let seenHasSignal = false;

    const redirectImpl = (
      _input: Request | string | URL,
      init?: RequestInit
    ) => {
      seenRedirect = init?.redirect;
      seenHasSignal = init?.signal instanceof AbortSignal;

      return Promise.resolve(
        new Response(null, {
          headers: { location: "https://other.example/redirect" },
          status: 302,
        })
      );
    };

    // SAFETY: Mock fetch satisfies the fetch signature for CLI HTTP client tests.
    const redirectFetch = redirectImpl as typeof fetch;

    const client = createApiClient({
      apiKey: API_KEY,
      baseUrl: BASE_URL,
      fetchImpl: redirectFetch,
    });

    const result = await client.getHealth();

    expect({
      ok: result.ok,
      seenHasSignal,
      seenRedirect,
      status: result.ok ? 200 : result.status,
      tag: result.ok ? null : result.tag,
    }).toStrictEqual({
      ok: false,
      seenHasSignal: true,
      seenRedirect: "manual",
      status: 302,
      tag: "UnexpectedRedirect",
    });
  });

  it("keeps authenticated true in status when templates probe succeeds and lists probe fails with 500", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-status-partial-"));

    try {
      const statusIo = createTestIo({
        cwd: tempDir,
        env: {
          MAILQUILT_API_KEY: API_KEY,
          MAILQUILT_ORG_ID: ORG_ID,
          MAILQUILT_URL: BASE_URL,
        },
        fetchImpl: partialStatusProbeFetch,
        homeDir: tempDir,
      });

      const exitCode = await runCli(["status", "--json"], statusIo.io);
      const parsed = parseJsonText(statusIo.getStdout());

      const payload =
        parsed.ok && isJsonObject(parsed.value) ? parsed.value : null;

      expect({
        authenticated: payload?.authenticated,
        exitCode,
        listsCount: payload?.listsCount,
        ok: payload?.ok,
        templatesCount: payload?.templatesCount,
      }).toStrictEqual({
        authenticated: true,
        exitCode: EXIT_CODES.OK,
        listsCount: null,
        ok: true,
        templatesCount: 3,
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});
