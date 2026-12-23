# Curation is a code-driven background job, not a ReAct agent or a task

A Curation Run lints every Wiki Domain in code, makes one isolated model call with structured output for each Finding that needs judgment, and stores the results in tables in the shared database, not in any context window. It runs as its own background job and appears as a Thread (ADR-0083) and, while collecting, an Inbox row, not as a Task. Reviewing it is started from the Wiki page. A ReAct orchestrator dispatching Sub-Agent Tasks was rejected: a Dispatch returns only a free-text summary and starts a turn in the parent for every completion, and the order of the work is already known. A Task was rejected because a running Task holds its scope's only slot, so a long run would stall every other Inbox task.

This departs from ADR-0015, which preferred Tasks over a dedicated review surface. That decision covered a single question per item; a Curation Run is many linked decisions applied together, which needs its own screen.

## Consequences

Changes are applied by code from the recorded decisions. Free text from the user is only ever turned into a new proposal, never executed at apply time.
