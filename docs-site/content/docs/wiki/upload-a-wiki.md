---
title: Upload a wiki
order: 8
updated: 2026-12-14
---

Upload an existing wiki as an archive to add it as a new domain. Use it to move a wiki from another machine, or to start from a wiki you built by hand.

![The Upload Wiki dialog with a drop area for an archive, a Wiki ID field and instructions for making a tar.gz](/img/docs/wiki-upload-dialog-light.png 'The Upload Wiki dialog. It shows how to make the archive and which formats it accepts.')

## Make the archive

The archive must contain the wiki's files at its top level. Create it from inside the wiki folder.

```bash
tar -czf my-wiki.tar.gz -C /path/to/wiki .
```

`.tar.gz`, `.tgz` and `.tar` always work. `.zip` is accepted only when the server has `unzip` installed, and the upload form tells you which formats it accepts. For a zip:

```bash
cd /path/to/wiki && zip -r ../my-wiki.zip .
```

The archive must include `SCHEMA.md`, `index.md` and `log.md`, and at least one content folder: `entities`, `concepts`, `comparisons`, `queries`, `episodes`, `runbooks` or `raw`. The upload limit is 200 MB.

## Upload it

1. In the Wiki Chat header, select **Upload Wiki**.
2. Drop the archive on the box, or select it to browse for a file.
3. Enter a **Wiki ID**: lowercase letters, digits and hyphens, such as `homelab`. It must not already exist.
4. Select **Upload**.

The dialog shows each stage: **Unpacking archive**, **Validating structure**, **Registering domain**, **Linting wiki** and **Embedding pages**. When it finishes, select **Close**. The new domain is in the selector.

## When it fails

A failed upload shows the reason, such as a missing required file, an unsafe path in the archive, or lint errors in the wiki. Fix the archive and select **Back to Form**. A wiki ID that already exists is rejected.

Embedding needs the embedding model from [Embeddings](/docs/settings/embeddings/). If embedding fails, the wiki is still added and searches fall back to keyword matching.
