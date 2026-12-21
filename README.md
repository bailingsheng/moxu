<p align="center">
  <img src="./assets/moxu-icon.png" width="88" alt="墨序 Moxu" />
</p>

<h1 align="center">墨序 · Moxu</h1>

<p align="center">
  <strong>落笔成墨，版本有序 —— 本地优先、极简美观的 AI 草稿与文档版本操作台</strong><br/>
  告别 <code>论文_v2_最终版_Claude改_真的最终提交版.docx</code> 的文件夹灾难。
</p>

<p align="center">
  <a href="./README.en.md">English</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="./CONTRIBUTING.md">参与贡献</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

---

## 为什么做「墨序」？

高频使用 ChatGPT、Claude、Gemini、DeepSeek 等多个 AI 写作、写报告、改方案时，传统文件夹很快就会失控：
- **文件名地狱**：同一篇文档迭代十几次后，桌面堆满 `初稿 / 修订版2 / 降重版 / 最终提交版.docx`；
- **丢失上下文**：两天后完全想不起哪一版是哪个 AI 生成的、当时用了什么 Prompt；
- **不敢覆盖修改**：想让 AI 再润色一版，又怕改偏后找不回之前最满意的版本；
- **Git 门槛过高**：对 Word（`.docx`）、PDF、日常方案草稿来说，命令行 Git 太重也无法直观对比正文。

**墨序（Moxu）**把底层文件存储隐藏到后台，把**时间轴、版本树、来源 AI、Prompt 与 Diff 对比**摆到一张干净克制的桌面工作台上。

---

## 核心特性

- **AI 工具直出接入（内置 MCP Server + 直出目录 + CLI）**
  - 内置零依赖 Stdio **MCP Server**（`dist-electron/mcp-server.cjs`），可直接接入 **Antigravity、Claude Code、Cursor、Codex** 等 AI 工具：AI 生成的 Markdown、代码、Word（`.docx`）、PDF、Excel、PPT 或图片直接输出归档进墨序，同主题自动串联为 `v1 → v2 → v3` 并实时刷新桌面端。
  - 同时内置始终开启的「AI 直出目录 (`data/inbox`)」与 CLI 推送命令，任意脚本输出的文件都能无缝入台。
- **双维度组织（时间序 × 版本序）**
  - **全部 / 已定稿 / 置顶收藏**：主列表一篇一卡、按「置顶 / 今天 / 昨天 / 近 7 天」归组，以多 AI 色点叠放呈现参与模型；独立区分「已定稿」与「置顶收藏」视图。
  - **版本演进栏 & 脉络图**：单版本文档自动收起演进栏保持清爽，多版本展开清晰版本树（`v1 → v2 → ↳ v2.1 → v3`），支持锁定 **★ 当前正式版** 与 AI 泳道演进画布。
- **多格式原生预览、数学公式与零中转交付**
  - 内置离线 **KaTeX** 渲染引擎：原生显示 **Word（`.docx`）数学公式（OMML）** 与 **Markdown LaTeX 公式**；同时支持 **Excel（`.xlsx`）** 多表预览、**PPT（`.pptx`）** 逐页卡片、PDF 与图片预览。
  - **版本附属静默 PDF & 改名发送**：一键静默生成原排版 PDF 附着在当前版本下（不落桌面），支持原生拖出、`Ctrl + V` 复制文件发微信，以及 **「改名发送 + 快捷模板」**（交作业一键加学号姓名，绝不改本地原文件名）。
- **任意两版 Diff 与上下文高亮检索**
  - 支持**字词精读（中文分词级 Diff）**、**并排对比**与**统一视图**（涵盖 Markdown、代码、Word / Excel / PPT 与图片）。
  - `Ctrl + K` 全局历史版本检索自动定位深处命中片段并高亮关键词。
