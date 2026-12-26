import { homedir } from "node:os";

import { runAgentContextCommand } from "./agent-context.ts";
import { extractGlobalFlags, GLOBAL_FLAG_SPECS, parseArgs } from "./args.ts";
import { runConfigCommand } from "./config.ts";
import {
  CLI_VERSION,
  DEFAULT_TEMPLATES_DIR,
  DEFAULT_WEBHOOK_PORT,
  EXIT_CODES,
} from "./constants.ts";
import { runStatusCommand } from "./status.ts";
import {
  runTemplatesList,
  runTemplatesPull,
  runTemplatesPush,
} from "./templates/commands.ts";
import type { CliIo, FlagSpec, GlobalFlags } from "./types.ts";
import { runWebhooksListen, runWebhooksTrigger } from "./webhooks/commands.ts";

const TEMPLATES_PULL_FLAGS = {
  ...GLOBAL_FLAG_SPECS,
  dir: { type: "string" },
  id: { type: "string" },
} as const satisfies Record<string, FlagSpec>;

const TEMPLATES_PUSH_FLAGS = {
  ...GLOBAL_FLAG_SPECS,
  dir: { type: "string" },
  "dry-run": { type: "boolean" },
  force: { type: "boolean" },
  id: { type: "string" },
  note: { type: "string" },
  publish: { type: "boolean" },
} as const satisfies Record<string, FlagSpec>;

const WEBHOOKS_LISTEN_FLAGS = {
  ...GLOBAL_FLAG_SPECS,
  forward: { type: "string" },
  host: { type: "string" },
  port: { type: "string" },
  replay: { type: "boolean" },
  secret: { type: "string" },
} as const satisfies Record<string, FlagSpec>;

const WEBHOOKS_TRIGGER_FLAGS = {
  ...GLOBAL_FLAG_SPECS,
  forward: { type: "string" },
  payload: { type: "string" },
  recipient: { type: "string" },
  secret: { type: "string" },
} as const satisfies Record<string, FlagSpec>;

const KNOWN_VALUE_FLAGS = new Set([
  "api-key",
  "config",
  "dir",
  "forward",
  "host",
  "id",
  "note",
  "org",
  "payload",
  "port",
  "recipient",
  "secret",
  "url",
]);

const ROOT_HELP = `mailquilt v${CLI_VERSION} — Official Mailquilt CLI

Usage:
  mailquilt <command> [options]

Commands:
  config show|set|unset   Manage local CLI credentials (~/.config/mailquilt/config.json, 0600)
  status                  Check Mailquilt /health and optional API key access
  whoami                  Verify configured API key and Organization access
  templates list          List Organization templates
  templates pull          Pull templates to local Git-friendly folders + lockfile
  templates push          Push local templates with optimistic revision locking
  webhooks listen         Start local webhook forwarder and HMAC-SHA256 inspector
  webhooks trigger        Send a signed synthetic test webhook event locally
  agent-context           Emit machine-readable JSON command manifest for coding agents

Global options:
  --url <url>             Mailquilt base URL (env: MAILQUILT_URL)
  --api-key <key>         Organization API key (env: MAILQUILT_API_KEY)
  --org <org_...>         Organization ID (env: MAILQUILT_ORG_ID)
  --config <path>         Override local config path (env: MAILQUILT_CONFIG_PATH)
  --json                  Output structured JSON on stdout
  -h, --help              Show help
  -v, --version           Show CLI version

Exit codes:
  0  Success
  1  Runtime or API error
  2  Usage or validation error
  3  Template revision conflict (409 TemplateRevisionConflict)
`;

const TEMPLATES_HELP = `Usage:
  mailquilt templates list [global options]
  mailquilt templates pull [--dir ${DEFAULT_TEMPLATES_DIR}] [--id tpl_...] [global options]
  mailquilt templates push [--dir ${DEFAULT_TEMPLATES_DIR}] [--dry-run] [--publish] [--note "..."] [--force] [--id tpl_...] [global options]
`;

const WEBHOOKS_HELP = `Usage:
  mailquilt webhooks listen [--port ${DEFAULT_WEBHOOK_PORT}] [--host 127.0.0.1] [--forward <url>] [--secret <secret>] [--replay] [--json]
  mailquilt webhooks trigger <event-type> --forward <url> [--secret <secret>] [--recipient <email>] [--payload <json>] [--json]
`;

const CONFIG_HELP = `Usage:
  mailquilt config show [--json]
  mailquilt config set [--url <url>] [--api-key <key>] [--org <org_...>]
  mailquilt config set <url|api-key|org> <value>
  mailquilt config unset <url|api-key|org>
`;

const defaultIo = () =>
  ({
    cwd: process.cwd(),
    env: process.env,
    fetchImpl: fetch,
    homeDir: homedir(),
    stderr: (text) => {
      process.stderr.write(text);
    },
    stdout: (text) => {
      process.stdout.write(text);
    },
  }) satisfies CliIo;

