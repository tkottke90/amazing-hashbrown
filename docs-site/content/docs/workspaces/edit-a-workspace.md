---
title: Edit a workspace
order: 6
updated: 2026-12-14
---

Open the workspace and select **Edit** (**Actions → Edit workspace** on a phone). A **Workspace settings** drawer opens.

## What you can change

- **Name**
- **Description**: shown on the Overview tab.
- **Goal**: what the workspace is for. The agent reads it.
- **Remote URL**: the git remote, if the workspace has one.

## What is fixed

A **Read-only after creation** group shows the **Location**, **JavaScript** and **Python** dependency isolation, **Git** and **Wiki** binding. To change any of these, create a new workspace.

## Delete a workspace

**Delete** asks you to confirm. What the confirm says depends on where the folder lives:

- **Managed folder** (under the app's projects or temporary directories): the folder and everything in it is deleted permanently. If the repository has uncommitted changes or unpushed commits, the confirm warns that they will be lost.
- **Folder outside the managed directories** (older workspaces): the workspace is removed from the app and the files are kept on disk.

A workspace's bound wiki is kept. Deleting a project also destroys its ephemeral wiki.
