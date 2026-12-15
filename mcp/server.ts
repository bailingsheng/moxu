import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { WorkbenchDatabase } from '../electron/database.js';
import { parseFileBuffer } from '../electron/parser.js';
import { normalizeFileNameForGrouping } from '../shared/grouping.js';

/**
 * DraftDesk (稿台) Built-in Model Context Protocol (MCP) Stdio Server.
 * Zero external MCP SDK dependencies — speaks JSON-RPC 2.0 (MCP 2024-11-05 / 2025-03-26).
 *
 * Allows Antigravity, Claude Code, Cursor, Codex, and any MCP-compatible AI agent
 * to output drafts and binary files (.docx, .pdf, .xlsx, .pptx, .md, images, code)
 * directly into DraftDesk's managed version vault with real-time desktop UI sync.
 */

function resolveDataDir(): string {
  if (process.env.DRAFTDESK_DATA_DIR) {
    return path.resolve(process.env.DRAFTDESK_DATA_DIR);
  }
  const argIdx = process.argv.indexOf('--data-dir');
  if (argIdx >= 0 && process.argv[argIdx + 1]) {
    return path.resolve(process.argv[argIdx + 1]);
  }
  return path.resolve(__dirname, '..', 'data');
}

const DATA_DIR = resolveDataDir();
const store = new WorkbenchDatabase(DATA_DIR);

const SERVER_INFO = {
  name: 'draftdesk-workbench',
  version: '0.3.0',
};

const TOOLS = [
  {
    name: 'save_draft',
    description:
      'Directly output a text/Markdown/code AI draft into DraftDesk (稿台). If a document with the same title or document_id already exists, automatically appends it as the next version (v2, v3, or branch).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Document topic title (e.g. "Q4 Product Proposal").' },
        content: { type: 'string', description: 'Full text, Markdown, or code content to save.' },
        ai_model: {
          type: 'string',
          description: 'AI source label shown in DraftDesk (e.g. "Antigravity", "Gemini", "Claude", "ChatGPT").',
          default: 'Antigravity',
        },
        note: { type: 'string', description: 'Short 1-line summary of changes in this version.' },
        prompt: { type: 'string', description: 'Optional user prompt or instruction that generated this output.' },
        category: { type: 'string', description: 'Optional lightweight tag/category.', default: 'AI直出' },
        file_ext: { type: 'string', description: 'File extension such as ".md", ".txt", ".py".', default: '.md' },
        document_id: { type: 'string', description: 'Optional existing document ID to append this version to.' },
        parent_version_id: {
          type: 'string',
          description: 'Optional parent version ID when branching from an earlier version.',
        },
        set_as_current: {
          type: 'boolean',
          description: 'Lock this newly saved version as the current official version (default true).',
          default: true,
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'save_file',
    description:
      'Directly save/archive any generated local file (.docx, .pdf, .xlsx, .pptx, .md, images, code) into DraftDesk (稿台). Automatically extracts .docx content for in-app preview & Diff, groups by normalized document title, and syncs live to the desktop client.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Absolute path of the local file to save into DraftDesk.' },
        title: {
          type: 'string',
          description: 'Optional document title. If omitted, smartly derived from the filename (stripping v1/最终版 suffixes).',
        },
        ai_model: { type: 'string', description: 'AI source label.', default: 'Antigravity' },
        note: { type: 'string', description: 'Short 1-line note explaining this version.' },
        prompt: { type: 'string', description: 'Optional prompt context.' },
        category: { type: 'string', description: 'Optional lightweight tag.', default: 'AI直出' },
        document_id: { type: 'string', description: 'Optional existing document ID to append to.' },
        parent_version_id: { type: 'string', description: 'Optional parent version ID for branching.' },
        set_as_current: { type: 'boolean', default: true },
        remove_source: {
          type: 'boolean',
          description: 'If true, removes the temporary source file after safely archiving it inside DraftDesk.',
          default: false,
        },
      },
      required: ['file_path'],
    },
  },
  {
    name: 'list_documents',
    description: 'List documents currently on the DraftDesk workbench, including version counts and current version IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Optional keyword filter.' },
        ai_model: { type: 'string', description: 'Optional AI source filter.' },
        status: { type: 'string', enum: ['draft', 'iterating', 'final'] },
      },
    },
  },
  {
    name: 'get_document',
    description:
      'Inspect a document and its full version tree inside DraftDesk, optionally including the text content of a specific or current version.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string', description: 'Document ID from list_documents.' },
        version_id: { type: 'string', description: 'Optional specific version ID to read content from.' },
        include_content: { type: 'boolean', default: true },
      },
      required: ['document_id'],
    },
  },
  {
    name: 'search_drafts',
    description: 'Search across all historical versions, notes, prompts, and document titles in DraftDesk.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Search keyword (Chinese or English).' },
        limit: { type: 'number', default: 20 },
      },
      required: ['q'],
    },
  },
];

