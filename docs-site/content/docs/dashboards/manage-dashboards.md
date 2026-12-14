---
title: Manage dashboards
order: 4
updated: 2026-12-14
---

The row of tabs at the top of the **Dashboard** page holds your dashboards. Each has its own widgets, name, description and density.

![The Dashboard settings drawer with name, description, density and folder](/img/docs/dashboard-settings-light.png 'Dashboard settings: name, description, density and the read-only folder.')

## Create a dashboard

Select the **+** at the end of the tabs (its tooltip reads **New dashboard**). The dashboard is created straight away, edit mode turns on and the **Add widget** drawer opens so you can place the first widget.

## Switch between dashboards

Select a tab. The tab shows the dashboard's name.

## Dashboard settings

**Dashboard settings** (beside **Edit Dashboard**) opens a drawer. It works whether or not edit mode is on.

The drawer notes that this is metadata agents and system graphs read before writing to the dashboard.

- **Name**: the tab label. Names do not have to be unique.
- **Description**: free text ("What belongs on this dashboard").
- **Density**: **Compact** packs more on screen; **Roomy** gives each widget more space.
- **Folder**: where the dashboard is stored on disk. Read-only.

## Delete a dashboard

**Delete dashboard** in the same drawer asks you to confirm and cannot be undone. It is only offered when more than one dashboard exists, so you always keep at least one.

## Where dashboards are stored

Each dashboard is a folder of text files, one per widget. By default they live in `dashboard/` inside the app's config directory. The **Folder** field in Dashboard settings shows the exact path but cannot change it.

To move them, set `dashboardRoot` in `config.yaml` (there is no field for it in Settings → Storage):

```yaml
dashboardRoot: ./dashboard
```

A relative path is relative to the config directory. Changing it does not move existing dashboards: move the folders yourself first, or the app starts with an empty dashboard.