- **高频零摩擦收集（桌面端原生能力）**
  - **智能批量归并导入**：一次性拖入多个散乱文件（如 `报告_初稿.docx`、`报告_修订版2.docx`、`报告_最终版.docx`），自动识别剥离后缀并按修改时间串联为清晰版本线。
  - **本地程序直开 + 改完自动存新版**：点一下直接用 Word / WPS / 编辑器打开任一历史版本，`Ctrl + S` 保存后自动在墨序沉淀为 `vN+1`。
  - **本地目录增量监听（防覆盖快照）**：基于 `source_path + mtime + size` 快速跳过未改动文件并按 SHA-256 去重，支持大目录分批续扫与清晰状态反馈。
  - **全局快捷键 & 系统托盘**：`Ctrl + Alt + G` 随时呼出/隐藏窗口，`Ctrl + Alt + S` 剪贴板一键收录，并在设置中实时检测提示快捷键占用冲突。
- **纯本地、回收站、双主题与自托管部署**
  - 统一 `core/` 内核采用 SQLite 事务 + 原子内容寻址存储 + 空闲孤立 Blob 巡检；内置 **「偏好设置 → 回收站」** 防误删，随时可一键导出标准归档包（原始文件 + `manifest.json`）。
  - 内置 **「瑞士编辑部」/「柔砂浮纸」** 双套美术风格、浅/深色模式与中英文界面；提供 **Docker + Nginx + 访问口令门禁** 自托管方案（详见 [deploy/DEPLOY.md](./deploy/DEPLOY.md)）与独立静态官网（`website/`）。

---

## 快速开发与运行

环境要求：**Node.js >= 22.15**（内置 `node:sqlite`，无需安装任何 C++ 编译环境或 Rust 工具链）。

```bash
# 1. 安装依赖
npm install

# 2. 启动独立 Electron 桌面客户端
npm run start:electron

# 3. 仅运行单元测试与类型检查
npm run typecheck
npm test

# 4. 打包 Windows 安装包与免安装便携版 (输出到 release/)
npm run dist:win
```

如需自托管 Web 模式或浏览器开发：
```bash
npm run start:web    # 自动构建 dist-server/ 并启动 http://127.0.0.1:3456
npm run dev:web      # 启动 Vite 热更新前端
```

云服务器 Docker 一键自托管与 Nginx 反代指南见 [deploy/DEPLOY.md](./deploy/DEPLOY.md)。

---

## 技术架构

```text
├── core/            # 统一纯 Node 内核：SQLite 事务存储、原子 Blob、Office 解析与增量目录监听
├── shared/          # 前后端共享类型、智能归并、字词 Diff、OMML 公式转换与发送命名模板
├── electron/        # Electron 桌面壳：托盘、快捷键冲突检测、原生拖出、静默转 PDF 与文件剪贴板
├── server/          # 独立构建的 Express 薄壳服务与可选口令鉴权（dist-server/）
├── mcp/             # 零依赖内置 MCP Stdio Server 与 CLI 直出工具
├── src/             # React 19 + TypeScript 极简三栏界面（统一 IPC / HTTP 适配层）
├── website/         # 零依赖静态产品官网（内置双主题实时切换与交互演示）
├── deploy/          # Docker / Nginx 自托管部署模板与说明文档
├── tests/           # Node 原生单元测试（数据库事务、增量监听、鉴权、Diff、公式、模板、MCP）
└── .github/         # GitHub Actions 自动化测试与跨平台 Release 构建
```

---

## 路线图

- [x] **v0.2**：独立 Electron 客户端、自定义无边框标题栏、系统托盘、全局热键、Word 直开自动存版、批量散乱文件智能归并、中英文界面、一键导出归档包
- [x] **v0.5**：内置 MCP 直出服务器、瑞士编辑部 & 柔砂浮纸双主题、中英字词级 Diff、离线 KaTeX/Office 解析、版本附属静默 PDF、原生文件拖出与演进脉络图
- [x] **v0.6**：Electron/Web 统一 `core/` 事务与原子存储内核、设置内回收站、改名发送 + 快捷命名模板、已定稿/置顶收藏分离、快捷键占用检测、增量目录扫描、独立静态官网与 Docker/口令自托管部署套件
- [ ] **v0.8**：浏览器轻量扩展（ChatGPT / Claude / Gemini / DeepSeek 网页一键收入墨序）
- [ ] **v1.0**：Windows / macOS / Linux 正式版自动更新与完整社区文档

---

## 开源协议

基于 [MIT License](./LICENSE) 开源，欢迎提 Issue、PR 与 Star！
