<p align="center">
  <img src="./assets/moxu-icon.png" width="88" alt="Moxu" />
</p>

<h1 align="center">Moxu · 墨序</h1>

<p align="center">
  <strong>Ink in Order — A local-first workbench for AI document versions, project knowledge spaces, and multi-AI handoff workflows.</strong><br/>
  Stop drowning in <code>report_v2_final_claude_FINAL3.docx</code>. Stay effortless for daily reading, and deep when complex projects demand it.
</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

---

## Why Moxu?

Working across ChatGPT, Claude, Gemini, and DeepSeek produces dozens of fast-moving drafts, notes, and revisions every week. Regular folders devolve into filename chaos, while Git is too heavy for `.docx`, `.pdf`, `.xlsx`, and everyday writing workflows.

**Moxu** keeps raw storage quietly behind a resilient local engine and gives you two cohesive perspectives on one calm desktop stage: **Documents** for effortless version reading, diffing, and delivery, and **AI Collaboration** for multi-step handoffs, drafts, and project-wide knowledge organization.

## Highlights

- **Dual-Mode Workspace & Project Spaces (`Documents ⇄ AI Collab`)**: Switch smoothly between reading/versioning and multi-AI collaboration (Waiting for Handoff, Drafts, In Progress, Completed, Workflows & Templates), bridged by **Projects & Collections** with per-collection pinned versions, Resume Cards, and optional sidebar module toggles.
- **Editorial Reading Canvas & Shared Right Rail**: Optimal `40em` reading measure, deduplicated serif headings, unified `Versions | Outline` right rail with scroll-position restoration, inline editing with universal unsaved-edit protection across navigation, and responsive wide/narrow/focus layouts.
- **Multi-Format Preview, Offline Math & Zero-Clutter Delivery**: Offline **KaTeX** renders **Word (`.docx`) OMML equations** and **Markdown LaTeX**, alongside `.xlsx` sheets, `.pptx` slides, PDFs, version-attached silent PDFs, native **Drag-Out**, `Ctrl+V` file clipboard copy, and **Rename & Send** with live-preview templates (including `{orig}` / `{title}` / `{version}` / `{date}` / `{ai}`).
- **CJK-Aware Diff, Evolution Canvas & Highlighted Search**: Word-level, side-by-side, and unified diffs, an interactive AI-swimlane / branch-tree **Evolution Canvas**, and `Ctrl+K` full-text history search with centered highlighted excerpts.
- **Built-in MCP Server & Resilient Folder Watcher**: Connect Antigravity, Claude Code, Cursor, or Codex via zero-dependency stdio MCP; configure two-step folder watchers with `mtime + size` fast-path scans, 5-level depth parity, automatic offline/directory-replacement reconnection, and safe overlapping-root debounce queues.
- **Full Snapshot Backup/Restore, Built-in Trash & Dual Themes**: Unified pure-Node `core/` engine with SQLite transactions, deduplicated atomic blobs, maintenance-locked `.moxu-backup.zip` backup & rollback-safe restore, clean single-row footer with live watcher status dot and unified left-nav Settings (Folder Watcher, Appearance, Workspace, Templates, Trash, Data & Backup, plus consolidated Help with one-time first-visit tips), **Swiss Editorial** & **Tactile Craft** Light/Dark/System themes, and Docker + Nginx + access-token self-hosting ([deploy/DEPLOY.md](./deploy/DEPLOY.md)).

## Moyi desktop workspace

Click the top-left brand or press **Ctrl + Shift + M** to switch between Moxu and Moyi. The switch keeps the current chat. Use **Discuss This Version in Moyi** in the document menu to attach a specific version and save a response as a new version.

Run `npm run start:moyi` from source or launch the desktop app with `--moyi`. Both entries share one application and one local session store. Manual handoff is available without a CLI. Optional automated handoff requires compatible local tools on Windows and a signed-in account. Review the prompt before sending. Account limits and provider charges may apply.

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
