---
title: Install
order: 3
updated: 2026-12-13
redirectFrom:
  - /docs/start-here/install/
---

amazing-hashbrown is distributed as a Docker image attached to each GitHub release. You need [Docker](https://docs.docker.com/get-docker/) and a model to talk to (see [Connect a model provider](/docs/get-started/connect-a-provider/)).

## 1. Load the image

Pick a version on the [Downloads](/downloads/) page. It gives you a one-line command that streams the release's image file straight into Docker:

```bash
curl -fL https://github.com/tkottke90/amazing-hashbrown/releases/download/vX.Y.Z/amazing-hashbrown.tar | docker load
```

Replace `vX.Y.Z` with the version you want. The Downloads page fills it in for you.

## 2. Create a data folder

The app stores everything in `/app/config` inside the container. Mount a folder from your machine there so your data survives restarts and upgrades. The container runs as user ID 1001, so that user must own the folder:

```bash
mkdir -p data && sudo chown -R 1001:1001 data
```

If you skip the `chown`, the first start fails with a permission error when the app tries to write `config.yaml`.

## 3. Run it

```bash
docker run -p 3000:3000 -e host=0.0.0.0 -v "$PWD/data:/app/config" amazing-hashbrown:vX.Y.Z
```

- `-p 3000:3000` publishes the app on port 3000.
- `-e host=0.0.0.0` makes the app listen on all interfaces inside the container. Without it the app only listens on loopback and you cannot reach it from outside the container.
- `-v "$PWD/data:/app/config"` is the data folder from step 2.

Open `http://localhost:3000`.

On first start the app writes a default `config.yaml` into your data folder. It has no model provider configured, so chat will not work until you add one.

## Docker Compose

If you prefer Compose, the same setup looks like this:

```yaml
services:
  amazing-hashbrown:
    image: amazing-hashbrown:vX.Y.Z
    restart: unless-stopped
    environment:
      - host=0.0.0.0
    ports:
      - '3000:3000'
    volumes:
      - ./data:/app/config
```

## Upgrading

Load the new version's image, stop the old container, and start a new one with the same data folder mounted. The app fills in any new configuration options with defaults and writes them back to your `config.yaml`, so you do not have to merge settings by hand.

## A note on image names

Releases cut after the image-name change carry the name `amazing-hashbrown:vX.Y.Z` directly. For older releases, the Downloads page appends a `docker tag` step to its command so the image ends up with the same name. If you load an older release by hand, the image is named `docker.artifacts.tdkottke.com/amazing-hashbrown:vX.Y.Z` instead.
