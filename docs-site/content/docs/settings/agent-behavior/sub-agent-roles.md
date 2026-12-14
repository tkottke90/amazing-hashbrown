---
title: Sub-agent roles
order: 1
updated: 2026-12-14
---

A **role** fixes which provider, model and system prompt a sub-agent uses. The agent only picks a role by name. For how sub-agents work, see [Sub-agents and roles](/docs/chats/sub-agents/). Roles are managed in the **Sub-Agents** card at the bottom of **Settings → Agent behavior**.

Role changes apply immediately. They do not wait for **Save changes**.

## Add a role

#### In the app

1. In the **Sub-Agents** card, select **Add role**.
2. Enter a **Name**: lowercase letters, digits and hyphens, such as `code-reviewer`. This is the name the agent passes as `role`.
3. Under **Provider / Model**, pick a provider and model. Leave it as **System default** to use the default provider. **Clear** resets it.
4. Optionally add a **System prompt**. It is appended to the sub-agent's own system prompt.
5. Save the drawer.

#### In config.yaml

Roles live under `agent`, with `defaultRole` naming the one used when the agent names none.

```yaml
agent:
  defaultRole: code-reviewer
  roles:
    code-reviewer:
      provider: local
      model: llama3.1:8b
      systemPrompt: Review the diff for bugs. Be brief.
```

## Change the default role

#### In the app

1. In the **Sub-Agents** card, select **Make default** on a role. The current default shows a **Default** badge.

#### In config.yaml

Set `agent.defaultRole` to the role's name.

## Edit or remove a role

#### In the app

1. Select **Edit** on a role to change its model or prompt, or **Remove** to delete it. Removal asks you to confirm and cannot be undone.

#### In config.yaml

Edit or delete the entry under `agent.roles`.

At least one role always exists, so the last one cannot be removed.
