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

- **Unified Core Architecture (`core/`)**: Desktop (Electron), self-hosted Web (`dist-server/`), built-in MCP Server, and CLI all run on one pure-Node TypeScript core with SQLite transactions, atomic blob writes, and idle startup GC.
- **Clean Organization & Lineage**: Deduplicated chronological list with multi-AI color stacks, dedicated **All / Finalized / Pinned** views, collapsible Version Rail (`v1 → v2 → ↳ v2.1 → v3 ★`), and interactive **Evolution Canvas**.
- **Multi-Format Preview, Offline Math & Zero-Clutter Delivery**: Offline **KaTeX** renders **Word (`.docx`) OMML equations** and **Markdown LaTeX**, alongside `.xlsx` tables, `.pptx` slides, PDF viewer, version-attached silent PDFs, native **Drag-Out**, `Ctrl+V` file copy, and **Rename & Send** with reusable filename templates (never renaming local files).
- **CJK-Aware Diff & Highlighted Search**: Word-level, side-by-side, and unified diffs across Markdown, code, and Office docs, plus `Ctrl+K` full-text history search with centered highlighted excerpts.
- **Built-in MCP Server, Recycle Bin & Smart Folder Watcher**: Connect Antigravity, Claude Code, Cursor, or Codex via zero-dependency stdio MCP; recover deleted items inside **Settings → Trash**; incrementally scan large directories with `mtime + size` fast-path filtering.
- **Desktop & Self-Hosted Ready**: Dual built-in themes (**Swiss Editorial** & **Tactile Craft**), global shortcut conflict warnings, standalone static product site (`website/`), and Docker + Nginx + optional access-token authentication ([deploy/DEPLOY.md](./deploy/DEPLOY.md)).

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
