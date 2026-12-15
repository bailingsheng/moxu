# Changelog

All notable changes to this project will be documented in this file.

## [0.3.0] - 2026-12-15

### Added
- **Built-in Stdio MCP Server (`mcp/server.ts`) & CLI (`mcp/cli.ts`)**: allows Antigravity, Claude Code, Cursor, Codex, and scripts to output drafts and files (`save_draft`, `save_file`, `list_documents`, `get_document`, `search_drafts`) directly into DraftDesk with real-time desktop UI sync (`.sync-signal`).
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
