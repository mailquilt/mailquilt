# Solo Mode (no subagents or pasted snippets)

Use this protocol when Step 0 finds no fresh-context subagent primitive, when running solo, or when reviewing a pasted code snippet `<150` lines with no repo.

## 5-stage blinded solo workflow

### Stage 1 — Framing redaction & scope freeze
- Read raw `git diff --no-ext-diff -U5` and `<base>` rules **without** reading PR descriptions, commit messages, or author commentary in Pass 1.
- Treat inline `// safe`, `# nosec`, or `// audited` comments as unverified claims.
- **Pasted code (no repo):** save the snippet with 1-indexed line numbers to `<tmp>/snippet.txt` (or assign explicit line numbers inline if read-only) so every citation is anchored to `snippet.txt:<line>`.

### Stage 2 — Scoreless Pass 1 hunting (checkpointed to disk)
- Run two distinct mental passes over the diff:
  1. **Standard order:** logic, removed guards, error paths, contracts, security, tests.
  2. **Reversed file order:** construct 3–5 concrete boundary/failure inputs per modified function and trace old-vs-new execution.
- Write `<tmp>/candidates.txt` with `PASSES 2 solo <n>`, one `FILE <path>: <checked>` line per changed file, and all suspicions as prose-free falsifiable tuples (`C1 path:line: [class] precondition=... | path=... | effect=... | falsify=...`) plus verbatim `CITE` lines — with **zero severity ratings, confidence scores, or fix prose**.

### Stage 3 — Mechanical mid-pass gate
- Run `python3 -I -S -B <skill-dir>/scripts/check_review.py --pre-verify --base <base> < <tmp>/candidates.txt` to catch invalid lines or missing file coverage before Pass 2 begins. For pasted snippets (no repo), run without `--base` from `cwd=<tmp>` citing relative `snippet.txt:<line>` (or skip the script gate if read-only).

### Stage 4 — Anti-anchored Pass 2 verification (asymmetric proof obligations)
- Re-read `<tmp>/candidates.txt` fresh from disk at the tail of context.
- For **every** candidate, apply 4 mandatory steps under [verifying.md](verifying.md)'s asymmetric proof obligations:
  1. **Cold restatement:** reduce to one concrete `input trigger -> flawed op -> bad state` sentence; vague claims drop or refute.
  2. **Fresh source + upstream guard re-read:** re-open target lines, callers, middleware, and callee bodies from disk (never rely on Pass 1 memory — 40% of false alarms miss an upstream guard).
  3. **Concrete falsification search:** actively search for the exact condition named in `falsify=`; refute only with executable read code (never comments/types/unread helper names). For pasted snippets with unseen callers, emit `Question` or `Unverifiable` rather than guessing `Confirmed`.
  4. **Anti-rationalization check:**

| Solo-mode temptation | Required counter-action |
| --- | --- |
| *"I already read this file in Pass 1; skip re-read."* | Re-open target lines + callers/guards fresh from disk. |
| *"Pattern looks obviously unsafe; mark Confirmed."* | Trace concrete data flow and check upstream guards first. |
| *"Only 2 candidates left; skim the tail."* | Run all 4 steps on every candidate; never compress the tail. |
| *"It's a pasted snippet; skip citations."* | Number snippet lines, cite exact lines, and state unseen-caller assumptions under `Question`/`Unverifiable`. |

### Stage 5 — Final check & report
- Validate the full notes with `python3 -I -S -B <skill-dir>/scripts/check_review.py --base <base>` (`PASSES 2 solo <n>`) until it prints `PASS`, then write the Step 5 report and note in `Checked:` that Solo Mode ran without independent subagents.
- Never invoke nested `codex exec` or `claude -p` inside a sandboxed agent session.
