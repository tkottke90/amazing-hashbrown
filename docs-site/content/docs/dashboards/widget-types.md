---
title: Widget types
order: 6
updated: 2026-12-14
---

Every widget has a type, chosen when you add it. This page lists the fields each type has in the [widget drawer](/docs/dashboards/add-a-widget/). The live System type has its own page: [System widgets](/docs/dashboards/system-widgets/).

## Markdown

Free text. **Content (Markdown)** is rendered as Markdown. Use it for notes, checklists or a summary an agent keeps current.

## SVG

One hand-drawn image: a diagram, icon, badge or gauge. **Content (SVG)** must be exactly one root `svg` element. Anything else shows an inline "Invalid SVG" state in the card and is rejected when written through the API. The SVG is sanitized and shown in a sandbox.

## Big Number

One value with an optional unit. **Value** is a number; leave it blank to show N/A. **Unit** is free text, such as `GB` or `%`.

## Line Graph

A line chart. **CSV data (label,value)** takes a header row `label,value` followed by at least one data row:

```csv
label,value
Mon,12
Tue,18
Wed,9
```

Labels cannot contain commas, because quoting is not supported. **Color override (hex, optional)** sets the line colour as `#rgb` or `#rrggbb`. **Validate** checks the CSV without saving.

## Pie Graph

A pie chart from the same `label,value` CSV. **Color overrides (comma-separated hex, optional)** sets slice colours in order, for example `#3366ff,#ff6633`. If you give fewer colours than slices, they repeat.

## Spacer

Empty space. It has no title, no subtitle and no content. A spacer is invisible until [edit mode](/docs/dashboards/arrange-widgets/) is on, where it shows as a labelled placeholder you can drag and resize.

## Minimum sizes

A widget cannot be resized below its type's minimum, or above 12 columns by 8 rows. Sizes are in grid cells (columns × rows).

| Type                  | Minimum |
| --------------------- | ------- |
| Big Number            | 2 × 2   |
| Markdown, SVG, System | 3 × 2   |
| Line Graph            | 4 × 3   |
| Pie Graph             | 6 × 3   |
| Spacer                | 1 × 1   |