async function handleToolCall(name: string, args: Record<string, unknown>) {
  if (name === 'save_draft') {
    const title = String(args.title || '').trim() || '未命名 AI 草稿';
    const contentText = String(args.content || '');
    const aiModel = String(args.ai_model || 'Antigravity').trim() || 'Antigravity';
    const note = String(args.note || '');
    const prompt = String(args.prompt || '');
    const category = String(args.category || 'AI直出').trim() || 'AI直出';
    const fileExt = String(args.file_ext || '.md');
    const setAsCurrent = args.set_as_current !== false;
    const parentVersionId = args.parent_version_id ? String(args.parent_version_id) : null;

    let existingDocId = args.document_id ? String(args.document_id) : null;
    if (!existingDocId) {
      const matched = store.findDocumentByTitle(title);
      if (matched) existingDocId = matched.id;
    }

    if (existingDocId) {
      const ver = store.addVersionToDocument({
        documentId: existingDocId,
        parentVersionId,
        aiModel,
        prompt,
        note: note || `由 ${aiModel} 直出更新`,
        contentText,
        fileExt,
        setAsCurrent,
      });
      store.touchSyncSignal({
        type: 'version_created',
        documentId: existingDocId,
        versionId: ver.id,
        title,
        versionLabel: ver.version_label,
        source: 'ai-mcp',
      });
      return {
        action: 'version_added',
        document_id: existingDocId,
        version_id: ver.id,
        version_label: ver.version_label,
        title,
        ai_model: aiModel,
      };
    } else {
      const { docId, verId } = store.createDocumentWithVersion({
        title,
        category,
        status: 'draft',
        aiModel,
        prompt,
        note: note || `由 ${aiModel} 直出生成`,
        contentText,
        fileExt,
      });
      store.touchSyncSignal({
        type: 'document_created',
        documentId: docId,
        versionId: verId,
        title,
        versionLabel: 'v1',
        source: 'ai-mcp',
      });
      return {
        action: 'document_created',
        document_id: docId,
        version_id: verId,
        version_label: 'v1',
        title,
        ai_model: aiModel,
      };
    }
  }

  if (name === 'save_file') {
    const filePath = path.resolve(String(args.file_path || ''));
    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      throw new Error(`找不到目标文件: ${filePath}`);
    }

    const buffer = fs.readFileSync(filePath);
    const fileName = path.basename(filePath);
    const parsed = await parseFileBuffer(buffer, fileName);
    const norm = normalizeFileNameForGrouping(fileName);
    const title = String(args.title || '').trim() || norm.baseTitle || fileName;
    const aiModel = String(args.ai_model || 'Antigravity').trim() || 'Antigravity';
    const note = String(args.note || '').trim() || (norm.noteHint ? `${aiModel} 输出 · ${norm.noteHint}` : `由 ${aiModel} 输出保存`);
    const prompt = String(args.prompt || '');
    const category = String(args.category || 'AI直出').trim() || 'AI直出';
    const setAsCurrent = args.set_as_current !== false;
    const parentVersionId = args.parent_version_id ? String(args.parent_version_id) : null;

    let existingDocId = args.document_id ? String(args.document_id) : null;
    if (!existingDocId) {
      const matched = store.findDocumentByTitle(title);
      if (matched) existingDocId = matched.id;
    }

    let result;
    if (existingDocId) {
      const ver = store.addVersionToDocument({
        documentId: existingDocId,
        parentVersionId,
        aiModel,
        prompt,
        note,
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: buffer,
        isBinary: parsed.isBinary,
        setAsCurrent,
      });
      store.touchSyncSignal({
        type: 'version_created',
        documentId: existingDocId,
        versionId: ver.id,
        title,
        versionLabel: ver.version_label,
        source: 'ai-mcp',
      });
      result = {
        action: 'version_added',
        document_id: existingDocId,
        version_id: ver.id,
        version_label: ver.version_label,
        title,
        file_name: fileName,
        file_size: parsed.fileSize,
      };
    } else {
      const { docId, verId } = store.createDocumentWithVersion({
        title,
        category,
        status: 'draft',
        aiModel,
        prompt,
        note,
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: buffer,
        isBinary: parsed.isBinary,
      });
      store.touchSyncSignal({
        type: 'document_created',
        documentId: docId,
        versionId: verId,
        title,
        versionLabel: 'v1',
        source: 'ai-mcp',
      });
      result = {
        action: 'document_created',
        document_id: docId,
        version_id: verId,
        version_label: 'v1',
        title,
        file_name: fileName,
        file_size: parsed.fileSize,
      };
    }

    if (args.remove_source === true) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore cleanup failure
      }
    }

    return result;
  }

  if (name === 'list_documents') {
    const docs = store.listDocuments({
      q: args.q ? String(args.q) : '',
      aiModel: args.ai_model ? String(args.ai_model) : '',
      status: args.status ? String(args.status) : '',
    });
    return {
      total: docs.length,
      documents: docs.map((d) => ({
        id: d.id,
        title: d.title,
        category: d.category,
        status: d.status,
        version_count: d.version_count,
        current_version_id: d.current_version_id,
        current_version_label: d.current_version_label,
        current_ai_model: d.current_ai_model,
        updated_at: d.updated_at,
      })),
    };
  }

  if (name === 'get_document') {
    const doc = store.getDocumentWithVersions(String(args.document_id || ''));
    if (!doc) throw new Error('文档不存在');
    const targetVerId = args.version_id ? String(args.version_id) : doc.current_version_id;
    const includeContent = args.include_content !== false;
    const active = doc.versions.find((v) => v.id === targetVerId) || doc.versions[doc.versions.length - 1];

    return {
      id: doc.id,
      title: doc.title,
      category: doc.category,
      status: doc.status,
      current_version_id: doc.current_version_id,
      versions: doc.versions.map((v) => ({
        id: v.id,
        version_label: v.version_label,
        parent_version_id: v.parent_version_id,
        ai_model: v.ai_model,
        note: v.note,
        file_name: v.file_name,
        file_ext: v.file_ext,
        created_at: v.created_at,
      })),
      selected_version: active
        ? {
            id: active.id,
            version_label: active.version_label,
            ai_model: active.ai_model,
            prompt: active.prompt,
            note: active.note,
            file_name: active.file_name,
            content_text: includeContent ? active.content_text : undefined,
          }
        : null,
    };
  }

  if (name === 'search_drafts') {
    const items = store.listTimeline({
      q: String(args.q || ''),
      limit: Number(args.limit) || 20,
    });
    return {
      total: items.length,
      results: items.map((i) => ({
        document_id: i.document_id,
        document_title: i.document_title,
        version_id: i.id,
        version_label: i.version_label,
        ai_model: i.ai_model,
        note: i.note,
        file_name: i.file_name,
        created_at: i.created_at,
        excerpt: i.excerpt,
      })),
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

function sendResponse(obj: unknown): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function handleMessage(msg: {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}) {
  const { id, method, params } = msg;

  // Notifications have no id and expect no reply
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === 'initialize') {
      const requestedVersion =
        typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
      sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === 'ping') {
      sendResponse({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      sendResponse({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const toolArgs = (params?.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}) as Record<string, unknown>;
      const data = await handleToolCall(toolName, toolArgs);
      sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        },
      });
      return;
    }

    sendResponse({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (method === 'tools/call') {
      sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: message }],
        },
      });
    } else {
      sendResponse({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message },
      });
    }
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const msg = JSON.parse(trimmed);
    handleMessage(msg);
  } catch (err) {
    sendResponse({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` },
    });
  }
});

rl.on('close', () => {
  store.close();
  process.exit(0);
});
