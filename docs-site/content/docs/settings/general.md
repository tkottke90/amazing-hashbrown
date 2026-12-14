---
title: General
order: 2
updated: 2026-12-14
---

**Settings → General** holds three settings: the port the server listens on, how much it logs, and whether it checks for a newer release.

## Port

The **Port** field shows the port the server listens on (default 3000). It is read-only in the app. To change it, set `port` in `config.yaml` and restart the server.

```yaml skip
port: 3000
```

## Log level

**Log level** controls how much the server writes to its log. The choices are `debug`, `info`, `warn` and `error`. The default is `info`. Use `debug` when you are chasing a problem and switch back afterwards.

#### In the app

1. Open **Settings → General**.
2. Choose a level from the **Log level** list.
3. Select **Save changes**.

#### In config.yaml

```yaml
logLevel: info
```

## Check for updates

**Check for updates** is off by default. When on, the app looks up the latest GitHub release so the Version Info widget can tell you a newer version exists. It is the one network call the app makes by itself. See [Your data](/docs/concepts/your-data/) for everything that leaves the machine.

#### In the app

1. Turn on **Check for updates**.
2. Select **Save changes**.

#### In config.yaml

```yaml
updates:
  checkForUpdates: true
```
