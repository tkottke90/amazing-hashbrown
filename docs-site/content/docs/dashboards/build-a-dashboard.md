---
title: Build a dashboard
order: 3
updated: 2026-12-13
redirectFrom:
  - /docs/guides/build-a-dashboard/
---

## Make a dashboard

Use the dashboard tabs at the top of the dashboard page to create a new dashboard, switch between them, rename them or delete them. Each has its own widgets. Set its description and its density (compact or roomy) from its settings panel.

## Add a widget

Open the widget drawer and choose a type. Give it a title and, depending on the type:

- **Markdown:** write the text.
- **Big Number:** set the value and an optional unit.
- **Line Graph and Pie Graph:** paste two-column CSV with a `label,value` header row. Labels cannot contain commas. You can set colors with hex values (`#rgb` or `#rrggbb`).
- **SVG:** paste SVG source. It is sanitized and shown in a sandbox.
- **System:** choose a live metric the app computes from its own data.

## Arrange it

Turn on edit mode. Drag a widget to move it, which shifts the others, and drag its handle to resize it. Add spacer widgets to open gaps. Turn edit mode off when you are done.

## Let the agent update a widget

Click the copy button on a widget to copy a sentence naming it. Paste that into chat and tell the agent what to put there, for example "update this widget with today's open task count". The agent can change the content of the widget, not its title, size or position.
