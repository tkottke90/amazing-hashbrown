---
title: Storage
order: 3
updated: 2026-12-14
---

**Settings → Storage** shows where the app keeps its files on disk. The **Storage paths** card has four directories and the **Database path**. Relative paths are relative to the config directory.

| Field in the app         | `config.yaml` key | Default       | What is stored there                    |
| ------------------------ | ----------------- | ------------- | --------------------------------------- |
| **Wiki root**            | `wikiRoot`        | `./wiki`      | Wiki knowledge base files.              |
| **MCP config directory** | `mcpConfigDir`    | `./mcp`       | MCP server definitions.                 |
| **Artifact root**        | `artifactRoot`    | `./artifacts` | Uploaded and generated files.           |
| **Skills root**          | `skillsRoot`      | `./skills`    | Skill definition files.                 |
| **Database path**        | `database.path`   | `app.db`      | The SQLite file with threads and tasks. |

## Change a path

Changing a path does not move the files that are already there. Move them yourself first, or the app starts with an empty wiki, skill list or database.

#### In the app

1. Open **Settings → Storage**.
2. Edit the field.
3. Select **Save changes**.

#### In config.yaml

```yaml
wikiRoot: ./wiki
mcpConfigDir: ./mcp
artifactRoot: ./artifacts
skillsRoot: ./skills
database:
  path: app.db
```

Do not delete the database file between restarts. It holds the app's persisted state. For what each location contains, see [Your data](/docs/concepts/your-data/).
