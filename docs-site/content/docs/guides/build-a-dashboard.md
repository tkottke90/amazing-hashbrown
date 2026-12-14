---
title: Build a dashboard
section: Guides
order: 5
---

## Make a dashboard

Use the dashboard tabs at the top of the dashboard page to create a new dashboard, switch between them, rename them or delete them. Each has its own widgets. Set its description and its density (compact or roomy) from its settings panel.

## Add a widget

Open the widget drawer and choose a type. Give it a title and, depending on the type:

- **Markdown:** write the text.
- **Big Number:** set the value and an optional unit.
- **Line Graph and Pie Graph:** paste two-column CSV with a `label,value` header row. Labels cannot contain commas. You can set colors with hex values (`#rgb` or `#rrggbb`).
- **SVG:** paste SVG source. It is sanitized and shown in a sandbox. It can include links and an audio player; see below.
- **System:** choose a live metric the app computes from its own data.

## Add links and audio to an SVG widget

An SVG widget can hold clickable links and an audio player. Wrap text or shapes in `<a>` to make a link, and add an `<audio>` element to put a player in the card:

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
- **Not supported:** `<video>`, `<source>` and `autoplay`. Link to the file instead.

The agent can write these elements too, when it updates an SVG widget.

## Arrange it

Turn on edit mode. Drag a widget to move it, which shifts the others, and drag its handle to resize it. Add spacer widgets to open gaps. Turn edit mode off when you are done.

## Let the agent update a widget

Click the copy button on a widget to copy a sentence naming it. Paste that into chat and tell the agent what to put there, for example "update this widget with today's open task count". The agent can change the content of the widget, not its title, size or position.
