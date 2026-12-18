# Deterministic tools and consumer checks

Tools are cheap ($0 LLM tokens) and catch classes of defects that line-by-line reading misses. Record every tool run in `<audit-dir>/lead.txt` as `TOOL <name>: <command> -> <result>` (or `GAP <category>: <why>`). Every tool finding still becomes a `T-` finding and goes through verification.

## 1. Run the project's own checks first

Inspect CI workflows (`.github/workflows/`, `.gitlab-ci.yml`), `package.json` scripts, `Makefile`, `pyproject.toml`, and pre-commit configs. Run the project's pinned versions via its own task runner.

## 2. Run consumer & build-surface checks (high ROI for libraries/packages/CLIs)

CI often tests source inside the monorepo while missing bugs that break real external consumers. When auditing published packages, SDKs, or CLIs, run throwaway temp-copy checks when safe:
- **Packed artifact check:** pack tarballs (`npm pack` / `pnpm pack` / `python -m build`), install into a temp project, and verify every documented export/subpath imports cleanly in Node/SSR/target runtime with zero missing dependencies or leaked internal types.
- **Strict consumer typecheck:** compile a small consumer test against packed `.d.ts` files under strict flags (`skipLibCheck: false`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true` for TS; `mypy --strict` / `pyright` for Python).
- **Public surface parity:** verify exported symbols, CLI `--help` flags, JSON schemas, and custom-element/OpenAPI manifests match the README and code.

## 3. Cover missing deterministic categories

| Category | Examples |
| --- | --- |
| Types & lint | `tsc --noEmit`, ESLint, oxlint, Biome, mypy, pyright, ruff, `go vet`, clippy |
| Tests | Project's test suite (in a throwaway copy if tests write files) |
| Vulnerable dependencies | `pnpm`/`npm audit`, `pip-audit`, `govulncheck`, `cargo-audit`, OSV-Scanner |
| Secrets (redacted!) | `gitleaks detect --redact=100`, `trufflehog --no-verification` with values redacted |
| Static security | Semgrep, CodeQL, bandit, gosec |
| Dead code & weak tests | `inventory.md` (deps, exports, unimported files, dup & weak tests), knip, vulture |
| Cycles & complexity | `cycles.tsv`, scc, lizard |

## Rules

- **Redact all secrets:** never print, quote, or write raw secret values into context, `lead.txt`, `CITE`, or `REPORT.md`. Quote only the non-secret line prefix (e.g., variable/key name) + redacted placeholder.
- **Record clean results too:** e.g., `TOOL audit: pnpm audit -> 0 vulnerabilities` — they back up `Area Health`.
- **Check `inventory.md` leads against code:** static scripts cannot see framework-loaded plugins or dynamic strings; dismiss false leads with `GAP inventory <row>: <why>`.
