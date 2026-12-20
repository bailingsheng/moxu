import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import {
  seedInitialSamplesIfNeeded,
  listDocuments,
  listTimeline,
  getDocumentWithVersions,
  createDocumentWithVersion,
  addVersionToDocument,
  getVersionById,
  updateDocument,
  updateVersionMeta,
  deleteVersion,
  deleteDocument,
  listTrash,
  restoreDocument,
  restoreVersion,
  permanentlyDeleteDocument,
  permanentlyDeleteVersion,
  emptyTrash,
  clearSampleDocuments,
  getFacets,
  readBlob,
} from './db.js';
import { decodeUploadedFilename, parseFileBuffer } from './parser.js';
import {
  setWatcherBroadcaster,
  initAllWatchers,
  listWatchers,
  addWatcher,
  toggleWatcher,
  removeWatcher,
  scanWatcherFolder,
  closeAllWatchers,
} from './watcher.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 3456);

const app = express();
app.use(express.json({ limit: '25mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 35 * 1024 * 1024 },
});

// SSE clients
const sseClients = new Set();
function broadcast(payload) {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}
setWatcherBroadcaster(broadcast);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Live SSE stream
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

// Facets & stats
app.get('/api/facets', (_req, res) => {
  res.json(getFacets());
});

// Document list
app.get('/api/documents', (req, res) => {
  const { q = '', aiModel = '', status = '', category = '', pinnedOnly = '' } = req.query;
  res.json({
    documents: listDocuments({
      q: String(q),
      aiModel: String(aiModel),
      status: String(status),
      category: String(category),
      pinnedOnly: pinnedOnly === '1' || pinnedOnly === 'true',
    }),
  });
});

// Chronological timeline across all versions
app.get('/api/timeline', (req, res) => {
  const { q = '', aiModel = '', status = '', category = '', pinnedOnly = '', limit = '200' } = req.query;
  res.json({
    items: listTimeline({
      q: String(q),
      aiModel: String(aiModel),
      status: String(status),
      category: String(category),
      pinnedOnly: pinnedOnly === '1' || pinnedOnly === 'true',
      limit: Math.min(Number(limit) || 200, 500),
    }),
  });
});

// Document detail + full version tree
app.get('/api/documents/:id', (req, res) => {
  const doc = getDocumentWithVersions(req.params.id);
  if (!doc) return res.status(404).json({ error: '文档不存在' });
  res.json(doc);
});

// Create new document + v1 (supports JSON text or multipart file upload)
app.post('/api/documents', upload.single('file'), async (req, res) => {
  try {
    const body = req.body || {};
    let title = String(body.title || '').trim();
    const category = String(body.category || '默认').trim() || '默认';
    const status = ['draft', 'iterating', 'final'].includes(body.status) ? body.status : 'draft';
    const aiModel = String(body.aiModel || '未指定').trim() || '未指定';
    const prompt = String(body.prompt || '');
    const note = String(body.note || '');

    let payload;
    if (req.file) {
      const fileName = decodeUploadedFilename(req.file.originalname);
      if (!title) {
        title = path.basename(fileName, path.extname(fileName)) || fileName;
      }
      const parsed = await parseFileBuffer(req.file.buffer, fileName);
      payload = createDocumentWithVersion({
        title,
        category,
        status,
        aiModel,
        prompt,
        note,
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: req.file.buffer,
        isBinary: parsed.isBinary,
      });
    } else {
      const contentText = String(body.contentText || '');
      const fileExt = String(body.fileExt || '.md');
      if (!title) {
        const firstLine = contentText.split(/\r?\n/).find((l) => l.trim()) || '未命名草稿';
        title = firstLine.replace(/^#+\s*/, '').slice(0, 48).trim() || '未命名草稿';
      }
      payload = createDocumentWithVersion({
        title,
        category,
        status,
        aiModel,
        prompt,
        note,
        contentText,
        fileExt,
      });
    }

    const doc = getDocumentWithVersions(payload.docId);
    broadcast({ type: 'document_created', documentId: payload.docId, versionId: payload.verId });
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message || '创建失败' });
  }
});

