<!-- Modified in wzwwzb/lxserver-pro from XCQ0607/lxserver; see README.md. -->

# LX Music Sync Server (Enhanced Edition)

A service for LX Music playlist synchronization, web playback, and local music libraries.

> This repository is an independently maintained, unofficial fork of [XCQ0607/lxserver](https://github.com/XCQ0607/lxserver). Thank you to the upstream authors and contributors! The upstream project builds on [lyswhut/lx-music-sync-server](https://github.com/lyswhut/lx-music-sync-server), and its web player draws on [lx-music-desktop](https://github.com/lyswhut/lx-music-desktop).

[中文](README.md) · [Deployment guide (Chinese)](md/DOCKER_COMPOSE.md) · [Web player guide](docs/en/guide/web-player.md) · [Configuration](docs/en/guide/configuration.md) · [Changelog](changelog.md)

## Features

- **Sync and administration:** synchronize LX Music playlists and manage users, devices, snapshots, and WebDAV/OpenList backups.
- **Web player:** search, playlists, lyrics, themes, and custom sources. Online playback depends on the availability of the source and network.
- **Local library:** manage server-side music, lyrics, artwork, and audio tags.
- **Subsonic access:** browse and play music with compatible clients; see the [API implementation status](docs/subsonic-status.md) for coverage.

This fork improves custom music directories and Subsonic local-library access, adds batch lyric and cover matching, improves some tag encoding and source/playlist compatibility, and adjusts Docker persistence and sensitive configuration.

![Web player](md/player.png)

## Deploy with Docker Compose

Install Docker and Docker Compose. These steps build an image from this repository for a first deployment:

```bash
git clone https://github.com/wzwwzb/lxserver-pro.git
cd lxserver-pro
cp -n .env.example .env
chmod 600 .env
```

Edit `.env` and set different long passwords for `ADMIN_PASSWORD`, `WEBPLAYER_PASSWORD`, and `LX_USER_user1`, keeping the single quotes. The initial sync username is `user1`; adjust the host port and music directory if needed. The copy command above does not overwrite an existing `.env`.

```bash
mkdir -p data cache music cover_cache
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

The first build needs access to the image registry, Alpine repositories, and npm. Upstream images and [releases](https://github.com/XCQ0607/lxserver/releases) do not contain this fork's changes.

Replace `SERVER_IP` and the port with the values for your deployment:

| Purpose | Address and credentials |
| --- | --- |
| Web player | `http://SERVER_IP:9527/`, using `WEBPLAYER_PASSWORD` |
| Admin console | `http://SERVER_IP:9527/admin`, using `ADMIN_PASSWORD` |
| LX Music sync | Enter `http://SERVER_IP:9527/user1` in the client and use `LX_USER_user1` as the password |
| Subsonic clients | Use the sync username and password; usually enter the service root URL and let the client add `/rest` |

The sync-user environment variable is used for initial setup; manage existing users in the admin console. For public access, use HTTPS and a reverse proxy that supports WebSocket upgrades.

See the **[Docker Compose guide](md/DOCKER_COMPOSE.md)** (Chinese) for configuration, music mounts, clients, reverse proxying, updates, and troubleshooting, and the [backup and recovery guide](docs/en/guide/backup-recovery.md) for cloud backups. Guides to [lyric](md/LOCAL_LYRICS.md) and [cover](md/LOCAL_COVERS.md) matching are also available in Chinese.

## Data and privacy

Compose persists configuration, user data, caches, downloads, and the library index in host directories. Follow the [backup instructions](md/DOCKER_COMPOSE.md#更新备份和排查) and back up separately mounted music directories as well. The `.env` file and backups may contain passwords; startup logs may contain sensitive information and should be checked and redacted before sharing.

Pages load PostHog by default for analytics and update/announcement notices. To disable it, add `DISABLE_TELEMETRY: "true"` under `environment` in `docker-compose.yml` and run `docker compose up -d`. Related update and announcement notices will also be affected. Adding the variable to `.env` alone does not pass it to the container.

## License and credits

The project declares the [Apache License 2.0](LICENSE) and retains the existing copyright and license notices in [public/LICENSE](public/LICENSE) and [public/music/LICENSE](public/music/LICENSE). The upstream supplementary notices from the original READMEs are [preserved verbatim](md/UPSTREAM_NOTICES.md). See [third-party notices](THIRD_PARTY_NOTICES.md) for known licenses and assets still requiring review.

The code license does not automatically grant rights to use or redistribute music, lyrics, artwork, custom sources, or other third-party content. Check the applicable permissions before using or distributing them; deleting content does not itself grant permission to use it.
