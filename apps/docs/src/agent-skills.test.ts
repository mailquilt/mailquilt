import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const SKILLS_DIR = path.join(REPO_ROOT, "skills");

const EXPECTED_SKILLS = [
  "mailquilt-api",
  "mailquilt-cli",
  "mailquilt-mcp",
  "mailquilt-sdk",
] as const;

const SCOPE_TOKEN_PATTERN = /`(?<scope>[a-z]+:(?:read|write|send))`/gu;
const MCP_TOOL_CODE_PATTERN = /`(?<tool>[a-z][a-z_]*_[a-z_]*[a-z])`/gu;
const CLI_CMD_PATTERN = /`mailquilt (?<cmd>[a-z-]+(?: [a-z-]+)?)[^`]*`/gu;
const SOURCE_TOOL_NAME_PATTERN = /name:\s*"(?<name>[a-z_]+)"/gu;
const SOURCE_SCOPE_PATTERN = /"(?<scope>[a-z]+:(?:read|write|send))"/gu;
const SOURCE_CLI_NAME_PATTERN = /name:\s*"(?<name>[a-z -]+)"/gu;
const HARDCODED_SECRET_PATTERN = /Bearer\s+mq[a-z]?_/iu;
const AI_ATTRIBUTION_PATTERN = /Co-Authored-By:|Generated with /iu;

const RETIRED_RUNTIME_PATTERN = new RegExp(
  `${"Cloud"}${"flare Workers"}|${"Hyper"}${"drive"}|\\.${"wrang"}${"ler"}`,
  "u"
);

const readSkillFile = (skillName: string) =>
  readFileSync(path.join(SKILLS_DIR, skillName, "SKILL.md"), "utf-8");

const parseFrontmatter = (markdown: string) => {
  if (!markdown.startsWith("---\n")) {
    return null;
  }

  const endIndex = markdown.indexOf("\n---\n", 4);

  if (endIndex === -1) {
    return null;
  }

  const block = markdown.slice(4, endIndex);
  const fields = new Map<string, string>();

  for (const line of block.split("\n")) {
    const colon = line.indexOf(":");

    if (colon === -1) {
      continue;
    }

    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();

    fields.set(key, value);
  }

  return fields;
};

const extractMcpToolNamesFromSource = () => {
  const source = readFileSync(
    path.join(REPO_ROOT, "packages", "core", "src", "mcp", "mcp-tools.ts"),
    "utf-8"
  );

  const toolsBlockStart = source.indexOf("const MCP_TOOLS");
  const toolsBlockEnd = source.indexOf("const MCP_RESOURCES");
  const slice = source.slice(toolsBlockStart, toolsBlockEnd);
  const names = new Set<string>();

  for (const match of slice.matchAll(SOURCE_TOOL_NAME_PATTERN)) {
    const name = match.groups?.name;

    if (name !== undefined) {
      names.add(name);
    }
  }

  return names;
};

const extractApiKeyScopesFromSource = () => {
  const source = readFileSync(
    path.join(
      REPO_ROOT,
      "packages",
      "domain",
      "src",
      "organizations",
      "api-key.ts"
    ),
    "utf-8"
  );

  const start = source.indexOf("export const API_KEY_SCOPES");
  const end = source.indexOf("] as const;", start);
  const slice = source.slice(start, end);
  const scopes = new Set<string>();

  for (const match of slice.matchAll(SOURCE_SCOPE_PATTERN)) {
    const scope = match.groups?.scope;

    if (scope !== undefined) {
      scopes.add(scope);
    }
  }

  return scopes;
};

const extractCliCommandsFromSource = () => {
  const source = readFileSync(
    path.join(REPO_ROOT, "packages", "cli", "src", "agent-context.ts"),
    "utf-8"
  );

  const start = source.indexOf("commands: [");
  const end = source.indexOf("exitCodes:", start);
  const slice = source.slice(start, end);
  const commands = new Set<string>();

  for (const match of slice.matchAll(SOURCE_CLI_NAME_PATTERN)) {
    const cmd = match.groups?.name;

    if (cmd !== undefined) {
      commands.add(cmd);
    }
  }

  return commands;
};

describe("official Agent Skills validation", () => {
  it("ships MIT license metadata and four top-level skill directories with valid YAML frontmatter", () => {
    const licensePath = path.join(SKILLS_DIR, "LICENSE");
    const hasLicenseFile = existsSync(licensePath);

    const hasMitLicense =
      hasLicenseFile &&
      readFileSync(licensePath, "utf-8").startsWith("MIT License");

    const dirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();

    const invalidSkills: string[] = [];

    for (const skillName of EXPECTED_SKILLS) {
      const content = readSkillFile(skillName);
      const fm = parseFrontmatter(content);

      if (
        fm === null ||
        fm.get("name") !== skillName ||
        (fm.get("description") ?? "").length < 20
      ) {
        invalidSkills.push(skillName);
      }
    }

    expect({
      dirs,
      hasLicenseFile,
      hasMitLicense,
      hasReadmeFile: existsSync(path.join(SKILLS_DIR, "README.md")),
      invalidSkills,
    }).toStrictEqual({
      dirs: [...EXPECTED_SKILLS],
      hasLicenseFile: true,
      hasMitLicense: true,
      hasReadmeFile: true,
      invalidSkills: [],
    });
  });

  it("matches every MCP tool in skills/mailquilt-mcp/SKILL.md against packages/core/src/mcp/mcp-tools.ts", () => {
    const sourceTools = extractMcpToolNamesFromSource();
    const skillText = readSkillFile("mailquilt-mcp");

    const citedTools = new Set<string>();

    for (const match of skillText.matchAll(MCP_TOOL_CODE_PATTERN)) {
      const token = match.groups?.tool;

      if (token !== undefined && token !== "invalid_scope") {
        citedTools.add(token);
      }
    }

    const unknownCited = [...citedTools].filter((t) => !sourceTools.has(t));
    const missingFromSkill = [...sourceTools].filter((t) => !citedTools.has(t));

    expect({
      hasApprovalUrl: skillText.includes(
        "/settings?tab=mcp-approvals&approvalId=mpa_"
      ),
      missingFromSkill,
      sourceToolCount: sourceTools.size,
      unknownCited,
    }).toStrictEqual({
      hasApprovalUrl: true,
      missingFromSkill: [],
      sourceToolCount: 9,
      unknownCited: [],
    });
  });

  it("matches every API key scope in skills/mailquilt-api/SKILL.md against packages/domain/src/organizations/api-key.ts", () => {
    const sourceScopes = extractApiKeyScopesFromSource();
    const skillText = readSkillFile("mailquilt-api");
    const citedScopes = new Set<string>();

    for (const match of skillText.matchAll(SCOPE_TOKEN_PATTERN)) {
      const scope = match.groups?.scope;

      if (scope !== undefined) {
        citedScopes.add(scope);
      }
    }

    const unknownCited = [...citedScopes].filter((s) => !sourceScopes.has(s));

    const missingFromSkill = [...sourceScopes].filter(
      (s) => !citedScopes.has(s)
    );

    expect({
      missingFromSkill,
      sourceScopeCount: sourceScopes.size,
      unknownCited,
    }).toStrictEqual({
      missingFromSkill: [],
      sourceScopeCount: 22,
      unknownCited: [],
    });
  });

  it("matches every CLI subcommand and all four template formats in skills/mailquilt-cli/SKILL.md", () => {
    const sourceCommands = extractCliCommandsFromSource();
    const skillText = readSkillFile("mailquilt-cli");
    const citedCommands = new Set<string>();

    for (const match of skillText.matchAll(CLI_CMD_PATTERN)) {
      const candidate = match.groups?.cmd?.trim() ?? "";

      if (sourceCommands.has(candidate)) {
        citedCommands.add(candidate);
      } else {
        const firstWord = candidate.split(" ")[0] ?? "";

        if (sourceCommands.has(firstWord)) {
          citedCommands.add(firstWord);
        } else {
          citedCommands.add(candidate);
        }
      }
    }

    const unknownCited = [...citedCommands].filter(
      (c) => !sourceCommands.has(c)
    );

    const missingFromSkill = [...sourceCommands].filter(
      (c) => !citedCommands.has(c)
    );

    const missingFormats = ["visual", "mjml", "html", "markdown"].filter(
      (fmt) => !skillText.includes(`\`${fmt}\``)
    );

    expect({
      missingFormats,
      missingFromSkill,
      sourceCommandCount: sourceCommands.size,
      unknownCited,
    }).toStrictEqual({
      missingFormats: [],
      missingFromSkill: [],
      sourceCommandCount: 11,
      unknownCited: [],
    });
  });

  it("cites valid exported @mailquilt/sdk entry points and v0.10.0 safety guidance in SDK and API skills", () => {
    const sdkIndex = readFileSync(
      path.join(REPO_ROOT, "packages", "sdk", "src", "index.ts"),
      "utf-8"
    );

    const sdkSkill = readSkillFile("mailquilt-sdk");
    const apiSkill = readSkillFile("mailquilt-api");

    const requiredSymbols = [
      "createMailquiltClient",
      "paginateCursor",
      "isMailquiltApiError",
      "hasErrorTag",
      "MailquiltApiError",
      "verifyWebhookSignature",
      "MAILQUILT_WEBHOOK_HEADERS",
    ];

    const missingInSdk = requiredSymbols.filter(
      (symbol) => !sdkIndex.includes(symbol)
    );

    const missingInSkill = requiredSymbols.filter(
      (symbol) => !sdkSkill.includes(symbol)
    );

    const requiredV10Facts = [
      "subject",
      "sandbox",
      "requiredVariables",
      "Lettermint",
      "Cloudflare Email",
      "Resend",
      "Brevo",
      "0.08%",
      "2.0%",
      "102 KiB",
      "Apple Intelligence",
      "§ 5 DDG",
      "consent_artifacts",
      "Verified Human CTR",
      "JSON.stringify(req.body)",
    ];

    const missingApiFacts = requiredV10Facts.filter(
      (fact) => !apiSkill.includes(fact)
    );

    const missingSdkFacts = requiredV10Facts.filter(
      (fact) => !sdkSkill.includes(fact)
    );

    expect({
      missingApiFacts,
      missingInSdk,
      missingInSkill,
      missingSdkFacts,
    }).toStrictEqual({
      missingApiFacts: [],
      missingInSdk: [],
      missingInSkill: [],
      missingSdkFacts: [],
    });
  });

  it("contains zero hardcoded Bearer secrets, AI attribution strings, or retired runtime terms", () => {
    const filesToCheck = [
      path.join(SKILLS_DIR, "README.md"),
      ...EXPECTED_SKILLS.map((name) => path.join(SKILLS_DIR, name, "SKILL.md")),
    ];

    const violations: string[] = [];

    for (const filePath of filesToCheck) {
      const text = readFileSync(filePath, "utf-8");
      const rel = path.relative(SKILLS_DIR, filePath);

      if (HARDCODED_SECRET_PATTERN.test(text)) {
        violations.push(`${rel}: hardcoded Bearer secret pattern`);
      }

      if (AI_ATTRIBUTION_PATTERN.test(text)) {
        violations.push(`${rel}: AI attribution pattern`);
      }

      if (RETIRED_RUNTIME_PATTERN.test(text)) {
        violations.push(`${rel}: retired runtime term`);
      }
    }

    expect(violations).toStrictEqual([]);
  });
});
