import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { sha256 } from './parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.MOXU_DATA_DIR
  ? path.resolve(process.env.MOXU_DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
export const BLOBS_DIR = path.join(DATA_DIR, 'blobs');
export const DB_PATH = path.join(DATA_DIR, 'workbench.db');

fs.mkdirSync(BLOBS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '默认',
    status TEXT NOT NULL DEFAULT 'draft',
    current_version_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    source_path TEXT,
    is_sample INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS versions (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    parent_version_id TEXT,
    version_number INTEGER NOT NULL,
    version_label TEXT NOT NULL,
    ai_model TEXT NOT NULL DEFAULT '未指定',
    prompt TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    content_text TEXT NOT NULL DEFAULT '',
    rendered_html TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    file_ext TEXT NOT NULL DEFAULT '.md',
    mime_type TEXT NOT NULL DEFAULT 'text/markdown; charset=utf-8',
    file_size INTEGER NOT NULL DEFAULT 0,
    blob_hash TEXT NOT NULL,
    is_binary INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS watched_folders (
    id TEXT PRIMARY KEY,
    folder_path TEXT NOT NULL UNIQUE,
    ai_model_default TEXT NOT NULL DEFAULT '本地自动捕获',
    category_default TEXT NOT NULL DEFAULT '自动收录',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_event_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_versions_doc ON versions(document_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_versions_created ON versions(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_documents_updated ON documents(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_documents_source ON documents(source_path);
`);

const docCols = new Set(db.prepare('PRAGMA table_info(documents)').all().map((c) => c.name));
if (!docCols.has('deleted_at')) {
  db.exec('ALTER TABLE documents ADD COLUMN deleted_at TEXT;');
}

const verCols = new Set(db.prepare('PRAGMA table_info(versions)').all().map((c) => c.name));
if (!verCols.has('pdf_blob_hash')) {
  db.exec('ALTER TABLE versions ADD COLUMN pdf_blob_hash TEXT;');
}
if (!verCols.has('pdf_size')) {
  db.exec('ALTER TABLE versions ADD COLUMN pdf_size INTEGER NOT NULL DEFAULT 0;');
}
if (!verCols.has('deleted_at')) {
  db.exec('ALTER TABLE versions ADD COLUMN deleted_at TEXT;');
}

export function newId(prefix = '') {
  return `${prefix}${crypto.randomBytes(8).toString('hex')}`;
}

export function saveBlob(buffer) {
  const hash = sha256(buffer);
  const blobPath = path.join(BLOBS_DIR, hash);
  if (!fs.existsSync(blobPath)) {
    fs.writeFileSync(blobPath, buffer);
  }
  return hash;
}

export function readBlob(hash) {
  const blobPath = path.join(BLOBS_DIR, hash);
  if (!fs.existsSync(blobPath)) return null;
  return fs.readFileSync(blobPath);
}

/**
 * Compute next version number & clean human-readable label.
 * - Linear next version: v1, v2, v3...
 * - Branched from an older version (not the latest): e.g. v2.1, v2.2
 */
function computeNextVersionMeta(documentId, parentVersionId) {
  const existing = db
    .prepare('SELECT id, version_number, version_label, parent_version_id FROM versions WHERE document_id = ? ORDER BY version_number ASC')
    .all(documentId);

  const nextNum = existing.length === 0 ? 1 : existing[existing.length - 1].version_number + 1;

  if (!parentVersionId || existing.length === 0) {
    return { versionNumber: nextNum, versionLabel: `v${nextNum}`, resolvedParentId: existing.length ? existing[existing.length - 1].id : null };
  }

  const parent = existing.find((v) => v.id === parentVersionId);
  if (!parent) {
    return { versionNumber: nextNum, versionLabel: `v${nextNum}`, resolvedParentId: existing[existing.length - 1].id };
  }

  const latest = existing[existing.length - 1];
  // If continuing directly from latest version and it has no children yet -> regular vN
  const siblingsOfParent = existing.filter((v) => v.parent_version_id === parent.id);
  if (parent.id === latest.id && siblingsOfParent.length === 0) {
    // Also check if parent label is a branch like v2.1 -> if linear on main trunk, use next top integer
    if (!parent.version_label.includes('.')) {
      const topMax = existing.reduce((max, v) => {
        const m = /^v(\d+)$/.exec(v.version_label);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 0);
      return { versionNumber: nextNum, versionLabel: `v${topMax + 1}`, resolvedParentId: parent.id };
    }
  }

  // Branching from an earlier version (or from a branch)
  const baseLabel = parent.version_label;
  let branchIdx = 1;
  let candidate = `${baseLabel}.${branchIdx}`;
  const existingLabels = new Set(existing.map((v) => v.version_label));
  while (existingLabels.has(candidate)) {
    branchIdx += 1;
    candidate = `${baseLabel}.${branchIdx}`;
  }
  return { versionNumber: nextNum, versionLabel: candidate, resolvedParentId: parent.id };
}

export function createDocumentWithVersion({
  title,
  category = '默认',
  status = 'draft',
  sourcePath = null,
  isSample = 0,
  aiModel = '未指定',
  prompt = '',
  note = '',
  contentText = '',
  renderedHtml = '',
  fileName = '',
  fileExt = '.md',
  mimeType = 'text/markdown; charset=utf-8',
  fileBuffer = null,
  isBinary = 0,
  createdAt = null,
}) {
  const now = createdAt || new Date().toISOString();
  const docId = newId('doc_');
  const verId = newId('ver_');
  const buf = fileBuffer || Buffer.from(contentText || '', 'utf8');
  const blobHash = saveBlob(buf);
  const safeFileName = fileName || `${(title || '未命名草稿').replace(/[\\/:*?"<>|]/g, '_')}${fileExt}`;

  db.prepare(`
    INSERT INTO documents (id, title, category, status, current_version_id, pinned, source_path, is_sample, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `).run(docId, title || '未命名文档', category, status, verId, sourcePath, isSample ? 1 : 0, now, now);

  db.prepare(`
    INSERT INTO versions (
      id, document_id, parent_version_id, version_number, version_label,
      ai_model, prompt, note, content_text, rendered_html,
      file_name, file_ext, mime_type, file_size, blob_hash, is_binary, created_at
    )
    VALUES (?, ?, NULL, 1, 'v1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    verId, docId, aiModel, prompt, note, contentText, renderedHtml,
    safeFileName, fileExt, mimeType, buf.length, blobHash, isBinary ? 1 : 0, now
  );

  return { docId, verId };
}

export function addVersionToDocument({
  documentId,
  parentVersionId = null,
  aiModel = '未指定',
  prompt = '',
  note = '',
  contentText = '',
  renderedHtml = '',
  fileName = '',
  fileExt = '.md',
  mimeType = 'text/markdown; charset=utf-8',
  fileBuffer = null,
  isBinary = 0,
  setAsCurrent = true,
  createdAt = null,
  versionLabelOverride = null,
}) {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
  if (!doc) throw new Error('文档不存在');

  const now = createdAt || new Date().toISOString();
  const verId = newId('ver_');
  const buf = fileBuffer || Buffer.from(contentText || '', 'utf8');
  const blobHash = saveBlob(buf);

  const meta = computeNextVersionMeta(documentId, parentVersionId);
  const versionLabel = versionLabelOverride || meta.versionLabel;
  const safeFileName = fileName || `${doc.title.replace(/[\\/:*?"<>|]/g, '_')}_${versionLabel}${fileExt}`;

  db.prepare(`
    INSERT INTO versions (
      id, document_id, parent_version_id, version_number, version_label,
      ai_model, prompt, note, content_text, rendered_html,
      file_name, file_ext, mime_type, file_size, blob_hash, is_binary, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    verId, documentId, meta.resolvedParentId, meta.versionNumber, versionLabel,
    aiModel, prompt, note, contentText, renderedHtml,
    safeFileName, fileExt, mimeType, buf.length, blobHash, isBinary ? 1 : 0, now
  );

  if (setAsCurrent) {
    db.prepare('UPDATE documents SET current_version_id = ?, updated_at = ? WHERE id = ?').run(verId, now, documentId);
  } else {
    db.prepare('UPDATE documents SET updated_at = ? WHERE id = ?').run(now, documentId);
  }

  return getVersionById(verId);
}

export function getVersionById(id) {
  return db.prepare(`
    SELECT v.*, d.title AS document_title, d.status AS document_status, d.category AS document_category,
           d.current_version_id AS document_current_version_id, d.pinned AS document_pinned
    FROM versions v
    JOIN documents d ON d.id = v.document_id
    WHERE v.id = ?
  `).get(id);
}

export function listDocuments({ q = '', aiModel = '', status = '', category = '', pinnedOnly = false } = {}) {
  const clauses = ['d.deleted_at IS NULL'];
  const params = [];

  if (status) {
    clauses.push('d.status = ?');
    params.push(status);
  }
  if (category) {
    clauses.push('d.category = ?');
    params.push(category);
  }
  if (pinnedOnly) {
    clauses.push('(d.pinned = 1 OR d.status = \'final\')');
  }
  if (aiModel) {
    clauses.push('EXISTS (SELECT 1 FROM versions vx WHERE vx.document_id = d.id AND vx.deleted_at IS NULL AND vx.ai_model = ?)');
    params.push(aiModel);
  }
  if (q.trim()) {
    const like = `%${q.trim()}%`;
    clauses.push(`(
      d.title LIKE ? OR d.category LIKE ? OR EXISTS (
        SELECT 1 FROM versions vs WHERE vs.document_id = d.id AND vs.deleted_at IS NULL AND (
          vs.content_text LIKE ? OR vs.prompt LIKE ? OR vs.note LIKE ? OR vs.ai_model LIKE ? OR vs.file_name LIKE ?
        )
      )
    )`);
    params.push(like, like, like, like, like, like, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT
      d.*,
      (SELECT COUNT(*) FROM versions vc WHERE vc.document_id = d.id AND vc.deleted_at IS NULL) AS version_count,
      cv.version_label AS current_version_label,
      cv.ai_model AS current_ai_model,
      cv.file_ext AS current_file_ext,
      cv.note AS current_note,
      cv.created_at AS current_version_created_at,
      SUBSTR(cv.content_text, 1, 180) AS current_excerpt,
      lv.version_label AS latest_version_label,
      lv.ai_model AS latest_ai_model,
      lv.file_ext AS latest_file_ext,
      lv.created_at AS latest_created_at
    FROM documents d
    LEFT JOIN versions cv ON cv.id = d.current_version_id AND cv.deleted_at IS NULL
    LEFT JOIN versions lv ON lv.id = (
      SELECT id FROM versions WHERE document_id = d.id AND deleted_at IS NULL ORDER BY created_at DESC, version_number DESC LIMIT 1
    )
    ${where}
    ORDER BY d.pinned DESC, d.updated_at DESC
  `).all(...params);

  if (rows.length === 0) return [];

  const docIds = rows.map((r) => r.id);
  const placeholders = docIds.map(() => '?').join(',');
  const modelRows = db.prepare(`
    SELECT document_id, ai_model
    FROM versions
    WHERE document_id IN (${placeholders}) AND deleted_at IS NULL
    ORDER BY created_at ASC, version_number ASC
  `).all(...docIds);

  const byDoc = new Map();
  for (const mr of modelRows) {
    const m = (mr.ai_model || '').trim();
    if (!m) continue;
    if (!byDoc.has(mr.document_id)) byDoc.set(mr.document_id, []);
    byDoc.get(mr.document_id).push(m);
  }

  return rows.map((r) => {
    const latestAi = (r.latest_ai_model || r.current_ai_model || '未指定').trim() || '未指定';
    const history = byDoc.get(r.id) || [];
    const earlier = [];
    for (const m of history) {
      if (m !== latestAi && !earlier.includes(m)) {
        earlier.push(m);
      }
    }
    return {
      ...r,
      ai_models: [...earlier, latestAi],
    };
  });
}

export function listTimeline({ q = '', aiModel = '', status = '', category = '', pinnedOnly = false, limit = 200 } = {}) {
  const clauses = ['d.deleted_at IS NULL', 'v.deleted_at IS NULL'];
  const params = [];

  if (aiModel) {
    clauses.push('v.ai_model = ?');
    params.push(aiModel);
  }
  if (status) {
    clauses.push('d.status = ?');
    params.push(status);
  }
  if (category) {
    clauses.push('d.category = ?');
    params.push(category);
  }
  if (pinnedOnly) {
    clauses.push('(d.pinned = 1 OR d.status = \'final\')');
  }
  if (q.trim()) {
    const like = `%${q.trim()}%`;
    clauses.push(`(
      d.title LIKE ? OR v.content_text LIKE ? OR v.prompt LIKE ? OR v.note LIKE ? OR v.ai_model LIKE ? OR v.file_name LIKE ?
    )`);
    params.push(like, like, like, like, like, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(`
    SELECT
      v.id, v.document_id, v.parent_version_id, v.version_number, v.version_label,
      v.ai_model, v.prompt, v.note, v.file_name, v.file_ext, v.mime_type, v.file_size, v.is_binary, v.created_at,
      SUBSTR(v.content_text, 1, 200) AS excerpt,
      d.title AS document_title, d.status AS document_status, d.category AS document_category,
      d.current_version_id AS document_current_version_id, d.pinned AS document_pinned,
      (SELECT COUNT(*) FROM versions vc WHERE vc.document_id = d.id) AS document_version_count
    FROM versions v
    JOIN documents d ON d.id = v.document_id
    ${where}
    ORDER BY v.created_at DESC, v.version_number DESC
    LIMIT ?
  `).all(...params, limit);
}

export function getDocumentWithVersions(docId) {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL').get(docId);
  if (!doc) return null;

  const versions = db.prepare(`
    SELECT * FROM versions
    WHERE document_id = ? AND deleted_at IS NULL
    ORDER BY version_number ASC, created_at ASC
  `).all(docId);

  return { ...doc, versions };
}

export function updateDocument(docId, patch) {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
  if (!doc) return null;

  const title = patch.title !== undefined ? String(patch.title).trim() || doc.title : doc.title;
  const category = patch.category !== undefined ? String(patch.category).trim() || '默认' : doc.category;
  const status = ['draft', 'iterating', 'final'].includes(patch.status) ? patch.status : doc.status;
  const pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : doc.pinned;
  const currentVersionId = patch.current_version_id !== undefined ? patch.current_version_id : doc.current_version_id;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE documents
    SET title = ?, category = ?, status = ?, pinned = ?, current_version_id = ?, updated_at = ?
    WHERE id = ?
  `).run(title, category, status, pinned, currentVersionId, now, docId);

  return getDocumentWithVersions(docId);
}

export function updateVersionMeta(verId, patch) {
  const ver = db.prepare('SELECT * FROM versions WHERE id = ?').get(verId);
  if (!ver) return null;

  const aiModel = patch.ai_model !== undefined ? String(patch.ai_model).trim() || '未指定' : ver.ai_model;
  const prompt = patch.prompt !== undefined ? String(patch.prompt) : ver.prompt;
  const note = patch.note !== undefined ? String(patch.note) : ver.note;
  const versionLabel = patch.version_label !== undefined ? String(patch.version_label).trim() || ver.version_label : ver.version_label;

  db.prepare(`
    UPDATE versions
    SET ai_model = ?, prompt = ?, note = ?, version_label = ?
    WHERE id = ?
  `).run(aiModel, prompt, note, versionLabel, verId);

  return getVersionById(verId);
}

export function deleteVersion(verId) {
  const ver = db.prepare('SELECT * FROM versions WHERE id = ? AND deleted_at IS NULL').get(verId);
  if (!ver) return { deleted: false };

  const now = new Date().toISOString();
  const siblings = db
    .prepare('SELECT id FROM versions WHERE document_id = ? AND id != ? AND deleted_at IS NULL ORDER BY created_at DESC, version_number DESC')
    .all(ver.document_id, verId);

  if (siblings.length === 0) {
    db.prepare('UPDATE documents SET deleted_at = ? WHERE id = ?').run(now, ver.document_id);
    return { deleted: true, documentDeleted: true, documentId: ver.document_id };
  }

  db.prepare('UPDATE versions SET deleted_at = ? WHERE id = ?').run(now, verId);

  const doc = db.prepare('SELECT current_version_id FROM documents WHERE id = ?').get(ver.document_id);
  if (doc && doc.current_version_id === verId) {
    db.prepare('UPDATE documents SET current_version_id = ? WHERE id = ?').run(siblings[0].id, ver.document_id);
  }
  return { deleted: true, documentDeleted: false, documentId: ver.document_id, fallbackVersionId: siblings[0].id };
}

export function deleteDocument(docId) {
  const now = new Date().toISOString();
  const info = db.prepare('UPDATE documents SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, docId);
  return info.changes > 0;
}

export function listTrash() {
  const trashedDocs = db.prepare(`
    SELECT
      d.id,
      d.title,
      d.deleted_at,
      (SELECT COUNT(*) FROM versions vc WHERE vc.document_id = d.id AND vc.deleted_at IS NULL) AS version_count,
      lv.ai_model AS latest_ai_model,
      lv.note AS latest_note,
      lv.file_ext AS latest_file_ext
    FROM documents d
    LEFT JOIN versions lv ON lv.id = (
      SELECT id FROM versions WHERE document_id = d.id ORDER BY (deleted_at IS NOT NULL) ASC, created_at DESC, version_number DESC LIMIT 1
    )
    WHERE d.deleted_at IS NOT NULL
  `).all();

  const trashedVers = db.prepare(`
    SELECT
      v.id,
      v.document_id,
      v.version_label,
      v.ai_model,
      v.note,
      v.file_ext,
      v.deleted_at,
      d.title AS document_title
    FROM versions v
    JOIN documents d ON d.id = v.document_id
    WHERE v.deleted_at IS NOT NULL AND d.deleted_at IS NULL
  `).all();

  const items = [
    ...trashedDocs.map((d) => ({
      kind: 'document',
      id: d.id,
      document_id: d.id,
      title: d.title,
      version_count: Math.max(1, Number(d.version_count) || 1),
      ai_model: d.latest_ai_model || '未指定',
      note: d.latest_note || '',
      file_ext: d.latest_file_ext || '.md',
      deleted_at: d.deleted_at,
    })),
    ...trashedVers.map((v) => ({
      kind: 'version',
      id: v.id,
      document_id: v.document_id,
      title: v.document_title,
      version_label: v.version_label,
      ai_model: v.ai_model || '未指定',
      note: v.note || '',
      file_ext: v.file_ext || '.md',
      deleted_at: v.deleted_at,
    })),
  ];
  items.sort((a, b) => new Date(b.deleted_at).getTime() - new Date(a.deleted_at).getTime());
  return items;
}

export function restoreDocument(docId) {
  const existing = db.prepare('SELECT id, current_version_id FROM documents WHERE id = ? AND deleted_at IS NOT NULL').get(docId);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare('UPDATE documents SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, docId);
  const activeCount = db.prepare('SELECT COUNT(*) AS c FROM versions WHERE document_id = ? AND deleted_at IS NULL').get(docId);
  if (activeCount.c === 0) {
    db.prepare('UPDATE versions SET deleted_at = NULL WHERE document_id = ?').run(docId);
  }
  const latest = getLatestVersionForDocument(docId);
  if (latest) {
    const curOk = existing.current_version_id
      ? db.prepare('SELECT id FROM versions WHERE id = ? AND deleted_at IS NULL').get(existing.current_version_id)
      : null;
    if (!curOk) {
      db.prepare('UPDATE documents SET current_version_id = ? WHERE id = ?').run(latest.id, docId);
    }
  }
  return getDocumentWithVersions(docId);
}

export function restoreVersion(verId) {
  const existing = db.prepare('SELECT id, document_id FROM versions WHERE id = ? AND deleted_at IS NOT NULL').get(verId);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare('UPDATE versions SET deleted_at = NULL WHERE id = ?').run(verId);
  db.prepare('UPDATE documents SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, existing.document_id);
  return getVersionById(verId);
}

export function permanentlyDeleteDocument(docId) {
  const info = db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
  return info.changes > 0;
}

export function permanentlyDeleteVersion(verId) {
  const ver = db.prepare('SELECT id, document_id, parent_version_id FROM versions WHERE id = ?').get(verId);
  if (!ver) return false;
  db.prepare('UPDATE versions SET parent_version_id = ? WHERE parent_version_id = ?').run(ver.parent_version_id, verId);
  const info = db.prepare('DELETE FROM versions WHERE id = ?').run(verId);
  const rem = db.prepare('SELECT COUNT(*) AS c FROM versions WHERE document_id = ?').get(ver.document_id);
  if (rem.c === 0) db.prepare('DELETE FROM documents WHERE id = ?').run(ver.document_id);
  return info.changes > 0;
}

export function emptyTrash() {
  const docInfo = db.prepare('DELETE FROM documents WHERE deleted_at IS NOT NULL').run();
  const verInfo = db.prepare('DELETE FROM versions WHERE deleted_at IS NOT NULL').run();
  return Number(docInfo.changes) + Number(verInfo.changes);
}

export function clearSampleDocuments() {
  const info = db.prepare('DELETE FROM documents WHERE is_sample = 1').run();
  return info.changes;
}

export function getFacets() {
  const models = db.prepare(`
    SELECT v.ai_model AS name, COUNT(DISTINCT v.document_id) AS count
    FROM versions v
    JOIN documents d ON d.id = v.document_id
    WHERE d.deleted_at IS NULL AND v.deleted_at IS NULL
    GROUP BY v.ai_model
    ORDER BY count DESC, v.ai_model ASC
  `).all();

  const categories = db.prepare(`
    SELECT category AS name, COUNT(*) AS count
    FROM documents
    WHERE deleted_at IS NULL
    GROUP BY category
    ORDER BY count DESC, category ASC
  `).all();

  const stats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL) AS total_documents,
      (SELECT COUNT(*) FROM versions v JOIN documents d ON d.id = v.document_id WHERE d.deleted_at IS NULL AND v.deleted_at IS NULL) AS total_versions,
      (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND (pinned = 1 OR status = 'final')) AS final_documents,
      (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND is_sample = 1) AS sample_documents,
      (
        (SELECT COUNT(*) FROM documents WHERE deleted_at IS NOT NULL) +
        (SELECT COUNT(*) FROM versions v JOIN documents d ON d.id = v.document_id WHERE v.deleted_at IS NOT NULL AND d.deleted_at IS NULL)
      ) AS trash_count
  `).get();

  return { models, categories, stats };
}

export function findDocumentBySourcePath(sourcePath) {
  return db.prepare('SELECT * FROM documents WHERE source_path = ? AND deleted_at IS NULL').get(sourcePath);
}

export function getLatestVersionForDocument(docId) {
  return db
    .prepare('SELECT * FROM versions WHERE document_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, version_number DESC LIMIT 1')
    .get(docId);
}

export function seedInitialSamplesIfNeeded() {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'seeded_v1'").get();
  if (row) return;

  const now = Date.now();
  const min = (m) => new Date(now - m * 60 * 1000).toISOString();
  const hr = (h) => new Date(now - h * 3600 * 1000).toISOString();

  // Sample 1: Product proposal with 3 linear versions + 1 parallel branch from v2
  const s1 = createDocumentWithVersion({
    title: '个人知识库与 AI 工作流整合方案',
    category: '产品方案',
    status: 'iterating',
    isSample: 1,
    aiModel: 'ChatGPT',
    prompt: '帮我起草一份将日常 AI 对话草稿整理进个人工作台的方案大纲，重点解决版本混乱问题。',
    note: '首版大纲：梳理了文件夹痛点与基础架构',
    createdAt: hr(26),
    fileName: 'AI工作流整合方案_v1.md',
    contentText: `# 个人知识库与 AI 工作流整合方案

## 一、核心痛点
1. 不同 AI 工具生成的草稿散落在各个窗口和本地文件夹中。
2. 同一篇文档反复润色后，出现大量 \`v1\`、\`v2_最终版\`、\`改稿\` 文件，极易拿错。
3. 事后复盘时，很难想起某一版草稿是由哪个模型、用什么提示词生成的。

## 二、解决思路
- 建立统一本地工作台，取代手动建文件夹归档。
- 所有产出按**时间轴**与**文档版本树**双维度组织。
- 保留每份草稿的模型来源与提示词上下文。

## 三、阶段目标
- 第一阶段：支持 Markdown、Word 与纯文本的快速归档与检索。
- 第二阶段：增加版本差异对比与目录自动监听防覆盖。`,
  });

  const s1v2 = addVersionToDocument({
    documentId: s1.docId,
    parentVersionId: s1.verId,
    aiModel: 'Claude',
    prompt: '基于 v1 优化结构，把方案写得更精炼可执行，并补充“锁定当前正式版”的机制。',
    note: 'Claude 重构结构，新增“当前版锁钉”与防覆盖快照设计',
    createdAt: hr(5),
    fileName: 'AI工作流整合方案_v2.md',
    contentText: `# 个人知识库与 AI 工作流整合方案

## 一、为什么传统文件夹管不好 AI 草稿
1. **扁平命名失控**：高频迭代导致 \`最终版_v3_修改.docx\` 满屏堆积，无法一眼识别最新定稿。
2. **丢失演化脉络**：看不到 \`v1 → v2 → v3\` 的演进链条，更看不出多模型平行改写的分叉关系。
3. **上下文断裂**：脱离原对话后，无法追溯产出模型与提示词。

## 二、核心操作台机制
- **双视图切换**：全局看「时间轴」把握每日产出；单篇看「版本树」追踪完整迭代。
- **锁定当前正式版（★）**：允许继续让 AI 尝试实验性草稿，同时锁死满意的一版为正式出口。
- **无感自动捕获**：监听本地工作目录，文件被覆盖保存时后台自动留存历史快照。

## 三、落地优先级
1. 三栏极简界面 + SQLite 全文搜索
2. 任意两版并排 Diff 高亮对比
3. 本地目录实时监听 + 一键导出`,
  });

  // Branch from v2 by Gemini
  addVersionToDocument({
    documentId: s1.docId,
    parentVersionId: s1v2.id,
    aiModel: 'Gemini',
    prompt: '从 v2 出发，精简成一页纸的汇报摘要版，适合 1 分钟快速阅读。',
    note: '分叉尝试：极简一页汇报摘要风格',
    createdAt: min(95),
    setAsCurrent: false,
    versionLabelOverride: 'v2.1',
    fileName: 'AI工作流整合方案_v2.1_摘要版.md',
    contentText: `# AI 工作流整合方案（一页摘要）

> 目标：用统一本地操作台替代杂乱文件夹，做到**高频积累零压力、最新历史一眼明**。

### 核心能力一览
| 模块 | 解决的问题 | 关键交互 |
| :--- | :--- | :--- |
| 全局时间轴 | 刚生成的草稿找不到 | 按今天/昨天倒序流式展示 |
| 文档版本树 | 同文档多版命名混乱 | 折叠聚合 + 分叉标记 + 星标定稿 |
| 一键 Diff | 看不出 AI 改了哪几句 | 任意两版双栏增删高亮 |
| 目录监听 | 本地覆盖修改丢旧稿 | SHA-256 去重自动抓历史快照 |

### 下一步行动
先跑通本地 Web 操作台 MVP，重点打磨检索速度与简洁视觉体验。`,
  });

  // v3 from v2 (final polish, set as current)
  const s1v3 = addVersionToDocument({
    documentId: s1.docId,
    parentVersionId: s1v2.id,
    aiModel: 'Claude',
    prompt: '保留 v2 的清晰框架，补充“全文检索”和“多格式兼容（Word/PDF/图片）”细节。',
    note: '完整定稿前冲刺版：补齐 Word/PDF 预览与检索策略',
    createdAt: min(22),
    setAsCurrent: true,
    versionLabelOverride: 'v3',
    fileName: 'AI工作流整合方案_v3.md',
    contentText: `# 个人知识库与 AI 工作流整合方案

## 一、为什么传统文件夹管不好 AI 草稿
1. **扁平命名失控**：高频迭代导致 \`最终版_v3_修改.docx\` 满屏堆积，无法一眼识别最新定稿。
2. **丢失演化脉络**：看不到 \`v1 → v2 → v3\` 的演进链条，更看不出多模型平行改写的分叉关系。
3. **上下文断裂**：脱离原对话后，无法追溯产出模型与提示词。

## 二、核心操作台机制
- **双视图切换**：全局看「时间轴」把握每日产出；单篇看「版本树」追踪完整迭代。
- **锁定当前正式版（★）**：允许继续让 AI 尝试实验性草稿，同时锁死满意的一版为正式出口。
- **无感自动捕获**：监听本地工作目录，文件被覆盖保存时后台自动留存历史快照。
- **多格式原生兼容**：Markdown、纯文本、代码直接渲染与 Diff；Word（\`.docx\`）自动解析正文参与对比与全文检索；PDF 与图片原地预览。

## 三、落地优先级
1. 三栏极简视觉界面 + 中英文实时全文检索
2. 任意两版双栏 Diff 高亮对比（支持直接对比不同 AI 的改写）
3. 本地目录实时监听防覆盖 + 一键导出原始文件`,
  });
  db.prepare('UPDATE documents SET current_version_id = ?, pinned = 1 WHERE id = ?').run(s1v3.id, s1.docId);

  // Sample 2: Literature review / research note (2 versions, marked final)
  const s2 = createDocumentWithVersion({
    title: '周度实验进展与文献精读纪要',
    category: '研究笔记',
    status: 'final',
    isSample: 1,
    aiModel: 'DeepSeek',
    prompt: '帮我把这周看的三篇文献要点整理成结构化周报草稿。',
    note: '初版要点汇总',
    createdAt: hr(52),
    fileName: '周度文献纪要_v1.md',
    contentText: `# 周度实验进展与文献精读纪要

## 本周完成
- 完成核心对比实验数据清洗，剔除 2 组异常漂移样本。
- 精读 3 篇相关综述，整理了参数敏感性分析表。

## 关键发现
- 温度梯度变化对收敛速度影响显著，需在下周补充对照测试。
- 现有基线模型在边界条件下存在约 4.2% 的系统误差。

## 下周计划
- 补跑三组不同网格密度下的敏感性验证。
- 形成完整方法学章节初稿。`,
  });

  addVersionToDocument({
    documentId: s2.docId,
    parentVersionId: s2.verId,
    aiModel: 'Gemini',
    prompt: '润色语言，使其更适合发给导师阅读，并突出下周的量化验证指标。',
    note: '导师汇报定稿版：补充量化指标与风险提示',
    createdAt: hr(18),
    fileName: '周度文献纪要_v2.md',
    contentText: `# 周度实验进展与文献精读纪要

## 一、本周核心进展
1. **实验数据核验**：完成核心对比组数据清洗与复核，识别并剔除 2 组仪器基线漂移样本，有效样本置信度提升至 98.4%。
2. **文献脉络梳理**：精读 3 篇领域近期综述，汇总了主流方法在边界条件处理上的差异对比表。

## 二、阶段性发现与误差归因
- 温度梯度步长对数值收敛速率影响显著，建议在临界区间加密采样点。
- 现有基线方案在边界条件下存在约 **4.2%** 的系统偏差，初步判断与离散近似阶数有关。

## 三、下周量化计划
- [ ] 完成 3 组不同网格密度下的独立性验证（目标将离散误差控制在 1.5% 以内）。
- [ ] 输出方法学章节完整初稿，并于周五前提交审阅。`,
  });

  // Sample 3: Quick prompt draft
  createDocumentWithVersion({
    title: '技术文档排版与术语校对 Prompt 模板',
    category: '提示词库',
    status: 'draft',
    isSample: 1,
    aiModel: 'Claude',
    prompt: '写一段用于让 AI 校对中文专业报告排版与语言一致性的标准提示词。',
    note: '日常高频复用的校对提示词初稿',
    createdAt: min(6),
    fileName: '技术文档校对Prompt_v1.md',
    contentText: `# 技术文档排版与术语校对 Prompt

请作为专业技术编辑，对以下中文报告正文进行逐段审校，严格遵循以下要求：

1. **术语统一**：全文同一物理量、设备名称与缩略语保持完全一致，列出修改对照表。
2. **逻辑与衔接**：精简冗余口语化表达，增强段落之间的因果与递进衔接。
3. **格式核查**：检查图表编号、公式符号与正文引用是否一一对应。
4. **输出方式**：先给出完整的修订后正文，再在文末附「核心修改说明（不超过 5 条）」。`,
  });

  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded_v1', '1')").run();
}
