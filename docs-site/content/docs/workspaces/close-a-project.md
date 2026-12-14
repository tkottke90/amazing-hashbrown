---
title: Close a project
order: 8
updated: 2026-12-14
---

Closing a project keeps what you learned in it. The flow has three steps and a summary, shown in a step list on the left. **Close project** and **Abandon** run the same steps; the heading reads **Closing** or **Abandoning**.

## Step 1: Wiki snapshot

The app copies the project's ephemeral wiki as soon as the step opens, so its knowledge survives independently of the rest of the close. It runs by itself. If it fails, the error is shown and the step can be retried.

## Step 2: Selective merge

Lists the project wiki's pages. For each page you choose a **Target domain**, the wiki domain it should carry forward into. **Select all** and **Deselect all** help with long lists. **Continue** is available once every selected page has a target. If the wiki has no pages, the step says so. You can also choose **Skip this step** to merge nothing.

## Step 3: Dependency cleanup

The app scans the workspace for `node_modules` and a Python environment and shows the size of each. Tick the ones to remove and run the cleanup, or choose **Skip this step**. If neither exists, the step says there is nothing to clean up.

## The summary

The last screen lists the snapshot location, the pages merged and where they went, and the dependencies removed. Select **Complete close** (or **Complete abandonment**) to finish. If some pages failed to merge, the failures are listed and retrying re-attempts all of them.

Completing the close archives the project's ephemeral wiki and moves the project to the **Closed** tab. Pages you merged live on in their target domains, and the workspace folder stays on disk until you delete the workspace. If any page fails to merge, the project stays in **Closing** and is not archived.