// Update document metadata (title, category, status, pinned, current_version_id)
app.patch('/api/documents/:id', (req, res) => {
  const updated = updateDocument(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: '文档不存在' });
  broadcast({ type: 'document_updated', documentId: req.params.id });
  res.json(updated);
});

// Delete document
app.delete('/api/documents/:id', (req, res) => {
  const ok = deleteDocument(req.params.id);
  if (!ok) return res.status(404).json({ error: '文档不存在' });
  broadcast({ type: 'document_deleted', documentId: req.params.id });
  res.json({ deleted: true });
});

// Add new version to existing document (supports JSON text or multipart file upload)
app.post('/api/documents/:id/versions', upload.single('file'), async (req, res) => {
  try {
    const body = req.body || {};
    const parentVersionId = body.parentVersionId ? String(body.parentVersionId) : null;
    const aiModel = String(body.aiModel || '未指定').trim() || '未指定';
    const prompt = String(body.prompt || '');
    const note = String(body.note || '');
    const setAsCurrent = body.setAsCurrent === undefined ? true : !(body.setAsCurrent === 'false' || body.setAsCurrent === false);

    let ver;
    if (req.file) {
      const fileName = decodeUploadedFilename(req.file.originalname);
      const parsed = await parseFileBuffer(req.file.buffer, fileName);
      ver = addVersionToDocument({
        documentId: req.params.id,
        parentVersionId,
        aiModel,
        prompt,
        note,
        contentText: parsed.contentText,
        renderedHtml: parsed.renderedHtml,
        fileName,
        fileExt: parsed.fileExt,
        mimeType: parsed.mimeType,
        fileBuffer: req.file.buffer,
        isBinary: parsed.isBinary,
        setAsCurrent,
      });
    } else {
      const contentText = String(body.contentText || '');
      const fileExt = String(body.fileExt || '.md');
      ver = addVersionToDocument({
        documentId: req.params.id,
        parentVersionId,
        aiModel,
        prompt,
        note,
        contentText,
        fileExt,
        setAsCurrent,
      });
    }

    broadcast({ type: 'version_created', documentId: req.params.id, versionId: ver.id });
    res.status(201).json(ver);
  } catch (err) {
    res.status(400).json({ error: err.message || '新增版本失败' });
  }
});

// Version detail
app.get('/api/versions/:id', (req, res) => {
  const ver = getVersionById(req.params.id);
  if (!ver) return res.status(404).json({ error: '版本不存在' });
  res.json(ver);
});

// Update version metadata
app.patch('/api/versions/:id', (req, res) => {
  const updated = updateVersionMeta(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: '版本不存在' });
  broadcast({ type: 'version_updated', documentId: updated.document_id, versionId: updated.id });
  res.json(updated);
});

// Delete version
app.delete('/api/versions/:id', (req, res) => {
  const result = deleteVersion(req.params.id);
  if (!result.deleted) return res.status(404).json({ error: '版本不存在' });
  broadcast({ type: 'version_deleted', ...result });
  res.json(result);
});

// Raw blob preview / download
app.get('/api/versions/:id/raw', (req, res) => {
  const ver = getVersionById(req.params.id);
  if (!ver) return res.status(404).json({ error: '版本不存在' });
  const buf = readBlob(ver.blob_hash);
  if (!buf) return res.status(404).json({ error: '原始快照文件丢失' });

  const ext = ver.file_ext || '.md';
  const customRaw = typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
  let fileName = ver.file_name || `${ver.document_title}_${ver.version_label}${ext}`;
  if (customRaw) {
    const safeStem = customRaw
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, 140);
    if (safeStem) {
      fileName = safeStem.toLowerCase().endsWith(ext.toLowerCase()) ? safeStem : `${safeStem}${ext}`;
    }
  }
  const encodedName = encodeURIComponent(fileName);
  res.setHeader('Content-Type', ver.mime_type || 'application/octet-stream');
  if (req.query.download === '1' || req.query.download === 'true') {
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
  } else {
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
  }
  res.send(buf);
});

