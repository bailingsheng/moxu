import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { WorkbenchDatabase } from '../core/database.js';
import {
  changeWork,
  workIndex,
  workTask,
  sourceBytes,
  versionBytes,
  MAX_WORK_FILES,
  MAX_WORK_FILE_BYTES,
  MAX_WORK_BATCH_BYTES,
} from '../core/workflow.js';
import { writeFullBackupToFile, restoreFullBackupFromFile } from '../core/backup.js';
import { decodeUploadedFilename, parseFileBuffer } from '../core/parser.js';
import { FolderWatcherService } from '../core/watcher.js';
import { finalizeExportFileName } from '../shared/sendName.js';
import type { WorkbenchEvent, LibraryCommand } from '../shared/types.js';
import { createWebAuthManager } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SITE_DIR = path.join(ROOT_DIR, 'website');
const DATA_DIR = process.env.MOXU_DATA_DIR
  ? path.resolve(process.env.MOXU_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3456);

const auth = createWebAuthManager(
  process.env.MOXU_ACCESS_TOKEN || process.env.MOXU_PASSWORD,
  { cookieSecure: process.env.MOXU_COOKIE_SECURE || 'auto' }
);

let store = new WorkbenchDatabase(DATA_DIR);

// SSE clients
const sseClients = new Set<Response>();
function broadcast(payload: WorkbenchEvent | Record<string, unknown>): void {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

let watcherService = new FolderWatcherService(store, (evt) => broadcast(evt));

const app = express();
app.use(express.json({ limit: '25mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 35 * 1024 * 1024 },
});

const workUploadTmpDir = path.join(os.tmpdir(), 'moxu-uploads');
fs.mkdirSync(workUploadTmpDir, { recursive: true });

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(workUploadTmpDir, { recursive: true });
    cb(null, workUploadTmpDir);
  },
  filename: (_req, _file, cb) => {
    cb(null, `up_${process.pid}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.tmp`);
  },
});

const workUpload = multer({
  storage: diskStorage,
  limits: { fileSize: MAX_WORK_FILE_BYTES, files: MAX_WORK_FILES },
});

const MAX_BACKUP_UPLOAD_MB = Math.max(256, Number(process.env.MOXU_MAX_BACKUP_MB) || 1024);
const backupUpload = multer({
  storage: diskStorage,
  limits: { fileSize: MAX_BACKUP_UPLOAD_MB * 1024 * 1024, files: 1 },
});

