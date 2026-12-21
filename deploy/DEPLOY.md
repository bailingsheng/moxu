# 墨序（Moxu）官网与服务器自托管部署指南

本仓库同时提供两种可独立部署的形态：
1. **对外产品官网**（`website/`）：纯静态 HTML/CSS/JS，零构建依赖，可部署到任意静态托管平台或 Nginx。
2. **自托管 Web 操作台**（`dist-server/index.mjs` + `dist/`）：由统一 `core/` 内核驱动的完整在线工作台，支持访问口令登录、SSE 实时推送与持久化数据卷。

---

## 一、仅部署静态产品官网（最简单）

官网源码位于仓库根目录下的 `website/` 文件夹，直接部署即可：

- **Cloudflare Pages / Vercel / Netlify**：连接本仓库，将发布目录（Publish / Output Directory）设为 `website`，无需构建命令。
- **GitHub Pages**：将 `website/` 发布到 `gh-pages` 分支或配置工作流部署。
- **自有云服务器（Nginx）**：将 `website/` 上传至 `/var/www/moxu/website`，参考 [nginx.conf.example](./nginx.conf.example) 的第一段配置即可。

---

## 二、云服务器 Docker 一键自托管「墨序 Web 操作台」

### 1. 准备环境变量与访问口令

在服务器克隆仓库后，在项目根目录创建 `.env` 文件，设置强访问口令（**公网部署务必设置**）：

```bash
git clone https://github.com/bailingsheng/moxu.git
cd moxu

cat > .env << 'EOF'
MOXU_ACCESS_TOKEN=请替换成你的强口令_至少16位随机字符
EOF
```

> 说明：
> - 设置 `MOXU_ACCESS_TOKEN` 后，所有 `/api/*` 请求与页面都会进入「墨序访问口令」登录门禁，登录状态通过 `HttpOnly + SameSite=Lax` HMAC 签名 Cookie 保持 30 天，且自带失败限流保护。
> - 如果仅在本地试用且不设 `MOXU_ACCESS_TOKEN`，则免登录直入。

### 2. 启动容器

```bash
docker compose up -d --build
```

查看运行状态与健康检查：

```bash
docker compose ps
curl http://127.0.0.1:3456/api/health
```

> 说明：容器同时在 `/site` 路径内置了一份静态官网预览（访问 `http://127.0.0.1:3456/site` 即可查看）；正式线上仍建议按下方 Nginx 配置将官网与操作台拆分为独立域名。

---

## 三、Nginx 反向代理与 HTTPS（推荐生产配置）

1. 复制并修改示例配置中的域名与目录路径：
   ```bash
   sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/moxu.conf
   sudo ln -s /etc/nginx/sites-available/moxu.conf /etc/nginx/sites-enabled/moxu.conf
   sudo nginx -t && sudo systemctl reload nginx
   ```
2. 使用 Let's Encrypt 自动签发 HTTPS 证书：
   ```bash
   sudo certbot --nginx -d moxu.example.com -d app.example.com
   ```

配置完成后：
- `https://moxu.example.com` 访问**墨序产品官网**
- `https://app.example.com` 访问**你的私有墨序 Web 操作台**（带口令门禁、SSE 实时更新与 40MB 文件上传支持）

---

## 四、非 Docker 直接用 Node.js 部署（可选）

如果服务器已安装 **Node.js >= 22.15**，也可以直接构建运行并用 `systemd` / `pm2` 守护：

```bash
npm ci
npm run build:web
npm run build:server

HOST=127.0.0.1 PORT=3456 MOXU_DATA_DIR=/var/lib/moxu MOXU_ACCESS_TOKEN=你的强口令 \
  node dist-server/index.mjs
```

---

## 五、数据备份与版本升级

- **数据位置**：Docker 模式下全部数据（SQLite 数据库 `workbench.db` 与内容寻址快照 `blobs/`）都保存在宿主机 `./moxu-data/` 目录中。
- **备份**：直接打包备份 `./moxu-data/` 即可（或在墨序设置中导出归档）。
- **升级**：
  ```bash
  git pull
  docker compose up -d --build
  ```
  数据卷挂载独立于容器镜像，升级过程自动平滑迁移数据库表结构，不会丢失任何历史版本。
