# A failed dependency is not terminal for its dependents: `dependency_failed` self-clears, and a Recoverable Exhausted Run never sets it

Issue #476: `hasBrokenDependency` treated `failed` as a state a task never leaves, but a failed Task can be retried (a drag to `queue`, a cron re-fire, a Narrowed Retry), and `releaseEligibleDependents` skipped every dependent not still `pending`, so a dependent marked `blocked/dependency_failed` stayed blocked after its parent succeeded and had to be requeued by hand, one by one. Decided: (1) a Recoverable Exhausted Run (GLOSSARY.md) is not a Broken Dependency, so its dependents stay `pending` as they do under a Handed-Off Run; (2) any dependent `blocked/dependency_failed` returns to `pending` when its dependency is re-queued, and is released normally when the dependency reaches `done`, whatever caused the earlier failure; (3) dragging such a dependent to `queue` while the dependency is still failed stays rejected.

## Considered Options

- Make every `failed` dependency non-breaking — rejected: a crashed or stalled parent would leave dependents silently `pending` with no visible reason, trading a loud bug for a quiet one.
- A new `dependency_exhausted` blocked reason for Recoverable Exhausted Runs — rejected: a new status variant through board rules and UI, when the Handed-Off Run precedent already covers "parent needs attention, dependents wait".
- Unblock only when the dependency reaches `done`, not on re-queue — rejected: dependents would sit in the blocked column for the whole retry and keep returning 409 on drag.

## Consequences

Because the Exhaustion Cap turns a streak's second Exhausted Run into a Handed-Off Run, any Exhausted Run that settles as `failed` is by construction the first in its streak; no streak query is needed to recognize a Recoverable Exhausted Run. Reverting dependents on re-queue means a retry that then fails for a non-recoverable reason re-blocks them.
