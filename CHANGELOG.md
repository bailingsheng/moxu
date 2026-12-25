# Changelog

All notable changes to this project will be documented in this file.

## [0.7.5] - 2026-12-25

### Major Features
- **Dual-Mode Workspace (`文档 ⇄ AI 协作`) & Module Toggles**: introduced parallel Documents and AI Collaboration perspectives with sliding state retention (preserving last active document, version, PDF view, task, and reading position) and independent **Show Project Space** / **Show AI Collaboration** toggles inside Preferences.
- **Project Knowledge Spaces & Cross-Mode Overview (`项目空间 & 资料集`)**: organize documents across projects and multi-collection memberships with per-collection **fixed version pins**, uncategorized project document bridging (`project_documents` + v9 historical backfill), and a **Project Overview** screen featuring a "Continue Last Work" handoff card, collection grid, active tasks, and recent updates.
- **Multi-AI Handoff Workflows (`AI 协作`)**: structured task lifecycle (Waiting for Handoff, Drafts, In Progress, Completed, Workflows, Templates) with blob-deduplicated workflow source attachments, parallel branches, merge gating, formula-check prompts, and closed-step race guards on ZIP handoff exports.
- **Full Snapshot Backup & Rollback-Safe Restore (`.moxu-backup.zip`)**: packages SQLite, deduplicated blobs, attached PDFs, projects, collections, workflow tasks/sources, and desktop settings into a single verifiable archive; restore uses a cross-process maintenance lock, live-handle exclusivity checks, pre-restore safety snapshot, and atomic same-volume rollback on reopen/ENOSPC failures. Readable folder export (`exportAllToFolderDetailed`) now also includes PDFs, projects, collections, tasks, and workflow sources.

### Editorial Reading & UI Redesign
- **Editorial Reading Pane & Shared `版本 | 目录` Right Rail**: refined reading measure (`40em`), serif headings, single-line metadata byline, synchronous leading-H1 deduplication (preserving unit-prefix case and semantic punctuation), compact media headers for PDFs/images, unified toolbar `···` menu, and `ResizeObserver`-stabilized scroll restoration across short/long docs and raw/PDF toggles.
- **Left-Nav Preferences Dialog & Follow-System Theme**: reorganized Preferences into 5 clean categories (`外观 / 工作区 / 发送模板 / 目录监听 / 数据与备份`) with automatic scroll reset on tab change, custom toggle switches, **Light / Dark / Follow System** (`AppThemePreference`) with seamless legacy desktop dark-theme migration, and high-contrast Craft Dark polish.
- **Dedicated Sidebar Trash & Non-Disruptive Restore**: moved Trash to a dedicated sidebar entry with live count badge; restoring documents or versions refreshes lists without interrupting active edits and provides an interactive toast **View** action (exiting Diff mode and preserving collection fixed pins when needed).
- **Live Send-Template Preview & Two-Step Folder Watcher**: live filename preview in Preferences matches Rename & Send byte-for-byte (`{标题}`, `{原名}`, `{版本}`, `{日期}`, `{模型}`, attached `.pdf` awareness, and unified 24/120-char limits); streamlined Folder Watcher with collapsed advanced options, tail-preserving narrow path truncation, and full ZH/EN scan notifications.

### Reliability & Hardening
- **Resilient Folder Watcher Lifecycle**: tracks directory filesystem identity (`dev:ino`) and watcher generation tokens to auto-reconnect offline/removable folders and rebind fast same-path directory replacements; distinguishes `Connecting / Watching / Watcher inactive` via true chokidar `ready` state; cancels stale pending debounce jobs cleanly on pause/remove/rebind (including pre-read & pre-write guards) while preserving overlapping parent/child sources; aligns manual scan recursion to 5 levels and retains `needs_sync` until scans finish with zero skipped or failed items.
- **Universal Unsaved-Edit Navigation Guard**: `PreviewPane` tracks actual unsaved diffs across inline body edits, version metadata (model/label/note/prompt), and inline title edits, protecting switches via document list, version rail, attached PDF toggle, capture/batch import, workspace/module toggles, search, and Trash View.

## [0.6.0] - 2026-12-22