function cleanupUploadedFiles(files: NonNullable<Request['file']>[]): void {
  for (const f of files) {
    if (f.path) {
      try {
        fs.rmSync(f.path, { force: true });
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}

function queryStr(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return String(val[0] ?? '');
  return String(val ?? '');
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

// Health check (always public for Docker / reverse-proxy probes)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, authEnabled: auth.enabled, time: new Date().toISOString() });
});

// Authentication status & cookie session endpoints
app.get('/api/auth/status', (req, res) => {
  res.json({
    enabled: auth.enabled,
    authenticated: auth.isRequestAuthenticated(req),
  });
});

app.post('/api/auth/login', (req, res) => {
  if (!auth.enabled) {
    return res.json({ ok: true, enabled: false });
  }
  const clientIp =
    String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim() ||
    req.socket?.remoteAddress ||
    'unknown';
  const limit = auth.checkRateLimit(clientIp);
  if (!limit.allowed) {
    return res
      .status(429)
      .json({ error: `尝试次数过多，请 ${limit.retryAfterSec || 60} 秒后再试` });
  }

  const candidate = String(req.body?.token ?? req.body?.password ?? '');
  if (!auth.verifySecret(candidate)) {
    auth.recordFailedAttempt(clientIp);
    return res.status(401).json({ error: '访问口令不正确' });
  }

  auth.clearFailedAttempts(clientIp);
  const sessionVal = auth.createSessionValue();
  res.setHeader('Set-Cookie', auth.buildSetCookieHeader(req, sessionVal));
  res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', auth.buildClearCookieHeader(req));
  res.json({ ok: true });
});

// Enforce access token for all remaining /api/* endpoints when MOXU_ACCESS_TOKEN is configured
app.use('/api', (req, res, next) => {
  if (!auth.enabled) return next();
  if (req.path === '/health' || req.path.startsWith('/auth/')) return next();
  if (!auth.isRequestAuthenticated(req)) {
    return res.status(401).json({ error: '请先输入访问口令登录' });
  }
  next();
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

app.get('/api/work', (_req,res) => res.json(workIndex(store.db)));
app.get('/api/work/task/:id', (req,res) => {
  try { res.json(workTask(store.db,req.params.id)); }
  catch { res.status(404).json({ error:'任务不存在' }); }
});
app.get('/api/work/version/:id', (req,res) => {
  try {
    const bytes = versionBytes(store,req.params.id);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/octet-stream');
    res.send(Buffer.from(bytes));
  } catch { res.status(404).json({ error:'版本不可用' }); }
});
app.get('/api/work/source/:id', (req,res) => {
  try {
    const bytes = sourceBytes(store,req.params.id);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/octet-stream');
    res.send(Buffer.from(bytes));
  } catch { res.status(404).json({ error:'原始资料已移除' }); }
});
app.post('/api/work',workUpload.array('sources',MAX_WORK_FILES),async (req,res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  try {
    const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
    if (totalSize > MAX_WORK_BATCH_BYTES) {
      return res.status(413).json({ error: '单次上传附件总大小不能超过 128 MB' });
    }
    const request = typeof req.body?.request === 'string' ? JSON.parse(req.body.request) : req.body;
    const loaded = files.map((f) => ({
      name: decodeUploadedFilename(f.originalname),
      bytes: f.path ? fs.readFileSync(f.path) : (f.buffer || Buffer.alloc(0)),
    }));
    const task = await changeWork(store,request,loaded);
    broadcast({ type:'work_updated', documentId: task?.docId || undefined });
    res.json(task);
  } catch (err) {
    res.status(400).json({ error:errorMessage(err,'保存任务失败') });
  } finally {
    cleanupUploadedFiles(files);
  }
});

// Full snapshot backup & restore (streamed via temp disk file to avoid double RAM buffering)
app.get('/api/backup', async (_req, res) => {
  const tmpFile = path.join(workUploadTmpDir, `bak_${process.pid}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.zip`);
  try {
    const out = await writeFullBackupToFile(store, tmpFile);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', String(out.size));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="Moxu_Backup_${stamp}.moxu-backup.zip"`);
    const stream = fs.createReadStream(tmpFile);
    const cleanup = () => {
      try { fs.rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
    };
    res.on('close', cleanup);
    stream.on('error', () => {
      cleanup();
      if (!res.headersSent) res.status(500).json({ error: '读取备份流失败' });
      else res.end();
    });
    stream.pipe(res);
  } catch (err) {
    try { fs.rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
    res.status(400).json({ error: errorMessage(err, '创建完整备份失败') });
  }
});

app.post('/api/backup/restore', backupUpload.single('backup'), async (req, res) => {
  const uploaded = req.file;
  try {
    if (!uploaded || !uploaded.path) {
      return res.status(400).json({ error: '请上传 .moxu-backup.zip 备份文件' });
    }
    const result = await restoreFullBackupFromFile(DATA_DIR, uploaded.path, {
      getLiveStore: () => store,
      beforeSwap: () => {
        watcherService.closeAll();
        if (store.db.isOpen) store.close();
      },
      reopen: () => {
        const nextStore = new WorkbenchDatabase(DATA_DIR);
        let nextWatcher: FolderWatcherService | null = null;
        try {
          nextWatcher = new FolderWatcherService(nextStore, (evt) => broadcast(evt));
          nextWatcher.initAll();
          store = nextStore;
          watcherService = nextWatcher;
          return store;
        } catch (err) {
          try {
            nextWatcher?.closeAll();
          } catch {
            // ignore
          }
          if (nextStore.db.isOpen) {
            try {
              nextStore.close();
            } catch {
              // ignore
            }
          }
          throw err;
        }
      },
    });
    broadcast({ type: 'backup_restored' });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: errorMessage(err, '恢复备份失败') });
  } finally {
    if (uploaded) cleanupUploadedFiles([uploaded]);
  }
});

// Facets & stats
app.get('/api/library', (_req, res) => {
  res.json(store.getLibrary());
});

app.post('/api/library', (req, res) => {
  try {
    const cmd = req.body as LibraryCommand;
    const result = store.changeLibrary(cmd);
    broadcast({ type: 'library_updated' });
    if (cmd?.type === 'save' || cmd?.type === 'delete') {
      broadcast({ type: 'work_updated' });
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: errorMessage(err, '更新资料集失败') });
  }
});

app.get('/api/facets', (_req, res) => {
  res.json(store.getFacets());
});

// Document list
app.get('/api/documents', (req, res) => {
  const starredOnly = queryStr(req.query.starredOnly);
  const pinnedOnly = queryStr(req.query.pinnedOnly);
  res.json({
    documents: store.listDocuments({
      q: queryStr(req.query.q),
      aiModel: queryStr(req.query.aiModel),
      status: queryStr(req.query.status),
      category: queryStr(req.query.category),
      starredOnly: starredOnly === '1' || starredOnly === 'true',
      pinnedOnly: pinnedOnly === '1' || pinnedOnly === 'true',
    }),
  });
});

// Chronological timeline across all versions
app.get('/api/timeline', (req, res) => {
  const starredOnly = queryStr(req.query.starredOnly);
  const pinnedOnly = queryStr(req.query.pinnedOnly);
  const limitRaw = Number(queryStr(req.query.limit) || '200');
  res.json({
    items: store.listTimeline({
      q: queryStr(req.query.q),
      aiModel: queryStr(req.query.aiModel),
      status: queryStr(req.query.status),
      category: queryStr(req.query.category),
      starredOnly: starredOnly === '1' || starredOnly === 'true',
      pinnedOnly: pinnedOnly === '1' || pinnedOnly === 'true',
      limit: Math.min(Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 200, 500),
    }),
  });
});

// Document detail + full version tree
app.get('/api/documents/:id', (req, res) => {
  const doc = store.getDocumentWithVersions(req.params.id);
  if (!doc) return res.status(404).json({ error: '文档不存在' });
  res.json(doc);
});

// Create new document + v1 (supports JSON text or multipart file upload)
app.post('/api/documents', upload.single('file'), async (req, res) => {
  try {
    const body = req.body || {};
    let title = String(body.title || '').trim();
    const category = String(body.category || '默认').trim() || '默认';
    const rawStatus = String(body.status || '');
    const status = rawStatus === 'final' ? 'final' : 'iterating';
    const aiModel = String(body.aiModel || '未指定').trim() || '未指定';
    const prompt = String(body.prompt || '');
    const note = String(body.note || '');

    let payload: { docId: string; verId: string };
    if (req.file) {
      const fileName = decodeUploadedFilename(req.file.originalname);
      if (!title) {
        title = path.basename(fileName, path.extname(fileName)) || fileName;
      }
      const fileBuf = req.file.buffer || (req.file.path ? fs.readFileSync(req.file.path) : Buffer.alloc(0));
      const parsed = await parseFileBuffer(fileBuf, fileName);
      payload = store.createDocumentWithVersion({
        collectionId: body.collectionId ? String(body.collectionId) : undefined,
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
        fileBuffer: fileBuf,
        isBinary: parsed.isBinary,
      });
    } else {
      const contentText = String(body.contentText || '');
      const fileExt = String(body.fileExt || '.md');
      if (!title) {
        const firstLine = contentText.split(/\r?\n/).find((l) => l.trim()) || '未命名文档';
        title = firstLine.replace(/^#+\s*/, '').slice(0, 48).trim() || '未命名文档';
      }
      payload = store.createDocumentWithVersion({
        collectionId: body.collectionId ? String(body.collectionId) : undefined,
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

    const doc = store.getDocumentWithVersions(payload.docId);
    broadcast({ type: 'document_created', documentId: payload.docId, versionId: payload.verId });
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: errorMessage(err, '创建失败') });
  }
});

// Update document metadata (title, category, status, starred, pinned, current_version_id)
app.patch('/api/documents/:id', (req, res) => {
  try {
    const updated = store.updateDocument(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: '文档不存在' });
    broadcast({ type: 'document_updated', documentId: req.params.id });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: errorMessage(err, '更新失败') });
  }
});

// Soft-delete document into Recycle Bin
app.delete('/api/documents/:id', (req, res) => {
  const ok = store.deleteDocument(req.params.id);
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
    const setAsCurrent =
      body.setAsCurrent === undefined
        ? true
        : !(body.setAsCurrent === 'false' || body.setAsCurrent === false);

    let ver;
    if (req.file) {
      const fileName = decodeUploadedFilename(req.file.originalname);
      const fileBuf = req.file.buffer || (req.file.path ? fs.readFileSync(req.file.path) : Buffer.alloc(0));
      const parsed = await parseFileBuffer(fileBuf, fileName);
      ver = store.addVersionToDocument({
        collectionId: body.collectionId ? String(body.collectionId) : undefined,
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
        fileBuffer: fileBuf,
        isBinary: parsed.isBinary,
        setAsCurrent,
      });
    } else {
      const contentText = String(body.contentText || '');
      const fileExt = String(body.fileExt || '.md');
      ver = store.addVersionToDocument({
        collectionId: body.collectionId ? String(body.collectionId) : undefined,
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
    res.status(400).json({ error: errorMessage(err, '新增版本失败') });
  }
});

// Version detail
app.get('/api/versions/:id', (req, res) => {
  const ver = store.getVersionById(req.params.id);
  if (!ver) return res.status(404).json({ error: '版本不存在' });
  res.json(ver);
});

// Update version metadata
app.patch('/api/versions/:id', (req, res) => {
  const updated = store.updateVersionMeta(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: '版本不存在' });
  broadcast({ type: 'version_updated', documentId: updated.document_id, versionId: updated.id });
  res.json(updated);
});

// Soft-delete version into Recycle Bin
app.delete('/api/versions/:id', (req, res) => {
  const result = store.deleteVersion(req.params.id);
  if (!result.deleted) return res.status(404).json({ error: '版本不存在' });
  broadcast({ type: 'version_deleted', documentId: result.documentId });
  res.json(result);
});

// Raw blob preview / download
app.get('/api/versions/:id/raw', (req, res) => {
  const ver = store.getVersionById(req.params.id);
  if (!ver) return res.status(404).json({ error: '版本不存在' });
  const buf = store.readBlob(ver.blob_hash);
  if (!buf) return res.status(404).json({ error: '原始快照文件丢失' });

  const ext = ver.file_ext || '.md';
  const customRaw = queryStr(req.query.filename).trim();
  const defaultName = ver.file_name || `${ver.document_title}_${ver.version_label}${ext}`;
  const fileName = customRaw ? finalizeExportFileName(customRaw, ext, ver.document_title) : defaultName;
  const encodedName = encodeURIComponent(fileName);
  res.setHeader('Content-Type', ver.mime_type || 'application/octet-stream');
  const dl = queryStr(req.query.download);
  if (dl === '1' || dl === 'true') {
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
  } else {
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
  }
  res.send(buf);
});

// Attached PDF deliverable preview / download
app.get('/api/versions/:id/pdf', (req, res) => {
  const ver = store.getVersionById(req.params.id);
  if (!ver || !ver.pdf_blob_hash) return res.status(404).json({ error: '该版本尚未生成 PDF' });
  const buf = store.readBlob(ver.pdf_blob_hash);
  if (!buf) return res.status(404).json({ error: 'PDF 快照文件丢失' });

  const baseName = ver.file_name
    ? path.basename(ver.file_name, path.extname(ver.file_name))
    : ver.document_title || 'document';
  const customRaw = queryStr(req.query.filename).trim();
  const pdfName = customRaw
    ? finalizeExportFileName(customRaw, '.pdf', ver.document_title)
    : `${baseName}_${ver.version_label}.pdf`;
  const encodedName = encodeURIComponent(pdfName);
  res.setHeader('Content-Type', 'application/pdf');
  const dl = queryStr(req.query.download);
  if (dl === '1' || dl === 'true') {
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
  } else {
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
  }
  res.send(buf);
});

// Clear initial sample documents
app.post('/api/samples/clear', (_req, res) => {
  const removed = store.clearSampleDocuments();
  broadcast({ type: 'samples_cleared', removed });
  res.json({ removed });
});

// Recycle Bin / Trash endpoints
app.get('/api/trash', (_req, res) => {
  res.json({ items: store.listTrash() });
});

app.post('/api/trash/documents/:id/restore', (req, res) => {
  const restored = store.restoreDocument(req.params.id);
  if (!restored) return res.status(404).json({ error: '回收站中未找到该文档' });
  broadcast({ type: 'document_updated', documentId: restored.id });
  res.json(restored);
});

app.post('/api/trash/versions/:id/restore', (req, res) => {
  const restored = store.restoreVersion(req.params.id);
  if (!restored) return res.status(404).json({ error: '回收站中未找到该版本' });
  broadcast({ type: 'version_updated', documentId: restored.document_id, versionId: restored.id });
  res.json(restored);
});

app.delete('/api/trash/documents/:id', (req, res) => {
  const ok = store.permanentlyDeleteDocument(req.params.id);
  if (!ok) return res.status(404).json({ error: '文档不存在' });
  res.json({ deleted: true });
});

app.delete('/api/trash/versions/:id', (req, res) => {
  const ok = store.permanentlyDeleteVersion(req.params.id);
  if (!ok) return res.status(404).json({ error: '版本不存在' });
  res.json({ deleted: true });
});

app.delete('/api/trash', (_req, res) => {
  const removed = store.emptyTrash();
  res.json({ removed });
});

// Watched folders endpoints
app.get('/api/watchers', (_req, res) => {
  res.json({ watchers: watcherService.listWatchers() });
});

app.post('/api/watchers', (req, res) => {
  try {
    const row = watcherService.addWatcher({
      folderPath: String(req.body?.folderPath || ''),
      aiModelDefault: req.body?.aiModelDefault ? String(req.body.aiModelDefault) : undefined,
      categoryDefault: req.body?.categoryDefault ? String(req.body.categoryDefault) : undefined,
    });
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ error: errorMessage(err, '添加监听目录失败') });
  }
});

app.patch('/api/watchers/:id', (req, res) => {
  const updated = watcherService.toggleWatcher(req.params.id, Boolean(req.body?.enabled));
  if (!updated) return res.status(404).json({ error: '监听目录不存在' });
  res.json(updated);
});

app.delete('/api/watchers/:id', (req, res) => {
  const ok = watcherService.removeWatcher(req.params.id);
  if (!ok) return res.status(404).json({ error: '监听目录不存在' });
  res.json({ deleted: true });
});

app.post('/api/watchers/:id/scan', async (req, res) => {
  try {
    const result = await watcherService.scanWatcherFolder(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: errorMessage(err, '扫描目录失败') });
  }
});

