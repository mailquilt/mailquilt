# Mailquilt Official Agent Skills

Install the four official [Agent Skills](https://agentskills.io/) below to teach coding agents Mailquilt's REST API, `@mailquilt/sdk`, `mailquilt` CLI, and Remote OAuth 2.1 (CIMD) MCP Server.

**License:** MIT (see [`LICENSE`](./LICENSE) — free to install and embed in commercial applications and internal agent repositories).

## Installing Skills for Coding Agents

Install all four official skills automatically from this repository root:

```bash
npx skills add mailquilt/mailquilt
```

Install a single skill (for example `mailquilt-sdk`):

```bash
npx skills add mailquilt/mailquilt --skill mailquilt-sdk
```

Or copy a skill directory directly into your project's agent skills folder:

```bash
mkdir -p .agents/skills/mailquilt-sdk
cp skills/mailquilt-sdk/SKILL.md .agents/skills/mailquilt-sdk/SKILL.md
```

## Included Skills

| Skill | Directory | When to use |
| --- | --- | --- |
| `mailquilt-api` | `skills/mailquilt-api/SKILL.md` | Calling Mailquilt's 149 bearer-authenticated OpenAPI 3.1 HTTP endpoints across 17 tags, binary CSV/image uploads, 0-day body redaction, deliverability guardrails, and HMAC-SHA256 webhook verification. |
| `mailquilt-sdk` | `skills/mailquilt-sdk/SKILL.md` | Writing TypeScript or JavaScript integrations using the MIT-licensed `@mailquilt/sdk`, binary uploads, `paginateCursor`, `MailquiltApiError` `_tag` helpers (`isTag`, `hasErrorTag`), and `verifyWebhookSignature`. |
| `mailquilt-cli` | `skills/mailquilt-cli/SKILL.md` | Running `mailquilt` CLI workflows for GitOps Template pull/push across `visual`, `mjml`, `html`, and `markdown` formats with `--dry-run`, `expectedRevision` / exit code `3`, local webhook forwarding, and `agent-context`. |
| `mailquilt-mcp` | `skills/mailquilt-mcp/SKILL.md` | Connecting coding agents to `/mcp` over OAuth 2.1 CIMD, calling all 9 composite tools under `mcp:read` default, drafting content, and following non-bypassable human approval gates (`/settings?tab=mcp-approvals&approvalId=mpa_…`). |

## Validation

Every skill is validated in CI (`apps/docs/src/agent-skills.test.ts`, run via `bun --filter docs test` and `bun run verify:pr`) against Mailquilt's live source code:

- Every MCP tool name referenced in `skills/mailquilt-mcp/SKILL.md` must exist in `packages/core/src/mcp/mcp-tools.ts`.
- Every API key scope referenced in `skills/mailquilt-api/SKILL.md` must exist in `packages/domain/src/organizations/api-key.ts`.
- Every CLI subcommand referenced in `skills/mailquilt-cli/SKILL.md` must exist in `packages/cli/src/agent-context.ts`.
- Exported symbols referenced in `skills/mailquilt-sdk/SKILL.md` must exist in `packages/sdk/src/index.ts`.
- Every skill must ship with `skills/LICENSE` (MIT), valid YAML frontmatter, accurate `v0.14.0` safety invariants, zero hardcoded API keys, zero AI attribution, and zero retired-runtime references.