### Architecture & Reliability
- **Unified `core/` Engine (`core/database.ts`, `core/parser.ts`, `core/watcher.ts`)**: eliminated ~1,200 lines of duplicated legacy JS between Electron and Web. Electron, self-hosted Web (`server/index.ts`), MCP Server, and CLI now share a single zero-Electron TypeScript core with explicit `dataDir` injection, neutral `WorkbenchEvent` callbacks, and a standalone Web server build (`npm run build:server` → `dist-server/index.mjs`).
- **SQLite Transactions & Atomic Blob Storage**: wrapped all multi-statement DB writes and migrations in reentrant `withTransaction()` (`BEGIN IMMEDIATE` + nested `SAVEPOINT`) with `PRAGMA busy_timeout = 5000`; `saveBlobDetailed()` now uses atomic `.tmp` + rename writes, rolls back newly created orphan blobs on failed transactions without touching shared blobs, and runs an idle startup GC (`minAgeMs: 60_000`) via `setImmediate`.
- **Incremental `mtime`-Indexed Folder Scan (Schema v4)**: stores `source_mtime_ms` and `source_size` on watched documents so unchanged files hit a zero-read/zero-parse fast path without consuming the batch quota (`INITIAL_SCAN_BATCH_LIMIT = 200`); returns full 7-field scan stats (`scanned`, `processed`, `imported`, `updated`, `unchanged`, `skipped`, `failed`) with clear continuation feedback.

### Added & Refined
- **Recycle Bin Inside Settings (`偏好设置 → 回收站`)**: soft-deletes documents and versions with `deleted_at`, supports one-click restore without version-label collisions, individual permanent deletion, and Empty Trash with automatic unreferenced blob cleanup.
- **Rename & Send Popover with Quick Templates (`改名发送`)**: send any source file or attached PDF under a custom temporary filename (with locked extension, `Ctrl+V` file copy, native drag-out, and reusable templates like `交作业` / `纯标题` / `带日期`) without renaming local files or cluttering the Desktop.
- **Standalone Product Website & Self-Hosting Kit (`website/`, `Dockerfile`, `docker-compose.yml`, `deploy/`)**: added a zero-dependency interactive landing page with live Swiss/Craft & Light/Dark switching, optional Web access-token authentication (`MOXU_ACCESS_TOKEN` with HMAC HttpOnly cookie + rate limiting + Login UI), Nginx reverse-proxy template (SSE & 40 MB upload ready), and deployment guide.
- **Finalized vs. Pinned View Separation**: split sidebar views cleanly into **All (`全部`)**, **Finalized (`已定稿`, strictly `status = 'final'`)**, and **Pinned (`置顶收藏`, strictly `pinned = 1`)**.
- **Global Shortcut Conflict Detection & Tray Sync**: detects shortcuts occupied by other apps, duplicate shortcuts, or invalid accelerators and shows inline warnings in Settings while syncing tray menu labels live.
- **Contextual Search Highlighting (`Ctrl+K`)**: deep full-text hits now slice centered context excerpts and highlight matched terms safely in the command palette; refined middle list search placeholder and sample banner alignment.

## [0.5.2] - 2026-12-20

