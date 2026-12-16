<p align="center">
  <img src="./assets/moxu-icon.png" width="88" alt="Moxu" />
</p>

<h1 align="center">Moxu · 墨序</h1>

<p align="center">
  <strong>Ink in Order — A local-first, minimalist desktop workbench for AI drafts, document versions, and diffs.</strong><br/>
  Stop drowning in <code>report_v2_final_claude_FINAL3.docx</code>.
</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

---

## Why Moxu?

Working across ChatGPT, Claude, Gemini, and DeepSeek produces dozens of fast-moving drafts every day. Regular folders turn into flat filename chaos, while Git is too heavy for `.docx`, `.pdf`, and everyday writing workflows.

**Moxu** keeps raw file storage quietly in the background and gives you a serene, fast desktop stage organized by **chronological timeline**, **version lineage**, **AI model source**, **prompts**, and **instant side-by-side Diff**.

## Highlights

- **Timeline & Version Tree**: View every output chronologically across projects, or inspect a single document's version lineage (`v1 → v2 → ↳ v2.1 → v3 ★`) with branch support and a pinned "Current Official Version".
- **Multi-Format Rich Preview, Math Equations & One-Click PDF Export**: Built-in offline **KaTeX** renders both **Word (`.docx`) native OMML equations** and **Markdown LaTeX math**; includes built-in **Excel (`.xlsx`)** table preview, **PowerPoint (`.pptx`)** slide cards, PDF viewer, images, and **one-click Export to PDF** (native Word / WPS / LibreOffice fidelity + A4 Chromium fallback).
- **CJK-Aware Word-Level Diff & Evolution Canvas**: Editorial inline word diff (`Intl.Segmenter`), side-by-side & unified diffs across Markdown, code, and Office docs, plus an interactive single-document **Evolution Canvas** (AI swimlanes & branch tree) and native **Drag-Out** (`startDrag`).
- **Built-in MCP Server & Output Inbox**: Connect Antigravity, Claude Code, Cursor, or Codex via zero-dependency stdio MCP (`save_draft` / `save_file`) so AI outputs land directly inside Moxu with real-time UI sync.
- **Smart Batch Grouping**: Drag a pile of messy files (`thesis_v1.docx`, `thesis_revised.docx`, `thesis_final2.docx`) onto the window and watch Moxu auto-merge them into one clean version timeline sorted by timestamp.
- **Native External Edit + Auto-Snapshot**: Open any version directly in Word / WPS / your default editor — every `Ctrl+S` save automatically captures a new `vN+1` snapshot.
- **Folder Auto-Watcher**: Watch local directories with SHA-256 deduplication so overwrites never lose older drafts.
- **System Tray & Global Shortcuts**: Summon/hide from anywhere (`Ctrl+Alt+G`) or capture your clipboard directly (`Ctrl+Alt+S`).
- **100% Local-First & Zero Lock-In**: Built-in SQLite (`node:sqlite`, zero C++ native rebuilds), light & dark themes, EN/ZH UI, and one-click standard archive export.

## Quick Start

Requires **Node.js >= 22.15**.

```bash
npm install
npm run start:electron
```

Run tests & typecheck:
```bash
npm run typecheck
npm test
```

Build Windows installer & portable package:
```bash
npm run dist:win
```

## License

[MIT](./LICENSE)