// Attached PDF deliverable preview / download
app.get('/api/versions/:id/pdf', (req, res) => {
  const ver = getVersionById(req.params.id);
  if (!ver || !ver.pdf_blob_hash) return res.status(404).json({ error: '该版本尚未生成 PDF' });
  const buf = readBlob(ver.pdf_blob_hash);
  if (!buf) return res.status(404).json({ error: 'PDF 快照文件丢失' });

  const baseName = ver.file_name
    ? path.basename(ver.file_name, path.extname(ver.file_name))
    : ver.document_title || 'document';
  const customRaw = typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
  let pdfName = `${baseName}_${ver.version_label}.pdf`;
  if (customRaw) {
    const safeStem = customRaw
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, 140);
    if (safeStem) {
      pdfName = safeStem.toLowerCase().endsWith('.pdf') ? safeStem : `${safeStem}.pdf`;
    }
  }
  const encodedName = encodeURIComponent(pdfName);
  res.setHeader('Content-Type', 'application/pdf');
  if (req.query.download === '1' || req.query.download === 'true') {
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
  } else {
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
  }
  res.send(buf);
});

// Clear initial sample documents
app.post('/api/samples/clear', (_req, res) => {
  const removed = clearSampleDocuments();
  broadcast({ type: 'samples_cleared', removed });
  res.json({ removed });
});

// Recycle Bin / Trash endpoints
app.get('/api/trash', (_req, res) => {
  res.json({ items: listTrash() });
});

app.post('/api/trash/documents/:id/restore', (req, res) => {
  const restored = restoreDocument(req.params.id);
  if (!restored) return res.status(404).json({ error: '回收站中未找到该文档' });
  broadcast({ type: 'document_updated', documentId: restored.id });
  res.json(restored);
});

app.post('/api/trash/versions/:id/restore', (req, res) => {
  const restored = restoreVersion(req.params.id);
  if (!restored) return res.status(404).json({ error: '回收站中未找到该版本' });
  broadcast({ type: 'version_updated', documentId: restored.document_id, versionId: restored.id });
  res.json(restored);
});

app.delete('/api/trash/documents/:id', (req, res) => {
  const ok = permanentlyDeleteDocument(req.params.id);
  if (!ok) return res.status(404).json({ error: '文档不存在' });
  res.json({ deleted: true });
});

app.delete('/api/trash/versions/:id', (req, res) => {
  const ok = permanentlyDeleteVersion(req.params.id);
  if (!ok) return res.status(404).json({ error: '版本不存在' });
  res.json({ deleted: true });
});

app.delete('/api/trash', (_req, res) => {
  const removed = emptyTrash();
  res.json({ removed });
});

// Watched folders endpoints
app.get('/api/watchers', (_req, res) => {
  res.json({ watchers: listWatchers() });
});

app.post('/api/watchers', (req, res) => {
  try {
    const row = addWatcher({
      folderPath: req.body?.folderPath,
      aiModelDefault: req.body?.aiModelDefault,
      categoryDefault: req.body?.categoryDefault,
    });
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/watchers/:id', (req, res) => {
  const updated = toggleWatcher(req.params.id, Boolean(req.body?.enabled));
  if (!updated) return res.status(404).json({ error: '监听目录不存在' });
  res.json(updated);
});

app.delete('/api/watchers/:id', (req, res) => {
  const ok = removeWatcher(req.params.id);
  if (!ok) return res.status(404).json({ error: '监听目录不存在' });
  res.json({ deleted: true });
});

app.post('/api/watchers/:id/scan', async (req, res) => {
  try {
    const result = await scanWatcherFolder(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Serve built frontend in production
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

// Initialize sample data & watchers
seedInitialSamplesIfNeeded();
initAllWatchers();

const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  ✦ 墨序 (Moxu) 已启动: http://127.0.0.1:${PORT}\n`);
});

process.on('SIGINT', () => {
  closeAllWatchers();
  server.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  closeAllWatchers();
  server.close(() => process.exit(0));
});