const extractCommandTokens = (argv: readonly string[]) => {
  const words: string[] = [];
  let index = 0;

  while (index < argv.length) {
    const token = argv[index] ?? "";

    if (token === "--") {
      break;
    }

    if (token.startsWith("--")) {
      const eqIndex = token.indexOf("=");
      const name = eqIndex === -1 ? token.slice(2) : token.slice(2, eqIndex);

      index += eqIndex === -1 && KNOWN_VALUE_FLAGS.has(name) ? 2 : 1;
      continue;
    }

    if (token.startsWith("-") && token.length > 1) {
      index += 1;
      continue;
    }

    words.push(token);
    index += 1;
  }

  return words;
};

const selectFlagSpecs = (
  command: string | undefined,
  subcommand: string | undefined
) => {
  if (command === "templates" && subcommand === "pull") {
    return TEMPLATES_PULL_FLAGS satisfies Record<string, FlagSpec>;
  }

  if (command === "templates" && subcommand === "push") {
    return TEMPLATES_PUSH_FLAGS satisfies Record<string, FlagSpec>;
  }

  if (command === "webhooks" && subcommand === "listen") {
    return WEBHOOKS_LISTEN_FLAGS satisfies Record<string, FlagSpec>;
  }

  if (command === "webhooks" && subcommand === "trigger") {
    return WEBHOOKS_TRIGGER_FLAGS satisfies Record<string, FlagSpec>;
  }

  return GLOBAL_FLAG_SPECS satisfies Record<string, FlagSpec>;
};

const emitHelp = (command: string | undefined, io: CliIo) => {
  if (command === "templates") {
    io.stdout(TEMPLATES_HELP);
  } else if (command === "webhooks") {
    io.stdout(WEBHOOKS_HELP);
  } else if (command === "config") {
    io.stdout(CONFIG_HELP);
  } else {
    io.stdout(ROOT_HELP);
  }

  return EXIT_CODES.OK;
};

const dispatchTemplates = (
  subcommand: string | undefined,
  flags: ReadonlyMap<string, string | boolean>,
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  if (subcommand === "list") {
    return runTemplatesList(globalFlags, io);
  }

  if (subcommand === "pull") {
    return runTemplatesPull(flags, globalFlags, io);
  }

  if (subcommand === "push") {
    return runTemplatesPush(flags, globalFlags, io);
  }

  io.stderr(
    `Error: Unknown templates subcommand "${subcommand ?? ""}".\n${TEMPLATES_HELP}`
  );

  return EXIT_CODES.USAGE;
};

const dispatchWebhooks = (
  subcommand: string | undefined,
  rest: readonly string[],
  flags: ReadonlyMap<string, string | boolean>,
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  if (subcommand === "listen") {
    return runWebhooksListen(flags, globalFlags, io);
  }

  if (subcommand === "trigger") {
    return runWebhooksTrigger(rest[0], flags, globalFlags, io);
  }

  io.stderr(
    `Error: Unknown webhooks subcommand "${subcommand ?? ""}".\n${WEBHOOKS_HELP}`
  );

  return EXIT_CODES.USAGE;
};

/** Executes the Mailquilt CLI for the provided argv and returns a deterministic exit code. */
export const runCli = async (
  argv: readonly string[],
  ioOverrides?: Partial<CliIo>
) => {
  const io: CliIo = { ...defaultIo(), ...ioOverrides };
  const previewWords = extractCommandTokens(argv);
  const flagSpecs = selectFlagSpecs(previewWords[0], previewWords[1]);
  const parsedResult = parseArgs(argv, flagSpecs);

  if (!parsedResult.ok) {
    io.stderr(`Error: ${parsedResult.error}\n`);

    return EXIT_CODES.USAGE;
  }

  const { flags, positionals } = parsedResult.parsed;
  const globalFlags = extractGlobalFlags(flags);
  const [command, subcommand, ...rest] = positionals;

  if (globalFlags.version && command === undefined) {
    io.stdout(
      globalFlags.json
        ? `${JSON.stringify({ version: CLI_VERSION })}\n`
        : `${CLI_VERSION}\n`
    );

    return EXIT_CODES.OK;
  }

  if (globalFlags.help || command === undefined) {
    return emitHelp(command, io);
  }

  try {
    if (command === "agent-context") {
      return runAgentContextCommand(io);
    }

    if (command === "config") {
      return runConfigCommand(subcommand, rest, globalFlags, io);
    }

    if (command === "status" || command === "whoami") {
      return await runStatusCommand(command, globalFlags, io);
    }

    if (command === "templates") {
      return await dispatchTemplates(subcommand, flags, globalFlags, io);
    }

    if (command === "webhooks") {
      return await dispatchWebhooks(subcommand, rest, flags, globalFlags, io);
    }

    io.stderr(
      `Error: Unknown command "${command}". Run \`mailquilt --help\`.\n`
    );

    return EXIT_CODES.USAGE;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    io.stderr(`Error: ${message}\n`);

    return EXIT_CODES.ERROR;
  }
};