// JSON error handler for Multer / API payload errors
app.use((err: unknown, req: Request, res: Response, next: (e?: unknown) => void) => {
  if (!req.path.startsWith('/api/')) return next(err);
  const code = (err as { code?: string })?.code;
  if (code === 'LIMIT_FILE_SIZE') {
    if (req.path === '/api/backup/restore') {
      return res.status(413).json({
        error: `备份包超过 Web 上传上限（${MAX_BACKUP_UPLOAD_MB} MB）。可调高环境变量 MOXU_MAX_BACKUP_MB，或在桌面客户端直接本地选择恢复。`,
      });
    }
    return res.status(413).json({ error: '单个文件体积超过允许上限' });
  }
  if (code === 'LIMIT_FILE_COUNT') {
    return res.status(413).json({ error: '单次上传文件数量超过上限（最多 32 个）' });
  }
  return res.status(400).json({ error: errorMessage(err, '请求处理失败') });
});

// Serve static product website at /site if present
if (fs.existsSync(SITE_DIR)) {
  app.use('/site', express.static(SITE_DIR));
}

// Serve built frontend in production
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/site')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

// Initialize sample data, parser upgrades & watchers
store.seedInitialSamplesIfNeeded();
store.reparseStoredOfficeVersionsIfNeeded(parseFileBuffer).catch((err) => {
  console.warn('[WebServer] office reparse skipped:', err);
});
setImmediate(() => {
  store.cleanupUnreferencedBlobs({ minAgeMs: 60_000 });
});
watcherService.initAll();

const server = app.listen(PORT, HOST, () => {
  const authNote = auth.enabled ? ' [访问口令已启用]' : '';
  console.log(`\n  ✦ 墨序 (Moxu) 已启动: http://${HOST}:${PORT}${authNote}\n`);
});

function shutdown(): void {
  watcherService.closeAll();
  for (const res of sseClients) res.end();
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
