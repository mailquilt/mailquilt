# Severity

Rate what would actually go wrong if nobody touched the code for a month, and for whom. Don't rate how bad the code looks or how sure you are.

## The project's bar

The project's own bar comes first. If the project writes down what blocks a release or a merge, in a review guide, contributing guide, release checklist or instruction file, that's the bar. The lead (the agent running the audit) copies each of its points as a numbered `BAR` line (`B-1`, `B-2`, ...), in the project's own words.

A finding meets the bar only if it matches one of those points, and a `BARPOINT` line names which and why. Severities below the bar still follow the definitions here.

Apply each point as written, both ways. If the project's bar says the code must do what its docs promise, a real gap between a documented behavior and the code is at the bar, even when the fix is one line. If a point is narrower than the default below, the narrower one applies.

## The default bar

Where the project has none (`BAR default`), a finding is at the bar if, in realistic use, it gives:

- **B-1:** a security hole someone can reach, such as reading or changing another user's or tenant's data, running code, or getting a secret
- **B-2:** lost or corrupted data
- **B-3:** money charged, paid or recorded wrongly, or wrong results that people make decisions from, such as a report, an export, a checkout/approval display driving user consent, or a calculation. A cosmetic display discrepancy where the right figure is charged, stored, and confirmed accurately elsewhere is `high` at most
- **B-4:** an irreversible or harmful action done to someone who mustn't get it, or done twice (such as a double charge, duplicate mutation/deletion, or duplicate message to an external recipient)
- **B-5:** a crash or failure in a main workflow, or a deployment or upgrade that fails. A contained single-request HTTP 500 on malformed input that does not crash the process or break the main workflow is `high` or `medium` — never inflate a recovered 500 error into a `B-1` security/limit bypass without proof
- **B-6:** code that does something other than what its docs, API or UI promise, where the gap itself causes one of the harms above, such as a permission check the docs promise that the code never makes. A default or limit that differs from the docs is `medium`, or `high` if users will rely on it
- **B-7:** a main workflow that keyboard or screen reader users can't complete

## Severities

| Severity | Means | Examples |
| --- | --- | --- |
| `bar` | Meets a point of the bar, named in a `BARPOINT` line. Needs proof to stay here | Any signed-in user can read another account's records. A retry can charge twice. A migration fails on a table with existing rows |
| `high` | A real defect with real reach, short of the bar, or a defect in built code that planned work will make reach the bar without that code changing | A failure leaves a job stuck until someone notices. Missing role checks while every user is still an admin, with roles on the roadmap |
| `medium` | A real defect with limited reach, or a maintenance cost a senior engineer on this project would ask to fix | A rare edge case with a workaround. The same rule written in two places that must change together. A security control with no test. A test that would still pass with the code it's named for broken |
| `low` | True and worth fixing, but small | A misleading name. An unused export. A test that duplicates another |
| `nit` | Taste-adjacent tidiness with a concrete reason | An export used only in its own file. A stale comment that misleads nobody |

These aren't findings at all:

- personal preference with no cost
- "could be cleaner"
- anything that needs an attacker who already has the access they'd gain

A product choice the project made, such as not verifying email addresses, isn't a defect either. If you think it's wrong, question it as a decision, with evidence.

## Example: a docs promise, at the bar and below it

Take a project whose bar has the point `B-2: every command does what its docs say`.

- **At the bar.** The docs say `fmt --check` exits with status 1 when any file needs formatting, so CI can fail on it. The code prints the files but always exits 0. So every project that follows the docs has a CI step that can't fail. The gap is in documented behavior that users rely on, in realistic use. It's `bar`, with `BARPOINT ... B-2: the documented exit status of fmt --check is never 1`. It's one line to fix, and it's still at the bar. Rating it `low` because the code looks small is the mistake to avoid.
- **Below it.** A doc comment on an internal helper says it returns an empty list when nothing matches, and it returns `null`. Every caller handles both, and no user or integrator reads that comment. The docs B-2 means are the ones users rely on, and nothing a user does goes differently. It's `low`, with the verifier saying "below B-2: an internal comment no user relies on, and every caller handles null".

Without a project bar, the same `fmt --check` gap is judged by the default `B-6`. It's at the bar only if the gap itself causes one of the harms in B-1 to B-5. It doesn't, so it's `high`, because users rely on that exit status.

## Three checks before rating

- **Reach.** Can real input on a real path get there today? If only a future change could trigger it, say which change, and rate it no higher than `high`.
- **Difficulty.** How hard is it to trigger: any user, a signed-in user, an admin, a timing window, a crash at one exact moment? Harder lowers severity unless the damage is severe.
- **Context.** Rate in the setting the project states. Its docs may say a part is a stand-in for development, or set an operating rule such as running one worker. A problem that only happens when that rule is broken isn't at the bar. Rate it by how likely the rule is to be broken, and say whether anything enforces it.

## Planned work that isn't built yet

Rate what's built and documented as it is now. A gap that matters only for planned, unbuilt work isn't a defect today. In such a gap, the code doesn't yet do what a roadmap item will need. Examples are one tax rate where a planned feature needs one per region, text in one language where translations are planned, or a query that suits today's pages but not a planned report over every account. Rate it `low` at most, and send it to the roadmap item with a `ROUTE` line, rather than raising it as a defect.

The line is whether the planned work has to change this code anyway. If building the feature means adding or changing this code, the gap is planning. If the code is already wrong in a way the planned work will expose without touching it, it's a defect. An example is endpoints with no role check while roles are about to arrive. Rate it by the harm it will cause, `high` at most until the planned work ships. A gap the docs or UI already promise as working is rated as a broken promise now.

## Keeping the line in the same place

Models differ in how readily they call something serious. These rules keep the line between severities the same, whoever rates:

- A finding is `bar` only when you can write its `BARPOINT`: the point's number and the harm, in one sentence, for a user or system on a real path today. If the sentence needs "could", "might", or "if someone later", it isn't `bar`. The harm must be what the point's own words describe, not a neighbour of it. A slow report isn't lost data, and a duplicate benign UI toast or internal log isn't a double charge or external action. If the point has to be read more widely to fit, the finding isn't `bar`.
- In a typical audit, most findings are `medium` or below. If more than a few of yours are at the bar, reread each against the point you named.
- Never lower a finding because the fix is small, or raise one because the code looks careless. Severity is about what happens, not about the diff.
