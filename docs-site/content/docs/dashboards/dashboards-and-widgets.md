---
title: Dashboards and widgets
order: 2
updated: 2026-12-13
redirectFrom:
  - /docs/concepts/dashboards/
---

The **Dashboard** is the home page of the app: a grid of cards called **widgets**, each showing one piece of information. You can have several dashboards and switch between them, each with its own widgets, name, description and density (compact or roomy spacing).

![A dashboard with a note widget, a big number, a line chart and a pie chart](/img/docs/dashboard-light.png 'A dashboard with a note, a big number, a line chart and a pie chart.')

## Widget types

| Type       | What it shows                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------- |
| Markdown   | Free text you or the agent write                                                                  |
| SVG        | An image drawn as SVG, shown in a sandbox                                                         |
| Big Number | A single value with an optional unit                                                              |
| Line Graph | A line chart from two-column CSV data                                                             |
| Pie Graph  | A pie chart from two-column CSV data                                                              |
| Spacer     | Empty space, so you can control gaps in the layout                                                |
| System     | A live value the app computes from its own data, such as the app version or the tool failure rate |

System widgets are computed every time the dashboard loads and are never stored. You add them from the widget drawer. Everything else is stored as one file per widget inside the dashboard's folder, so it is just text you can read.

## Who writes to a widget

A widget's footer says where its last write came from: you, through the drawer, or an agent. An agent can only change a widget's content (the Markdown text, the chart data, the number), never its title, size or position. To point an agent at a specific widget, use the copy button on the widget: it copies a sentence naming the dashboard and widget that you can paste into chat.

## Layout

Widgets are ordered, not placed at coordinates. Turn on **Edit mode** to drag a widget to a new position (everything between shifts by one) and to resize it. Spacer widgets are only visible in edit mode. Edit mode always starts off when the page loads.

Next: [Build a dashboard](/docs/dashboards/build-a-dashboard/).
