# Every agent activity is a Thread

Any unit of agent work that calls a model is tracked through one system: a row in the Threads table, with its model calls recorded in Observability under that Thread. This holds even when there is no conversation to read, such as a background Curation Run. It keeps the Threads page the one complete list of what the agent has done, and lets Thread Reports, usage tracking and archiving work on new kinds of activity without each building its own.

## Considered Options

- A feature keeping its own run table as the only record — rejected: its model calls would be missing from the Threads page and from per-thread reports.

## Consequences

A feature may still keep its own records for feature-specific state, but those sit alongside its Thread and never replace it.
