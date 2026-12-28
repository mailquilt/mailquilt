import {
  CLI_VERSION,
  DEFAULT_TEMPLATES_DIR,
  DEFAULT_WEBHOOK_PORT,
  ENV_VARS,
  EXIT_CODES,
  LOCKFILE_NAME,
} from "./constants.ts";
import type { CliIo } from "./types.ts";

const buildAgentContext = () => ({
  auth: {
    configPath: "~/.config/mailquilt/config.json",
    configPermissions: "0600",
    envVars: [
      ENV_VARS.URL,
      ENV_VARS.API_KEY,
      ENV_VARS.ORG_ID,
      ENV_VARS.CONFIG_PATH,
    ],
    header: "Authorization: Bearer mq_...",
    precedence: ["flag", "env", "config"],
    scopes: {
      listsRead: ["lists:read"],
      templatesRead: ["templates:read", "campaigns:read"],
      templatesWrite: ["templates:write", "campaigns:write"],
    },
  },
  commands: [
    {
      args: [],
      description:
        "Emit this deterministic JSON manifest of commands, flags, exit codes, and safety rules.",
      examples: ["mailquilt agent-context"],
      flags: [],
      mutating: false,
      name: "agent-context",
      requiredAuth: "none",
      supportsDryRun: false,
    },
    {
      args: [],
      description:
        "Show resolved CLI configuration with API keys always redacted.",
      examples: ["mailquilt config show --json"],
      flags: [],
      mutating: false,
      name: "config show",
      requiredAuth: "none",
      supportsDryRun: false,
    },
    {
      args: ["[key]", "[value]"],
      description:
        "Persist local CLI settings to ~/.config/mailquilt/config.json with 0600 permissions.",
      examples: [
        "mailquilt config set --url https://mail.example.com --org org_01h455vb4pex5vsknk084sn02q --api-key mq_...",
      ],
      flags: ["--url", "--api-key", "--org"],
      mutating: true,
      name: "config set",
      requiredAuth: "none",
      supportsDryRun: false,
    },
    {
      args: ["<key>"],
      description:
        "Remove a stored key (url, api-key, or org) from the local CLI config file.",
      examples: ["mailquilt config unset api-key"],
      flags: [],
      mutating: true,
      name: "config unset",
      requiredAuth: "none",
      supportsDryRun: false,
    },
    {
      args: [],
      description:
        "Check instance /health and optionally validate API key access against the Organization.",
      examples: ["mailquilt status --json"],
      flags: [],
      mutating: false,
      name: "status",
      requiredAuth: "url-only (optional api-key + org)",
      supportsDryRun: false,
    },
    {
      args: [],
      description:
        "Validate configured API key and Organization ID and report accessible template/list counts.",
      examples: ["mailquilt whoami --json"],
      flags: [],
      mutating: false,
      name: "whoami",
      requiredAuth: "url + api-key + org",
      supportsDryRun: false,
    },
    {
      args: [],
      description:
        "List Organization templates with format, revision, and published version status.",
      examples: ["mailquilt templates list --json"],
      flags: [],
      mutating: false,
      name: "templates list",
      requiredAuth: "url + api-key + org",
      supportsDryRun: false,
    },
    {
      args: [],
      description: `Pull remote templates into Git-friendly folders and write ${LOCKFILE_NAME}.`,
      examples: [
        `mailquilt templates pull --dir ${DEFAULT_TEMPLATES_DIR} --json`,
        "mailquilt templates pull --id tpl_01h455vb4pex5vsknk084sn02q",
      ],
      flags: ["--dir", "--id"],
      mutating: false,
      name: "templates pull",
      requiredAuth: "url + api-key + org",
      supportsDryRun: false,
    },
    {
      args: [],
      description:
        "Push local templates to Mailquilt with optimistic revision locking (exit code 3 on 409 TemplateRevisionConflict).",
      examples: [
        `mailquilt templates push --dir ${DEFAULT_TEMPLATES_DIR} --dry-run --json`,
        `mailquilt templates push --dir ${DEFAULT_TEMPLATES_DIR} --publish --note "Release copy update" --json`,
      ],
      flags: ["--dir", "--dry-run", "--publish", "--note", "--force", "--id"],
      mutating: true,
      name: "templates push",
      requiredAuth: "url + api-key + org",
      supportsDryRun: true,
    },
    {
      args: [],
      description:
        "Start a local HTTP webhook listener with optional HMAC-SHA256 verification, forwarding, and replay.",
      examples: [
        `mailquilt webhooks listen --port ${DEFAULT_WEBHOOK_PORT} --forward http://localhost:3001/webhooks --secret whsec_aaaa_aaaa_aaaa`,
      ],
      flags: ["--port", "--host", "--forward", "--secret", "--replay"],
      mutating: false,
      name: "webhooks listen",
      requiredAuth: "none",
      supportsDryRun: false,
    },
    {
      args: ["<event-type>"],
      description:
        "Synthesize and POST a signed local test webhook event to a target URL.",
      examples: [
        "mailquilt webhooks trigger hard-bounce --forward http://localhost:4040/webhooks --secret whsec_aaaa_aaaa_aaaa --json",
      ],
      flags: ["--forward", "--secret", "--recipient", "--payload"],
      mutating: false,
      name: "webhooks trigger",
      requiredAuth: "none",
      supportsDryRun: false,
    },
  ],
  exitCodes: {
    [String(EXIT_CODES.OK)]: "success",
    [String(EXIT_CODES.ERROR)]: "runtime_or_api_error",
    [String(EXIT_CODES.USAGE)]: "usage_or_validation_error",
    [String(EXIT_CODES.REVISION_CONFLICT)]: "template_revision_conflict",
  },
  globalFlags: [
    {
      description: "Mailquilt instance base URL (overrides MAILQUILT_URL).",
      flag: "--url <url>",
      type: "string",
    },
    {
      description: "Organization API key (overrides MAILQUILT_API_KEY).",
      flag: "--api-key <key>",
      type: "string",
    },
    {
      description: "Organization ID (overrides MAILQUILT_ORG_ID).",
      flag: "--org <org_...>",
      type: "string",
    },
    {
      description: "Override local CLI config file path.",
      flag: "--config <path>",
      type: "string",
    },
    {
      description: "Emit deterministic structured JSON on stdout.",
      flag: "--json",
      type: "boolean",
    },
    {
      description: "Print command usage help.",
      flag: "--help, -h",
      type: "boolean",
    },
    {
      description: "Print CLI version.",
      flag: "--version, -v",
      type: "boolean",
    },
  ],
  distribution: "https://github.com/mailquilt/mailquilt/releases",
  name: "mailquilt",
  outputContract: {
    errors: "stderr",
    structuredOutput: "stdout (--json; always JSON for agent-context)",
  },
  packageName: "mailquilt",
  safetyRules: [
    "Always pass --json when parsing command output programmatically.",
    "Run `mailquilt templates push --dry-run --json` before mutating remote templates.",
    "Existing templates are pushed with expectedRevision by default; on exit code 3 (409 TemplateRevisionConflict), run `mailquilt templates pull` to reconcile instead of silently overwriting.",
    "Never pass --force to `templates push` without explicit human approval.",
    "Never print or log raw API keys or webhook secrets; `config show` always redacts secrets.",
  ],
  schemaVersion: 1,
  version: CLI_VERSION,
});

/** Runs `mailquilt agent-context`, always printing deterministic JSON on stdout. */
export const runAgentContextCommand = (io: CliIo) => {
  io.stdout(`${JSON.stringify(buildAgentContext(), null, 2)}\n`);

  return EXIT_CODES.OK;
};