### Added & Refined
- **Version-Attached Silent PDF Deliverable (`生成 PDF`)**: converts any `.docx` / `.md` / `.xlsx` / `.pptx` version silently inside Moxu without save dialogs or Desktop clutter; attached PDFs appear as a subtle hairline `⋮⋮ PDF` strip on that version card and an inline `.docx | PDF` format switcher in the preview bar (unconverted versions remain untouched).
- **Zero-Clutter File Sending (`Ctrl+V` File Copy & Smooth Drag-Out)**: added universal OS file-clipboard copy (`CF_HDROP` on Windows / POSIX file on macOS) for both original files and attached PDFs so users can paste files straight into WeChat, QQ, Explorer, or folders; Windows drag-out now yields foreground automatically (`win.blur()`) so Moxu steps behind the target window instead of blocking drop zones.
- **Minimalist List & Workspace Decluttering**:
  - Merged `Timeline` and `Documents` into a single unified **All (`全部`)** view with pinned top section and chronological date grouping, leaving only **All** and **Finalized (`已定稿`)** in the sidebar.
  - Deduplicated the middle list to one clean card per document, removed redundant list version pills, and introduced a **multi-AI color dot stack** (earlier contributing AI dots placed in front of the last-modified AI's color dot and name).
  - Auto-collapses the Version Rail on single-version documents (auto-expanding at 2+ versions, with manual override inside `···`), hides repeated AI labels across consecutive Version Rail cards, moves lower-frequency header actions into `···`, and collapses sidebar `Tags` by default.
- **4-Theme Light/Dark Contrast & Graph Polish**: fixed dark-mode contrast on active Evolution Canvas pick buttons (`.graph-pick-btn.active`), dark segmented switchers, sidebar section headers, Swiss `3px` corner-radius consistency, and real `Fit to View` auto-scaling in `GraphView`.

## [0.5.1] - 2026-12-16

### Added & Fixed
- **Word OMML & Markdown Math Rendering (Offline KaTeX)**: added a namespace-agnostic Office Math (`<m:oMath>` / `<m:oMathPara>`) to LaTeX converter (`shared/ommlToLatex.ts`) and offline KaTeX renderer (`src/mathRender.ts`), so Word native equations and Markdown LaTeX formulas render cleanly in preview and stay searchable/diffable in plain text. Previously archived Office documents automatically re-parse on first launch.
- **Built-In Excel (`.xlsx`) & PowerPoint (`.pptx`) Preview**: added zero-bloat OpenXML parsers (`shared/officeParser.ts`) for multi-sheet HTML tables and slide-by-slide cards (with embedded equations & tables), enabling full-text search and version Diff across Word, Excel, and PowerPoint.
- **One-Click Export to PDF (`导出 PDF`)**: added a native multi-engine PDF exporter (`electron/pdfExport.ts`) right in the preview toolbar — uses Microsoft Word / WPS / Excel / PowerPoint COM on Windows or LibreOffice cross-platform for pixel-identical printable pagination, with an A4 Electron Chromium + KaTeX fallback for Markdown and text drafts, automatically revealing the exported PDF in Explorer for instant printing/copying.

## [0.5.0] - 2026-12-16

### Added
- **Single-Document Evolution Canvas (`脉络图`)**: interactive pan & zoom visual graph (`shared/graphLayout.ts`, `src/components/GraphView.tsx`) supporting both **AI Swimlanes (`按 AI 泳道`)** (horizontal evolution × vertical AI models) and **Branch Tree (`按分支树`)** layouts, active ancestry highlighting, and 2-node quick selection straight into Word-Level Diff.
- **Native File Drag-Out (`startDrag`)**: drag any historical version card (from the Version Rail, Evolution Canvas, or Preview file badge) directly out of Moxu into WeChat, Email, Explorer, or browser submission forms without saving intermediate copies.

## [0.4.0] - 2026-12-16

### Added & Refined
- **Dual Built-In Aesthetic Themes**: defaults to **Swiss Editorial Mono (瑞士编辑部)** (crisp 1px architectural grid, stark `#FFFFFF`/`#09090B` contrast, sharp `4px` corners, cobalt accents) with one-click live switching to **Tactile Craft (柔砂浮纸)** (warm sand canvas + floating rounded paper sheet + caramel amber) inside Settings, synced with native Windows `titleBarOverlay` in both light & dark modes.
- **Version Spine Rail**: added delicate vertical timeline spine, glowing current-version node dot, and curved branch elbow (`╰`) for forked drafts.
- **CJK-Aware Word-Level Diff**: powered by native `Intl.Segmenter` (`shared/wordDiff.ts`), supporting editorial inline word diff (`字词精读`), inline-highlighted split diff (`并排对比`), and unified diff.
- **Collapsible Context Bar**: single-line Prompt/Note summary bar that expands on demand so long prompts never crowd the reading pane.
- Simplified sidebar navigation labels (`时间流` / `全部文档` / `已定稿`) and decluttered list & header cards.

## [0.3.0] - 2026-12-15

### Added
- **Built-in Stdio MCP Server (`mcp/server.ts`) & CLI (`mcp/cli.ts`)**: allows Antigravity, Claude Code, Cursor, Codex, and scripts to output drafts and files (`save_draft`, `save_file`, `list_documents`, `get_document`, `search_drafts`) directly into Moxu with real-time desktop UI sync (`.sync-signal`).
- **Default Managed Output Inbox (`data/inbox/`)**: always-on smart-grouped folder watcher for zero-config drop-in outputs.
- **Instant Direct-Open UX**: double-click any version card in the Version Rail or click the prominent `用 Word 打开` / `用 PDF 打开` / `直接打开` button in the Preview bar to open the archived file directly in its native app (with live `Ctrl+S` auto-versioning), plus expanded `.xlsx` / `.pptx` / `.doc` Office support.
- **AI Integration Panel in Settings**: one-click copy MCP JSON config and open built-in AI Output Inbox.

## [0.2.0] - 2026-12-15

### Added
- Standalone **Electron + TypeScript** desktop client with custom frameless titlebar (`titleBarOverlay`), zero-port `folio://` local protocol, and native `node:sqlite` storage.
- **System Tray** residency & configurable **Global Shortcuts** (`Ctrl+Alt+G` summon/hide, `Ctrl+Alt+S` clipboard quick-capture).
- **Native External Edit + Auto-Snapshot**: open any version in Word/WPS/default editor and auto-capture `vN+1` on every save.
- **Smart Batch Import**: drop multiple scattered draft files to auto-group by normalized document title into chronological version timelines.
- **Settings Modal**: tray toggle, startup toggle, global shortcuts, data directory shortcut, one-click standard archive export, and **ZH / EN bilingual UI**.
- Open-source repository suite: MIT License, bilingual READMEs, GitHub Actions CI & release workflow, and automated unit tests.

## [0.1.0] - 2026-12-14

### Added
- Initial local web MVP with Timeline, Document Topics, Version Tree / Chronological order rail, Split & Unified Diff viewer, `.docx` / PDF / Image / Markdown preview, full-text search (`Ctrl+K`), light & dark themes, and local folder auto-watcher.
