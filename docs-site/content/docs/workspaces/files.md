---
title: Files
order: 9
updated: 2026-12-14
---

The **Files** tab is a file browser and editor for the workspace folder. It is the same folder the agent works in, so you see what it changes.

## The file tree

The tree lists the workspace's folders and files. Buttons above it:

- **New file** and **New folder** ask for a name (for example `notes.txt`) and create it.
- **Upload files** copies files from your computer into the workspace.
- **Refresh file tree** reloads it after the agent or a git command changes things.

Folders expand and collapse. Each entry has a delete button that asks first: a file delete says it cannot be undone, and a folder delete removes everything inside.

## Open and edit a file

Select a file to open it in a tab. Text files open in an editor with **Save**, **Discard**, **Collapse All** and **Expand All**. Markdown frontmatter can be folded. Images and media open in a preview, and media has a **Mute** toggle. A file the app cannot preview shows "Can't preview this file type", and a very large one shows "File is too large to open".

## When a file changes underneath you

If the file changes on disk after you opened it, usually because the agent edited it, a banner warns you before you overwrite it. Your choices:

- **Overwrite**: save your version over the one on disk.
- **Discard my edits**: drop your changes and take what is on disk.
- **Agent Resolve**: hand the conflict to the agent.

If the file was deleted on disk, the banner says so and offers **Discard my edits** only.

## On a phone

The tree and the editor take turns. Open a file to see the editor, and **Back to files** returns to the tree. The bottom bar's add button reads **Upload file**.
