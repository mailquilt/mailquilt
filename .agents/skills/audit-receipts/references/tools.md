# Deterministic tools, consumer checks, and offline accelerators

Tools are cheap ($0 LLM tokens) and catch classes of defects that line-by-line reading misses. Record every tool run in `<audit-dir>/lead.txt` as `TOOL <name>: <command> -> <result>` (or `GAP <category>: <why>`). Every tool finding still becomes a `T-` finding and goes through verification.

**Sandbox rule:** commands tagged `[sandbox-required]` execute repository code, plugins, or config hooks — run them ONLY inside a Tier 1/2 sandboxed temp copy (or skip and record `GAP` under Tier 3 static-only). Never pass `--trust-repo-config` on untrusted repos.

## 1. Run the project's own checks first `[sandbox-required]`

Inspect CI workflows (`.github/workflows/`, `.gitlab-ci.yml`), `package.json` scripts, `Makefile`, `pyproject.toml`, and pre-commit configs. Run the project's pinned versions via its own task runner inside a sandboxed copy.

## 2. Consumer & build-surface checks `[sandbox-required]` (high ROI for libraries/SDKs/CLIs)

CI often tests source inside the monorepo while missing bugs that break real external consumers. When auditing published packages, SDKs, or CLIs:
- **Packed artifact check:** pack tarballs (`npm pack` / `pnpm pack` / `python -m build`), install into a temp project, and verify every documented export/subpath imports cleanly in Node/SSR/target runtime with zero missing dependencies or leaked internal types.
- **Strict consumer typecheck:** compile a small consumer test against packed `.d.ts` files under strict flags (`skipLibCheck: false`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true` for TS; `mypy --strict` / `pyright` for Python).
- **Public surface parity:** verify exported symbols, CLI `--help` flags, JSON schemas, and custom-element/OpenAPI manifests match the README and code (check `inventory.md` `publint` export-contract rows first).

## 3. Hardened & offline-safe CLI / SARIF accelerators

Prefer offline, non-mutating, repo-config-isolated flags when tools are installed locally:

| Category | Safe / hardened command | Sandbox tier |
| --- | --- | --- |
| **Secrets (hardened & redacted)** | `gitleaks detect --no-git --config <external-default.toml> --ignore-gitleaks-allow --max-decode-depth=2 --redact=100` (or pipe `git log -p` via `stdin`); `trufflehog --no-verification` with values redacted | Safe (read-only) |
| **Python lint/security** | `ruff check --no-fix --isolated --output-format=json .` · `mypy --output=json` | Safe (`ruff --isolated`); `[sandbox-required]` (`mypy` plugins) |
| **Static security (SARIF)** | `opengrep` / `semgrep scan --config <local-rules-path> --metrics=off --disable-version-check --no-git-ignore --sarif` (offline rulesets only) · `bandit -r -f json` · `gosec -fmt=json ./...` | Safe (external rulesets) |
| **Structural AST queries** | `ast-grep scan --json` (with external rule file, never untrusted repo rules) | Safe |
| **Go / Rust static checks** | `go vet -json ./...` · `cargo clippy --message-format=json` | `[sandbox-required]` (`build.rs`/plugins) |
| **JS/TS types & lint** | `tsc --noEmit` · `oxlint` · `eslint` · `biome check` | `[sandbox-required]` (ESLint/TS plugins) |
| **Vulnerable deps (offline-first)** | `osv-scanner --offline --lockfile=<lockfile>` · `pnpm`/`npm audit` · `pip-audit` · `govulncheck` · `cargo-audit` | Safe (`osv-scanner --offline`); network otherwise |
| **Built-in stdlib pre-scans ($0)** | `scope` auto-generates `prescan.json`, `cycles.tsv`, `arch_metrics.tsv`, `pkg_metrics.tsv`, `perf_candidates.tsv`, `HISTORY_SEEDS.md`, `sites_counts.tsv`, and `inventory.md` (deps, exports, publint, route auth parity, env drift, static security, weak tests) | Always safe (`python3 -I -S -B`) |

## Rules

- **Redact all secrets:** never print, quote, or write raw secret values into context, `lead.txt`, `CITE`, or `REPORT.md`. Quote only the non-secret line prefix (e.g., variable/key name) + redacted placeholder.
- **Record clean results too:** e.g., `TOOL audit: osv-scanner --offline -> 0 vulnerabilities` — they back up `Area Health`.
- **Check `inventory.md` & `perf_candidates.tsv` leads against code:** static scripts cannot see framework-loaded plugins or dynamic strings; dismiss false leads with `GAP inventory <row>: <why>`.
- **Never flag noise from structural metrics:** clean facade/index re-export barrels with zero business logic are not "God hubs"; test fixtures, generated code, and one-off migration scripts are not architectural coupling debt; cold-path style preferences are not defects.
