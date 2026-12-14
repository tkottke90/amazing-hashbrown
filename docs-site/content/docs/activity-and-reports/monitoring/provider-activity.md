---
title: Provider activity
order: 2
updated: 2026-12-14
---

The **Provider Activity** section of [Monitoring](/docs/activity-and-reports/monitoring/) shows each configured provider's concurrency limit and who is using it, live. If no provider is configured it says "No providers configured."

## Provider bars

Each provider has a bar on the right under **Providers** with:

- its name and a status label;
- one dot per slot: a filled dot is a request holding a slot (hover for what it is), an outlined dot is a free slot;
- a count such as `1/2`, active over the maximum. A provider with no limit shows `∞`.

The maximum is the provider's **Max concurrent requests** setting. See [Provider options](/docs/settings/model-providers/provider-options/).

| Status  | Meaning                                                   |
| ------- | --------------------------------------------------------- |
| Idle    | Nothing is using the provider.                            |
| Healthy | Some slots are in use and some are free.                  |
| Busy    | Every slot is in use and nothing is waiting.              |
| Full    | Every slot is in use and at least one request is waiting. |

## The Green Room

The **Green Room** on the left holds everything that is not seated on a provider yet, in one lane per provider. A lane lists tasks pinned to that provider that have not started, and live requests that are blocked waiting for a slot.

## Re-pin a queued task

Drag a queued task's chip from the Green Room onto a different provider's bar to pin it there instead. A chip for a request that is already running cannot be moved.
