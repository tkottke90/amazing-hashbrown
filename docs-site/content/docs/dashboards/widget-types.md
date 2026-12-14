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

## SVG links and audio

An SVG widget can hold clickable links and an audio player. Wrap text or shapes in `a` to make a link, and add an `audio` element to put a player in the card:

```html
<svg viewBox="0 0 400 120">
  <a href="https://example.com/briefing">
    <text x="20" y="30" fill="#ffffff">Open the briefing</text>
  </a>
  <audio src="https://example.com/briefing.mp3" x="20" y="50" width="360" height="40"></audio>
</svg>
```

- **Links:** `href` must start with `http://`, `https://` or `mailto:`. A link opens in a new tab. Any other `href` is dropped and the text stays as plain text.
- **Audio:** `src` must be a full `http://` or `https://` address. A relative path such as `/briefing.mp3` is dropped, and no player is shown. The player shows its controls, never starts on its own, and loads nothing until you press play. Browsers can refuse to play plain `http` audio when the dashboard is opened over `https`.
- **Size:** `x`, `y`, `width` and `height` place the player inside the drawing. If you leave out `width` or `height`, the player is 320 by 40. The player scales with the drawing, so leave room for it in the `viewBox`.
- **Not supported:** `video`, `source` and `autoplay`. Link to the file instead.

The agent can write these elements too, when it [updates an SVG widget](/docs/dashboards/let-the-agent-update-a-widget/). Your browser contacts a link's address when you click it and an audio address when you press play; see [Your data stays yours](/docs/concepts/your-data/).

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
