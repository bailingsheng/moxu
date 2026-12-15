import fs from 'node:fs';
import path from 'node:path';
import chokidar from 'chokidar';
import {
  db,
  newId,
  findDocumentBySourcePath,
  getLatestVersionForDocument,
  createDocumentWithVersion,
  addVersionToDocument,
} from './db.js';
import { SUPPORTED_WATCH_EXTS, parseFileBuffer } from './parser.js';

const activeWatchers = new Map(); // watcherId -> chokidar instance
const debounceTimers = new Map(); // normalizedPath -> timeoutId
let eventBroadcaster = () => {};

export function setWatcherBroadcaster(fn) {
  eventBroadcaster = fn;
}

function isIgnoredFile(filePath) {
  const base = path.basename(filePath);
  if (!base || base.startsWith('.') || base.startsWith('~$') || base.endsWith('.tmp') || base.endsWith('.crdownload') || base.endsWith('.part')) {
    return true;
  }
  const lower = filePath.toLowerCase();
  if (lower.includes(`${path.sep}node_modules${path.sep}`) || lower.includes(`${path.sep}.git${path.sep}`)) {
    return true;
  }
  const ext = path.extname(base).toLowerCase();
  return !SUPPORTED_WATCH_EXTS.has(ext);
}

async function ingestFilePath(filePath, watcherRow, isInitialScan = false) {
  try {
    if (isIgnoredFile(filePath)) return null;
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > 35 * 1024 * 1024) return null;

    const normalizedPath = path.resolve(filePath);
    const buffer = fs.readFileSync(normalizedPath);
    const fileName = path.basename(normalizedPath);
    const parsed = await parseFileBuffer(buffer, fileName);

    const existingDoc = findDocumentBySourcePath(normalizedPath);
    const now = new Date().toISOString();

    if (existingDoc) {
      const latest = getLatestVersionForDocument(existingDoc.id);
      if (latest && latest.blob_hash === parsed.blobHash) {
        return null; // Identical content, skip duplicate snapshot
      }
      const ver = addVersionToDocument({
        documentId: existingDoc.id,
        parentVersionId: latest ? latest.id : null,
        aiModel: watcherRow.ai_model_default || '本地自动捕获',
        note: isInitialScan ? '首次扫描同步' : '自动监听到文件更新并留存快照',
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: buffer,
        isBinary: parsed.isBinary,
        setAsCurrent: true,
      });
      db.prepare('UPDATE watched_folders SET last_event_at = ? WHERE id = ?').run(now, watcherRow.id);
      eventBroadcaster({
        type: 'version_created',
        documentId: existingDoc.id,
        versionId: ver.id,
        title: existingDoc.title,
        versionLabel: ver.version_label,
        source: 'watcher',
      });
      return { action: 'version_added', documentId: existingDoc.id, versionId: ver.id };
    } else {
      const title = path.basename(fileName, path.extname(fileName)) || fileName;
      const { docId, verId } = createDocumentWithVersion({
        title,
        category: watcherRow.category_default || '自动收录',
        status: 'draft',
        sourcePath: normalizedPath,
        aiModel: watcherRow.ai_model_default || '本地自动捕获',
        note: isInitialScan ? `从监听目录导入：${path.basename(watcherRow.folder_path)}` : `自动捕获自：${path.basename(watcherRow.folder_path)}`,
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: buffer,
        isBinary: parsed.isBinary,
      });
      db.prepare('UPDATE watched_folders SET last_event_at = ? WHERE id = ?').run(now, watcherRow.id);
      eventBroadcaster({
        type: 'version_created',
        documentId: docId,
        versionId: verId,
        title,
        versionLabel: 'v1',
        source: 'watcher',
      });
      return { action: 'document_created', documentId: docId, versionId: verId };
    }
  } catch (err) {
    console.error('[Watcher] ingest error:', filePath, err.message);
    return null;
  }
}

function scheduleIngest(filePath, watcherRow) {
  if (isIgnoredFile(filePath)) return;
  const key = path.resolve(filePath);
  if (debounceTimers.has(key)) {
    clearTimeout(debounceTimers.get(key));
  }
  const timer = setTimeout(() => {
    debounceTimers.delete(key);
    ingestFilePath(key, watcherRow, false);
  }, 1100);
  debounceTimers.set(key, timer);
}

