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
  - **全部时间轴**：按「今天 / 昨天 / 近 7 天」倒序串联所有 AI 输出，刚产出的草稿永远触手可及。
  - **文档主题库 & 版本演进栏**：同一篇文档折叠聚合，支持切换「版本序（含分叉树 `v1 → v2 → ↳ v2.1 → v3`）」与「时间序」，并可将任意一版锁定为 **★ 当前正式版**。
- **多格式原生预览与数学公式渲染**
  - 内置离线 **KaTeX** 渲染引擎：完美显示 **Word（`.docx`）原生数学公式（OMML）** 与 **Markdown LaTeX 公式**；同时支持 **Excel（`.xlsx`）** 多表预览、**PPT（`.pptx`）** 逐页卡片预览、PDF 阅读器、图片与代码预览。
  - **一键导出原排版 PDF**：预览栏点击「导出 PDF」，自动调用本地 Microsoft Word / WPS / LibreOffice（或内置 A4 引擎）生成可直接打印复印的高保真 PDF 并定位文件。
- **任意两版 Diff 高亮对比**
  - 支持**字词精读（中文分词级 Diff）**、**并排对比**与**统一视图**；支持 Markdown、纯文本、代码、**Word / Excel / PPT 正文直接对比**，以及双图并排对比。
- **单文档演进脉络图 & 原生文件拖出**
  - 一键切换**单文档演进画布（脉络图）**，按「AI 模型泳道」或「分支树」总览多轮迭代关系，点选任意两版直达 Diff；支持直接将任意版本拖出至微信、邮箱或网页提交框。
- **高频零摩擦收集（桌面端原生能力）**
  - **智能批量归并导入**：一次性拖入多个散乱文件（如 `报告_初稿.docx`、`报告_修订版2.docx`、`报告_最终版.docx`），自动识别剥离后缀并按修改时间串联为清晰版本线。
  - **本地程序直开 + 改完自动存新版**：点一下直接用 Word / WPS / 编辑器打开任一历史版本，`Ctrl + S` 保存后自动在墨序沉淀为 `vN+1`。
  - **本地目录自动监听（防覆盖快照）**：绑定工作文件夹，文件每次被覆盖修改时后台按 SHA-256 去重自动抓历史快照。
  - **全局快捷键 & 系统托盘**：`Ctrl + Alt + G` 随时呼出/隐藏窗口，`Ctrl + Alt + S` 将剪贴板 AI 回复一键收入墨序。
- **纯本地、零锁定、双语极简**
  - SQLite + 内容寻址本地存储，零云端上传，零账号绑定；随时可**一键导出标准归档包**（原始文件 + `manifest.json`）。
  - 内置浅色纸面 / 深色模式与中英文双语界面。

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

如需纯浏览器开发模式：
```bash
npm run start:web    # 启动本地服务 http://127.0.0.1:3456
npm run dev:web      # 启动 Vite 热更新前端
```

---

## 技术架构

```text
├── shared/          # 主进程与渲染进程共享的类型定义与智能归并引擎
├── electron/        # Electron 主进程：SQLite 存储、内容寻址快照、文件监听、托盘与热键
├── src/             # React 19 + TypeScript 极简三栏界面（统一 IPC / HTTP 适配层）
├── tests/           # Node 原生单元测试（数据库迁移、版本分叉、批量文件名归并）
└── .github/         # GitHub Actions 自动化测试与跨平台 Release 构建
```

---

## 路线图

- [x] **v0.2**：独立 Electron 客户端、自定义无边框标题栏、系统托盘、全局热键、Word 直开自动存版、批量散乱文件智能归并、中英文界面、一键导出归档包
- [x] **v0.5**：内置 MCP 直出服务器、瑞士编辑部 & 柔砂浮纸双主题、中英字词级 Diff、Electron 原生文件拖出（Drag-Out）、单文档演进脉络图（横向版本 × 纵向 AI 泳道）
- [ ] **v0.8**：浏览器轻量扩展（ChatGPT / Claude / Gemini / DeepSeek 网页一键收入墨序）
- [ ] **v1.0**：Windows / macOS / Linux 正式版自动更新与完整社区文档

---

## 开源协议

基于 [MIT License](./LICENSE) 开源，欢迎提 Issue、PR 与 Star！
