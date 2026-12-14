---
title: Let the agent update a widget
order: 9
updated: 2026-12-14
---

An agent can keep a widget's content current. It cannot add or delete widgets, change their type, or touch a System widget.

## Point the agent at a widget

Each widget (except System and Spacer) has a copy button (**Copy dashboard/widget target for an agent**). It copies a sentence such as:

```text
Update the widget titled "Backups this month" (id "backups-this-month", type "big-number") on the dashboard "Home" (id "default").
```

Paste it into a [chat](/docs/chats/send-a-message/) and say what to put there, for example "set it to today's open task count".

## What the agent can change

The agent uses the `update_dashboard_widget_content` tool. It changes only the content:

- Markdown and SVG: the content. An SVG can include [links and audio](/docs/dashboards/widget-types/).
- Big Number: the value and unit.
- Line Graph and Pie Graph: the CSV data and the colours.

It never changes the title, subtitle, size or position. Anything it leaves out keeps its current value. If you have more than one dashboard, it needs the dashboard id, which is why the copied sentence includes it.

## Who wrote it

A widget's footer shows where the last change came from and how long ago:

- **Manual**: you, through the drawer.
- **Agent**: an agent. If a script or automation set a maintainer label, it shows as **Agent · name**.
- **System**: a System widget.

## Update from a script

A scheduled task can run a script that updates a widget on a timer. The repository includes `bin/widget-update.ts`, which sends the new content to the running app:

```bash
tsx bin/widget-update.ts --id disk-space --data '{"value": 87, "unit": "%"}'
tsx bin/widget-update.ts --dashboard-id default --id disk-space --data '{"value": 87}'
```

`--id` and `--data` (JSON) are required. `--dashboard-id` defaults to `default`. Run it from a checkout of the repository, on the machine where the app is running, because it talks to `localhost` on the app's port. Pair it with a [scheduled task](/docs/workspaces/schedule-a-task/) to refresh a widget every hour, say.

A script's write shows as **Agent** in the footer, the same as a chat write.