export function startWatcherForRow(row) {
  stopWatcherById(row.id);
  if (!row.enabled) return;
  if (!fs.existsSync(row.folder_path)) {
    console.warn('[Watcher] Folder does not exist:', row.folder_path);
    return;
  }

  const watcher = chokidar.watch(row.folder_path, {
    ignoreInitial: true,
    persistent: true,
    depth: 5,
    awaitWriteFinish: {
      stabilityThreshold: 500,
      pollInterval: 150,
    },
    ignored: (p) => {
      const base = path.basename(p);
      return base === 'node_modules' || base === '.git' || base.startsWith('~$') || base.startsWith('.');
    },
  });

  watcher.on('add', (p) => scheduleIngest(p, row));
  watcher.on('change', (p) => scheduleIngest(p, row));
  watcher.on('error', (err) => console.error('[Watcher] error:', err.message));

  activeWatchers.set(row.id, watcher);
}

export function stopWatcherById(id) {
  const existing = activeWatchers.get(id);
  if (existing) {
    existing.close().catch(() => {});
    activeWatchers.delete(id);
  }
}

export function initAllWatchers() {
  const rows = db.prepare('SELECT * FROM watched_folders WHERE enabled = 1').all();
  for (const row of rows) {
    startWatcherForRow(row);
  }
}

export function listWatchers() {
  const rows = db.prepare('SELECT * FROM watched_folders ORDER BY created_at DESC').all();
  return rows.map((r) => ({
    ...r,
    exists: fs.existsSync(r.folder_path),
    active: activeWatchers.has(r.id),
  }));
}

export function addWatcher({ folderPath, aiModelDefault = '本地自动捕获', categoryDefault = '自动收录' }) {
  const resolved = path.resolve(String(folderPath || '').trim());
  if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('请输入有效的本地文件夹路径');
  }

  const existing = db.prepare('SELECT * FROM watched_folders WHERE folder_path = ?').get(resolved);
  if (existing) {
    throw new Error('该文件夹已在监听列表中');
  }

  const id = newId('watch_');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO watched_folders (id, folder_path, ai_model_default, category_default, enabled, created_at)
    VALUES (?, ?, ?, ?, 1, ?)
  `).run(id, resolved, aiModelDefault.trim() || '本地自动捕获', categoryDefault.trim() || '自动收录', now);

  const row = db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id);
  startWatcherForRow(row);
  eventBroadcaster({ type: 'watcher_updated' });
  return { ...row, exists: true, active: activeWatchers.has(id) };
}

export function toggleWatcher(id, enabled) {
  const row = db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id);
  if (!row) return null;
  db.prepare('UPDATE watched_folders SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
  const updated = db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id);
  if (updated.enabled) {
    startWatcherForRow(updated);
  } else {
    stopWatcherById(id);
  }
  eventBroadcaster({ type: 'watcher_updated' });
  return { ...updated, exists: fs.existsSync(updated.folder_path), active: activeWatchers.has(id) };
}

export function removeWatcher(id) {
  stopWatcherById(id);
  const info = db.prepare('DELETE FROM watched_folders WHERE id = ?').run(id);
  eventBroadcaster({ type: 'watcher_updated' });
  return info.changes > 0;
}

export async function scanWatcherFolder(id) {
  const row = db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id);
  if (!row) throw new Error('监听配置不存在');
  if (!fs.existsSync(row.folder_path)) throw new Error('该本地文件夹不存在');

  const foundFiles = [];
  function walk(dir, depth = 0) {
    if (depth > 4) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.startsWith('~$') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && !isIgnoredFile(full)) {
        foundFiles.push(full);
      }
    }
  }

  walk(row.folder_path, 0);
  let imported = 0;
  let updated = 0;
  for (const f of foundFiles.slice(0, 120)) {
    const res = await ingestFilePath(f, row, true);
    if (res?.action === 'document_created') imported++;
    if (res?.action === 'version_added') updated++;
  }
  return { scanned: foundFiles.length, imported, updated };
}

export function closeAllWatchers() {
  for (const id of Array.from(activeWatchers.keys())) {
    stopWatcherById(id);
  }
}
