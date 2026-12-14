---
title: Add and edit a widget
order: 5
updated: 2026-12-14
---

Select **Add widget** at the top right of the dashboard. It works with edit mode on or off. A drawer titled **Add widget** opens.

![The Add widget drawer for a Big Number widget](/img/docs/dashboard-widget-drawer-light.png 'The Add widget drawer. The fields below Type depend on the widget type.')

## Add a widget

1. Choose a **Type**: Markdown, SVG, Big Number, Line Graph, Pie Graph, System or Spacer.
2. Enter a **Title** and, if you want one, a **Subtitle**. A Spacer has neither.
3. Fill in the fields for that type. They are listed in [Widget types](/docs/dashboards/widget-types/); [System widgets](/docs/dashboards/system-widgets/) have their own page.
4. Select **Save**. For Line Graph and Pie Graph the drawer checks the CSV first and shows what is wrong if it fails.

A widget cannot change type after it is created. To switch, delete it and add a new one.

## Edit a widget

Each widget has a pencil button (**Edit widget**). The drawer reopens with the same fields, minus **Type**. For every type except System, the drawer also has two tabs:

- **Form**: the fields.
- **Raw**: the widget's whole file as text, with a **Validate** button that checks it before you save. Use it when you want to edit the stored file directly. If a widget's file is broken, the drawer opens on **Raw**.

## Delete a widget

The trash button (**Delete widget**) asks "Remove widget …? This cannot be undone." before deleting.

## Let an agent fill it in

The copy button on a widget copies a sentence that tells an agent which widget you mean. See [Let the agent update a widget](/docs/dashboards/let-the-agent-update-a-widget/).
