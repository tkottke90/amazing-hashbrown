---
title: Create a workspace
order: 3
updated: 2026-12-14
---

Open **Workspaces** and select **New workspace**. A drawer opens with two modes at the top: **Workspace** and **Project**. This page covers a plain workspace; a [project](/docs/workspaces/projects/) is a workspace with a win condition and a due date.

![The New workspace drawer with name, location, directory name, goal, wiki binding, git and dependency fields](/img/docs/workspace-create-light.png 'The New workspace drawer. A workspace needs only a name and a directory name.')

You can also ask the agent in any chat with `/create-workspace`.

## Name, location and directory

- **Name** (required): what the workspace is called in the app. Names are unique.
- **Location** (required): **Projects** keeps the folder under the app's projects directory. **Temporary** puts it in a temp directory that is deleted on reboot.
- **Directory Name** (required): the folder's name on disk. It fills itself in from the name; edit it if you want something different.

You cannot change the location or directory after creating the workspace.

## Goal

**Goal** is free text: what the workspace is for. The agent reads it, so a sentence about the outcome is more useful than a title. You can change it later in [workspace settings](/docs/workspaces/edit-a-workspace/).

## Wiki binding

**Wiki binding** decides where the agent may write notes from this workspace:

- **None**: no bound wiki. The workspace can write to any wiki domain that is not bound to a different workspace.
- **Create new wiki…**: makes a new domain and binds it. The name field defaults to the workspace name.
- An existing domain from the list.

With a bound wiki, notes from this workspace are written only to that wiki. See [Control what the agent writes](/docs/wiki/control-what-it-writes/) for how write scope works. The binding is fixed once the workspace exists.

## Git repository

Turn on **Git repository** to track the workspace against a remote, then enter the **Remote URL** (HTTPS or SSH, for example `https://github.com/org/repo`). The URL is required when the switch is on. Credentials for private remotes are set under [Git credentials](/docs/settings/workspaces/git-credentials/). Day-to-day use is covered in [Git](/docs/workspaces/git/).

## Dependency isolation

Two checkboxes: **JavaScript (node_modules)** and **Python (venv)**. Tick one to give the workspace its own dependency folder, so installs for one workspace do not leak into another. Both are fixed after creation, and closing a project offers to clean them up.

## Create

Select **Create workspace**. The button reads **Creating…** while it works, and the new workspace opens when it is done.
