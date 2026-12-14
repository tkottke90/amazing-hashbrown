---
title: Projects
order: 7
updated: 2026-12-14
---

A project is a workspace with a finish line. In the New workspace drawer, switch the mode at the top from **Workspace** to **Project**.

## What a project adds

On top of the workspace fields, a project has:

- **Win condition** (required): how you will know it is done, for example "The project is done when…".
- **Due date** (optional).
- An **ephemeral wiki**. The drawer says it plainly: it is the only write target while the project is active. Notes from the project go to this wiki and nowhere else.

The other fields (name, location, directory name, goal, git, dependency isolation) work as in [Create a workspace](/docs/workspaces/create-a-workspace/). Projects do not offer a wiki binding, because the ephemeral wiki takes that place.

## Find projects in the list

On the [workspaces page](/docs/workspaces/the-workspaces-page/), the **Projects** tab lists open projects, and the **Closed** tab lists finished ones.

## Close or abandon

On the workspace page, **Close project** and **Abandon** both start the same guided flow and ask you to confirm first. The difference is the end state: a project you close is marked closed, one you abandon is marked abandoned. While you are partway through, its status shows **Closing**, and opening the workspace takes you back to the flow. The steps are in [Close a project](/docs/workspaces/close-a-project/).

## Delete a project

Deleting a project deletes the folder like any workspace (see [Edit a workspace](/docs/workspaces/edit-a-workspace/)) and also destroys its ephemeral wiki. Close the project first if you want to keep any of that wiki's pages.
