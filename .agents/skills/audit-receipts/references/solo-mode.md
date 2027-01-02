# Solo mode (single-agent hosts without subagents)

When the host cannot spawn fresh-context subagents, run the full receipted workflow in one thread using **structural anti-anchoring** and **Asymmetric Proof Obligations** so precision stays high without an independent verifier window. Never shell out to nested agent CLIs (`claude -p`, `codex exec`, etc.) inside a session.

## 1. Scope, lead.txt setup & disclosure

- Run `python3 -I -S -B <skill-dir>/scripts/audit.py scope --out <audit-dir> ...` normally.
- If the repo exceeds ~20k LOC or 6 slices in solo mode, default to `gate` (`--runtime-only`) or ask the user to narrow paths so context does not saturate.
- Initialize `<audit-dir>/lead.txt` with `MODE gate|quick|standard|deep`, `BAR B-1: ...` (or `BAR default`), and `GAP solo-mode: executed in single-agent context without independent verifier isolation` (`check` skips redundant self-spot-checks when `GAP solo-mode:` is present, and `REPORT.md` states the limitation plainly).
- Write `<audit-dir>/map.md` with `- F1. <question?>` flows when running `gate`/`standard`/`deep` on 2+ slices (and complete each flow in `notes/F<n>.txt`).

## 2. Two-turn slice discipline (prevent confirmation bias)

Process slices one at a time, writing each slice's `notes/<S>.txt` immediately after reading it:
1. **Inventory pass:** read every file in the slice whole and emit factual `FILE`, `SITE`, and `ASSUME` lines with zero verdicts.
2. **Adversarial pass:** attack your own `ASSUME` lines against `INVARIANTS.md` and emit `FIND` / `CITE` / `FIX` / `BARPOINT` lines.
3. Run `audit.py check --pre-verify <audit-dir>` before starting verification.

## 3. Structural anti-anchoring verification pass

Because you wrote the `FIND` lines yourself, confirmation bias is your main risk. Break anchoring mechanically:
1. Run `python3 -I -S -B <skill-dir>/scripts/audit.py verify-plan <audit-dir> --write-inputs` — this strips your `FIX` prose and regroups findings into `<audit-dir>/inputs/<group>.txt`.
2. **Switch roles cleanly:** treat `<audit-dir>/inputs/<group>.txt` as if an unreliable junior reviewer wrote it. Re-open the real file at every `CITE` line in **reverse slice order** (bottom-to-top) and try to **disprove** each finding first.
3. Enforce **Asymmetric Proof Obligations**:
   - Every `Refuted` verdict MUST cite executable disproving code (never a comment, type cast, or bare helper call — open the callee body).
   - Every `bar` finding MUST have a mechanical `PROOF` (temp-copy repro or installed library quote) and a named `BARPOINT`.
   - Every `Confirmed` finding MUST trace the full trigger-to-sink path with nothing assumed.
4. Write `verify/<group>.txt` (all `VERDICT`, `SEVERITY`, `REFUTE`, and `PROOF` lines must live in `verify/`, never `notes/` or `lead.txt`).
5. In `standard`/`deep` mode, run targeted `rg` sweeps for verified `bar`/`high` findings and record `SWEPT <id>: <pattern> -> <result>` in `lead.txt` (plus `LESSON`/`NOLESSON` for clusters).
6. Add `AREA <name> <ready|blocked> <strong|solid|debt|risky>: ...` lines and `SUMMARY <one-sentence verdict>` to `lead.txt`, then run `audit.py check <audit-dir>` until `PASS` and `audit.py report <audit-dir>`.
