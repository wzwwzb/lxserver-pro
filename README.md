<!-- Modified in wzwwzb/lxserver-pro from XCQ0607/lxserver; see README.md. -->

# LX Music Sync Server (Enhanced Edition)

一个集 LX Music 歌单同步、Web 播放和本地曲库管理于一体的服务。

> 本仓库是 [XCQ0607/lxserver](https://github.com/XCQ0607/lxserver) 的非官方、独立维护的 Fork。感谢上游作者及所有贡献者！上游项目修改自 [lyswhut/lx-music-sync-server](https://github.com/lyswhut/lx-music-sync-server)，Web 播放器逻辑参考了 [lx-music-desktop](https://github.com/lyswhut/lx-music-desktop)。

[English](README_EN.md) · [部署指南](md/DOCKER_COMPOSE.md) · [播放器指南](docs/guide/web-player.md) · [配置说明](docs/guide/configuration.md) · [更新日志](changelog.md)

## 功能

- **同步与管理**：同步 LX Music 客户端歌单，在后台管理用户、设备、快照，以及 WebDAV 和 OpenList 备份。
- **Web 播放器**：支持歌曲搜索、歌单、歌词、主题和自定义音源；在线播放取决于音源与网络的可用性。
- **本地曲库**：管理服务器上的音乐，以及歌词、封面和音乐标签。
- **Subsonic 接入**：使用兼容客户端浏览和播放曲库，具体支持范围见 [Subsonic 接口状态](docs/subsonic-status.md)。

本 Fork 主要增强了自定义音乐目录与 Subsonic 本地曲库接入，增加歌词、封面的批量匹配，改进部分标签编码、音源与歌单兼容性，并调整 Docker 持久化和敏感配置。

![Web 播放器界面](md/player.png)

## Docker Compose 部署

需要安装 Docker 和 Docker Compose。以下步骤从本仓库源码构建镜像，适用于首次部署：

```bash
git clone https://github.com/wzwwzb/lxserver-pro.git
cd lxserver-pro
cp -n .env.example .env
chmod 600 .env
```

编辑 `.env`，为 `ADMIN_PASSWORD`、`WEBPLAYER_PASSWORD` 和 `LX_USER_user1` 分别填写不同的长密码，并保留单引号。默认同步用户名为 `user1`；按需修改宿主机端口及音乐目录。已有 `.env` 不会被上述复制命令覆盖。

```bash
mkdir -p data cache music cover_cache
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

首次构建需要访问镜像仓库、Alpine 软件仓库和 npm。上游发布的镜像和 [Release](https://github.com/XCQ0607/lxserver/releases) 不包含本 Fork 的改动。

默认地址如下，将 `服务器IP` 和端口替换为实际值：

| 用途 | 地址与凭据 |
| --- | --- |
| Web 播放器 | `http://服务器IP:9527/`，使用 `WEBPLAYER_PASSWORD` |
| 管理后台 | `http://服务器IP:9527/admin`，使用 `ADMIN_PASSWORD` |
| LX Music 同步 | 客户端填写 `http://服务器IP:9527/user1`，密码为 `LX_USER_user1` |
| Subsonic 客户端 | 使用同步用户名和密码；通常填写服务根地址，由客户端自动添加 `/rest` |

同步用户环境变量用于首次初始化；已有用户请在管理后台修改。公网访问建议配置 HTTPS 和支持 WebSocket 的反向代理。

配置修改、音乐目录挂载、客户端连接、反向代理、更新和排查，请参阅 **[Docker Compose 部署指南](md/DOCKER_COMPOSE.md)**；云端备份请参阅[备份与恢复指南](docs/guide/backup-recovery.md)。自定义曲库还可参考[歌词补全](md/LOCAL_LYRICS.md)和[封面补全](md/LOCAL_COVERS.md)。

## 数据与隐私

Compose 将配置、用户数据、缓存、下载和曲库索引保存在宿主机目录中。备份时请参照[部署指南](md/DOCKER_COMPOSE.md#更新备份和排查)，同时备份另行挂载的音乐目录；`.env` 和备份可能包含密码。启动日志也可能包含敏感信息，分享前请检查并打码。

页面默认加载 PostHog，用于统计和更新、公告提示。需要关闭时，可在 `docker-compose.yml` 的 `environment` 中添加 `DISABLE_TELEMETRY: "true"`，再执行 `docker compose up -d`；关闭后相关更新和公告提示也会受影响。仅在 `.env` 中添加该变量不会自动传入容器。

## 版权与致谢

本项目声明使用 [Apache License 2.0](LICENSE)，并保留 [public/LICENSE](public/LICENSE) 和 [public/music/LICENSE](public/music/LICENSE) 中已有的版权及许可声明。原 README 的上游补充说明已[原文留存](md/UPSTREAM_NOTICES.md)；第三方组件及仍待核查的素材见[第三方资源说明](THIRD_PARTY_NOTICES.md)。

项目代码的许可不自动授予音乐、歌词、封面或第三方音源等内容的使用和再分发权利。使用或分发这些内容前，请自行确认相应授权；删除内容本身不等于获得授权。
