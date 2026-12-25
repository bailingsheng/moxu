import fs from 'node:fs';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import type { WatcherFolder, WatcherScanResult, WorkbenchEvent } from '../shared/types.js';
import { WorkbenchDatabase, newId, sanitizeFileName } from './database.js';
import { SUPPORTED_WATCH_EXTS, parseFileBuffer } from './parser.js';
import { normalizeFileNameForGrouping } from '../shared/grouping.js';

export const INITIAL_SCAN_BATCH_LIMIT = 200;
const MAX_WATCH_FILE_BYTES = 35 * 1024 * 1024;
const MAX_WATCH_DEPTH = 5;

interface WatcherRow {
  id: string;
  folder_path: string;
  ai_model_default: string;
  category_default: string;
  enabled: number;
  created_at: string;
  last_event_at: string | null;
}

interface LiveEditSession {
  watcher: FSWatcher;
  documentId: string;
  lastVersionId: string;
  lastHash: string;
  targetFilePath: string;
  fileName: string;
}

interface ActiveWatcherEntry {
  watcher: FSWatcher;
  token: number;
  identity: string | null;
  ready: boolean;
  notifyRebound: boolean;
}

interface WatcherPendingSource {
  watcherId: string;
  watcherRow: WatcherRow;
  token: number;
  identity: string | null;
}

interface WatcherPendingJob {
  key: string;
  watcherId: string;
  sources: Map<string, WatcherPendingSource>;
}

interface WatcherIngestGuard {
  watcherId: string;
  token: number;
  identity: string | null;
}

export class FolderWatcherService {
  private readonly store: WorkbenchDatabase;
  private readonly broadcast: (evt: WorkbenchEvent) => void;
  private readonly activeWatchers = new Map<string, ActiveWatcherEntry>();
  private readonly debounceTimers = new Map<string, NodeJS.Timeout>();
  private readonly pendingWatcherJobs = new Map<string, WatcherPendingJob>();
  private readonly needsSyncWatchers = new Set<string>();
  private readonly liveEdits = new Map<string, LiveEditSession>(); // documentId -> session
  private nextWatcherToken = 1;
  private syncWatcher: FSWatcher | null = null;
  private inboxWatcher: FSWatcher | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closed = false;
  public readonly inboxDir: string;

  constructor(store: WorkbenchDatabase, broadcast: (evt: WorkbenchEvent) => void = () => {}) {
    this.store = store;
    this.broadcast = broadcast;
    this.inboxDir = path.join(store.dataDir, 'inbox');
  }

  private isIgnoredFile(filePath: string): boolean {
    const base = path.basename(filePath);
    if (
      !base ||
      base.startsWith('.') ||
      base.startsWith('~$') ||
      base.endsWith('.tmp') ||
      base.endsWith('.crdownload') ||
      base.endsWith('.part')
    ) {
      return true;
    }
    const lower = filePath.toLowerCase();
    if (lower.includes(`${path.sep}node_modules${path.sep}`) || lower.includes(`${path.sep}.git${path.sep}`)) {
      return true;
    }
    const ext = path.extname(base).toLowerCase();
    return !SUPPORTED_WATCH_EXTS.has(ext);
  }

  private isWatcherTokenStillValid(guard?: WatcherIngestGuard): boolean {
    if (!guard) return true;
    if (this.closed) return false;
    const current = this.activeWatchers.get(guard.watcherId);
    if (!current || current.token !== guard.token) return false;
    const row = this.store.db
      .prepare('SELECT folder_path, enabled FROM watched_folders WHERE id = ?')
      .get(guard.watcherId) as { folder_path: string; enabled: number } | undefined;
    if (!row || !row.enabled) return false;
    if (guard.identity !== null) {
      const latest = this.getDirectoryIdentity(row.folder_path);
      if (!latest.exists || (latest.identity !== null && latest.identity !== guard.identity)) {
        return false;
      }
    }
    return true;
  }

  private async ingestFilePath(
    filePath: string,
    watcherRow: WatcherRow,
    isInitialScan = false,
    prefetchedStat?: fs.Stats,
    guard?: WatcherIngestGuard
  ): Promise<
    | { action: 'document_created'; documentId: string; versionId: string }
    | { action: 'version_added'; documentId: string; versionId: string }
    | { action: 'unchanged' }
    | { action: 'ignored' }
    | { action: 'failed'; error: string }
  > {
    try {
      if (!this.isWatcherTokenStillValid(guard)) return { action: 'ignored' };
      if (this.isIgnoredFile(filePath)) return { action: 'ignored' };
      const normalizedPath = path.resolve(filePath);
      const stat = prefetchedStat || fs.statSync(normalizedPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_WATCH_FILE_BYTES) {
        return { action: 'ignored' };
      }

      const mtimeMs = Math.floor(stat.mtimeMs);
      const fileSize = stat.size;
      const existingDoc = this.store.findDocumentBySourcePath(normalizedPath);

      // Fast path: source_path + mtime + size identical -> skip reading & parsing completely
      if (
        existingDoc &&
        existingDoc.source_mtime_ms !== null &&
        existingDoc.source_size !== null &&
        existingDoc.source_mtime_ms === mtimeMs &&
        existingDoc.source_size === fileSize
      ) {
        return { action: 'unchanged' };
      }

      if (!this.isWatcherTokenStillValid(guard)) return { action: 'ignored' };
      const buffer = fs.readFileSync(normalizedPath);
      const fileName = path.basename(normalizedPath);
      const parsed = await parseFileBuffer(buffer, fileName);
      // Re-verify watcher token & directory identity after async parsing and before writing to DB
      if (!this.isWatcherTokenStillValid(guard)) return { action: 'ignored' };
      const now = new Date().toISOString();

      if (existingDoc) {
        const latest = this.store.getLatestVersionForDocument(existingDoc.id);
        if (latest && latest.blob_hash === parsed.blobHash) {
          // Content unchanged (e.g. legacy doc backfill or file re-saved with identical bytes):
          // refresh stored source_mtime_ms & source_size so future scans hit the zero-parse fast path.
          this.store.updateDocumentSourceMeta(existingDoc.id, mtimeMs, fileSize);
          return { action: 'unchanged' };
        }
        const ver = this.store.addVersionToDocument({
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
          sourceMtimeMs: mtimeMs,
          sourceSize: fileSize,
        });
        this.store.withTransaction(() => {
          this.store.db.prepare('UPDATE watched_folders SET last_event_at = ? WHERE id = ?').run(now, watcherRow.id);
        });
        this.broadcast({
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
        const { docId, verId } = this.store.createDocumentWithVersion({
          title,
          category: watcherRow.category_default || '自动收录',
          status: 'iterating',
          sourcePath: normalizedPath,
          sourceMtimeMs: mtimeMs,
          sourceSize: fileSize,
          aiModel: watcherRow.ai_model_default || '本地自动捕获',
          note: isInitialScan
            ? `从监听目录导入：${path.basename(watcherRow.folder_path)}`
            : `自动捕获自：${path.basename(watcherRow.folder_path)}`,
          contentText: parsed.contentText,
          renderedHtml: parsed.renderedHtml,
          fileName,
          fileExt: parsed.fileExt,
          mimeType: parsed.mimeType,
          fileBuffer: buffer,
          isBinary: parsed.isBinary,
        });
        this.store.withTransaction(() => {
          this.store.db.prepare('UPDATE watched_folders SET last_event_at = ? WHERE id = ?').run(now, watcherRow.id);
        });
        this.broadcast({
          type: 'version_created',
          documentId: docId,
          versionId: verId,
          title,
          versionLabel: 'v1',
          source: 'watcher',
        });
        return { action: 'document_created', documentId: docId, versionId: verId };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[Watcher] ingest error:', filePath, msg);
      return { action: 'failed', error: msg };
    }
  }

  private scheduleIngest(filePath: string, watcherRow: WatcherRow, token: number, identity: string | null) {
    if (this.isIgnoredFile(filePath)) return;
    const key = path.resolve(filePath);
    const prev = this.debounceTimers.get(key);
    if (prev) clearTimeout(prev);

    const existingJob = this.pendingWatcherJobs.get(key);
    const sources = existingJob ? existingJob.sources : new Map<string, WatcherPendingSource>();
    sources.set(watcherRow.id, { watcherId: watcherRow.id, watcherRow, token, identity });
    this.pendingWatcherJobs.set(key, { key, watcherId: watcherRow.id, sources });

    const timer = setTimeout(() => {
      this.debounceTimers.delete(key);
      const job = this.pendingWatcherJobs.get(key);
      this.pendingWatcherJobs.delete(key);
      if (!job || job.sources.size === 0) return;

      // Prefer the deepest (most specific) still-valid watcher among overlapping roots
      const candidates = Array.from(job.sources.values()).sort(
        (a, b) => b.watcherRow.folder_path.length - a.watcherRow.folder_path.length
      );
      const chosen = candidates.find((src) =>
        this.isWatcherTokenStillValid({
          watcherId: src.watcherId,
          token: src.token,
          identity: src.identity,
        })
      );
      if (!chosen) return;

      void this.ingestFilePath(key, chosen.watcherRow, false, undefined, {
        watcherId: chosen.watcherId,
        token: chosen.token,
        identity: chosen.identity,
      });
    }, 1100);
    this.debounceTimers.set(key, timer);
  }

  private cancelPendingJobsForWatcher(watcherId: string, expectedToken?: number): void {
    for (const [key, job] of Array.from(this.pendingWatcherJobs.entries())) {
      const src = job.sources.get(watcherId);
      if (!src) continue;
      if (expectedToken !== undefined && src.token !== expectedToken) continue;
      job.sources.delete(watcherId);
      if (job.sources.size === 0) {
        const timer = this.debounceTimers.get(key);
        if (timer) {
          clearTimeout(timer);
          this.debounceTimers.delete(key);
        }
        this.pendingWatcherJobs.delete(key);
      } else {
        const remaining = job.sources.values().next().value;
        if (remaining) job.watcherId = remaining.watcherId;
      }
    }
  }

  private getDirectoryIdentity(folderPath: string): { exists: boolean; identity: string | null } {
    try {
      const stat = fs.statSync(folderPath, { bigint: true });
      if (!stat.isDirectory()) return { exists: false, identity: null };
      const identity = stat.ino !== 0n ? `${stat.dev}:${stat.ino}` : `${stat.dev}:b${stat.birthtimeNs}`;
      return { exists: true, identity };
    } catch {
      return { exists: false, identity: null };
    }
  }

  private startWatcherForRow(
    row: WatcherRow,
    options?: { prefetchedIdentity?: string | null; notifyRebound?: boolean }
  ) {
    this.stopWatcherById(row.id);
    if (!row.enabled) return;
    const dirInfo =
      options?.prefetchedIdentity !== undefined
        ? { exists: true, identity: options.prefetchedIdentity }
        : this.getDirectoryIdentity(row.folder_path);
    if (!dirInfo.exists) return;

    const token = this.nextWatcherToken++;
    const normalizedRoot = path.resolve(row.folder_path).toLowerCase();
    const notifyRebound = Boolean(options?.notifyRebound);

    try {
      const watcher = chokidar.watch(row.folder_path, {
        ignoreInitial: true,
        persistent: true,
        depth: MAX_WATCH_DEPTH,
        awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 150 },
        ignored: (p: string) => {
          const base = path.basename(p);
          return base === 'node_modules' || base === '.git' || base.startsWith('~$') || base.startsWith('.');
        },
      });

      const entry: ActiveWatcherEntry = {
        watcher,
        token,
        identity: dirInfo.identity,
        ready: false,
        notifyRebound,
      };
      this.activeWatchers.set(row.id, entry);

      const isCurrent = () => this.activeWatchers.get(row.id)?.token === token;

      watcher.on('ready', () => {
        if (!isCurrent()) return;
        // Guard against a directory swap or removal that occurred while chokidar was still initializing
        const latest = this.getDirectoryIdentity(row.folder_path);
        if (!latest.exists) {
          this.stopWatcherById(row.id, token);
          this.broadcast({ type: 'watcher_updated' });
          return;
        }
        if (latest.identity !== null && entry.identity !== null && latest.identity !== entry.identity) {
          this.needsSyncWatchers.add(row.id);
          this.reconcileWatchers(true);
          return;
        }
        entry.ready = true;
        if (entry.notifyRebound) {
          entry.notifyRebound = false;
          this.broadcast({
            type: 'watcher_updated',
            source: 'watcher-rebound',
            title: path.basename(row.folder_path),
          });
        } else {
          this.broadcast({ type: 'watcher_updated' });
        }
      });

      watcher.on('add', (p) => {
        if (!isCurrent()) return;
        this.scheduleIngest(p, row, token, entry.identity);
      });
      watcher.on('change', (p) => {
        if (!isCurrent()) return;
        this.scheduleIngest(p, row, token, entry.identity);
      });
      watcher.on('unlinkDir', (p) => {
        if (!isCurrent()) return;
        if (path.resolve(p).toLowerCase() === normalizedRoot) {
          this.stopWatcherById(row.id, token);
          this.broadcast({ type: 'watcher_updated' });
        }
      });
      watcher.on('error', (err) => {
        console.error('[Watcher] error:', row.folder_path, err);
        if (!isCurrent()) return;
        const code = (err as NodeJS.ErrnoException)?.code;
        const latest = this.getDirectoryIdentity(row.folder_path);
        if (
          !latest.exists ||
          (latest.identity !== null && entry.identity !== null && latest.identity !== entry.identity) ||
          code === 'ENOENT' ||
          code === 'EACCES' ||
          code === 'EPERM' ||
          code === 'EBADF' ||
          code === 'ENOTDIR'
        ) {
          this.stopWatcherById(row.id, token);
          this.broadcast({ type: 'watcher_updated' });
        }
      });
    } catch (err) {
      console.error('[Watcher] start error:', row.folder_path, err);
    }
  }

  private stopWatcherById(id: string, expectedToken?: number) {
    const existing = this.activeWatchers.get(id);
    if (!existing) {
      if (expectedToken === undefined) {
        this.cancelPendingJobsForWatcher(id);
      }
      return;
    }
    if (expectedToken !== undefined && existing.token !== expectedToken) return;
    this.activeWatchers.delete(id);
    this.cancelPendingJobsForWatcher(id, existing.token);
    existing.watcher.close().catch(() => {});
  }

  reconcileWatchers(broadcastOnChange = false): boolean {
    if (this.closed) return false;
    const rows = this.store.db
      .prepare('SELECT * FROM watched_folders')
      .all() as unknown as WatcherRow[];
    let changed = false;
    for (const row of rows) {
      const { exists, identity } = this.getDirectoryIdentity(row.folder_path);
      const current = this.activeWatchers.get(row.id);
      if (row.enabled && exists) {
        const identityChanged =
          Boolean(current) &&
          identity !== null &&
          current!.identity !== null &&
          current!.identity !== identity;
        if (!current || identityChanged) {
          this.needsSyncWatchers.add(row.id);
          this.startWatcherForRow(row, {
            prefetchedIdentity: identity,
            notifyRebound: true,
          });
          if (this.activeWatchers.has(row.id) || current) {
            changed = true;
          }
        }
      } else if ((!row.enabled || !exists) && current) {
        this.stopWatcherById(row.id);
        changed = true;
      }
    }
    if (changed && broadcastOnChange) {
      this.broadcast({ type: 'watcher_updated' });
    }
    return changed;
  }

  initAll(): void {
    this.closed = false;
    const rows = this.store.db.prepare('SELECT * FROM watched_folders WHERE enabled = 1').all() as unknown as WatcherRow[];
    for (const row of rows) {
      this.startWatcherForRow(row);
    }
    this.initSyncSignalWatcher();
    this.initDefaultOutputInbox();
    if (!this.reconnectTimer) {
      this.reconnectTimer = setInterval(() => {
        try {
          this.reconcileWatchers(true);
        } catch {
          // ignore transient filesystem errors
        }
      }, 5000);
      this.reconnectTimer.unref();
    }
  }

  private initSyncSignalWatcher(): void {
    const sigPath = path.join(this.store.dataDir, '.sync-signal');
    if (!fs.existsSync(sigPath)) {
      fs.writeFileSync(sigPath, JSON.stringify({ type: 'init', ts: Date.now() }), 'utf8');
    }
    this.syncWatcher = chokidar.watch(sigPath, {
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 50 },
    });
    this.syncWatcher.on('change', () => {
      try {
        const raw = fs.readFileSync(sigPath, 'utf8');
        const payload = JSON.parse(raw);
        if (payload && payload.type && payload.type !== 'init') {
          this.broadcast(payload);
        }
      } catch {
        // ignore partial reads
      }
    });
  }

  private initDefaultOutputInbox(): void {
    fs.mkdirSync(this.inboxDir, { recursive: true });
    const ingestInboxFile = async (filePath: string) => {
      try {
        if (this.isIgnoredFile(filePath) || !fs.existsSync(filePath)) return;
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size === 0 || stat.size > 35 * 1024 * 1024) return;

        const normalizedPath = path.resolve(filePath);
        const buffer = fs.readFileSync(normalizedPath);
        const fileName = path.basename(normalizedPath);
        const parsed = await parseFileBuffer(buffer, fileName);
        const norm = normalizeFileNameForGrouping(fileName);
        const title = norm.baseTitle || fileName;

        const matchedDoc =
          this.store.findDocumentBySourcePath(normalizedPath) || this.store.findDocumentByTitle(title);

        if (matchedDoc) {
          const latest = this.store.getLatestVersionForDocument(matchedDoc.id);
          if (latest && latest.blob_hash === parsed.blobHash) return;
          const ver = this.store.addVersionToDocument({
            documentId: matchedDoc.id,
            parentVersionId: latest ? latest.id : null,
            aiModel: 'AI直出',
            note: norm.noteHint ? `直出目录收录 · ${norm.noteHint}` : `直出目录收录 · ${fileName}`,
            contentText: parsed.contentText,
            renderedHtml: parsed.renderedHtml,
            fileName,
            fileExt: parsed.fileExt,
            mimeType: parsed.mimeType,
            fileBuffer: buffer,
            isBinary: parsed.isBinary,
            setAsCurrent: true,
          });
          this.broadcast({
            type: 'version_created',
            documentId: matchedDoc.id,
            versionId: ver.id,
            title: matchedDoc.title,
            versionLabel: ver.version_label,
            source: 'ai-inbox',
          });
        } else {
          const { docId, verId } = this.store.createDocumentWithVersion({
            title,
            category: 'AI直出',
            status: 'iterating',
            sourcePath: normalizedPath,
            aiModel: 'AI直出',
            note: norm.noteHint ? `直出目录收录 · ${norm.noteHint}` : `直出目录收录 · ${fileName}`,
            contentText: parsed.contentText,
            renderedHtml: parsed.renderedHtml,
            fileName,
            fileExt: parsed.fileExt,
            mimeType: parsed.mimeType,
            fileBuffer: buffer,
            isBinary: parsed.isBinary,
          });
          this.broadcast({
            type: 'document_created',
            documentId: docId,
            versionId: verId,
            title,
            versionLabel: 'v1',
            source: 'ai-inbox',
          });
        }
      } catch (err) {
        console.error('[Inbox] ingest error:', filePath, err);
      }
    };

    const scheduleInbox = (p: string) => {
      if (this.isIgnoredFile(p)) return;
      const key = `inbox:${path.resolve(p)}`;
      const prev = this.debounceTimers.get(key);
      if (prev) clearTimeout(prev);
      const timer = setTimeout(() => {
        this.debounceTimers.delete(key);
        ingestInboxFile(p);
      }, 900);
      this.debounceTimers.set(key, timer);
    };

    this.inboxWatcher = chokidar.watch(this.inboxDir, {
      ignoreInitial: true,
      persistent: true,
      depth: 3,
      awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 150 },
      ignored: (p: string) => {
        const base = path.basename(p);
        return base.startsWith('~$') || base.startsWith('.');
      },
    });
    this.inboxWatcher.on('add', scheduleInbox);
    this.inboxWatcher.on('change', scheduleInbox);
  }

  private toWatcherFolder(row: WatcherRow, existsOverride?: boolean): WatcherFolder {
    const exists = existsOverride ?? this.getDirectoryIdentity(row.folder_path).exists;
    const entry = this.activeWatchers.get(row.id);
    return {
      ...row,
      exists,
      active: Boolean(entry?.ready),
      starting: Boolean(entry && !entry.ready),
      needs_sync: this.needsSyncWatchers.has(row.id),
    };
  }

  listWatchers(): WatcherFolder[] {
    this.reconcileWatchers(false);
    const rows = this.store.db
      .prepare('SELECT * FROM watched_folders ORDER BY created_at DESC')
      .all() as unknown as WatcherRow[];
    return rows.map((r) => this.toWatcherFolder(r));
  }

  addWatcher(input: { folderPath: string; aiModelDefault?: string; categoryDefault?: string }): WatcherFolder {
    this.closed = false;
    const resolved = path.resolve(String(input.folderPath || '').trim());
    if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error('请输入有效的本地文件夹路径');
    }
    const existing = this.store.db
      .prepare('SELECT id FROM watched_folders WHERE folder_path = ?')
      .get(resolved);
    if (existing) throw new Error('该文件夹已在监听列表中');

    const id = newId('watch_');
    const now = new Date().toISOString();
    this.store.withTransaction(() => {
      this.store.db
        .prepare(
          `INSERT INTO watched_folders (id, folder_path, ai_model_default, category_default, enabled, created_at)
           VALUES (?, ?, ?, ?, 1, ?)`
        )
        .run(
          id,
          resolved,
          (input.aiModelDefault || '本地自动捕获').trim() || '本地自动捕获',
          (input.categoryDefault || '自动收录').trim() || '自动收录',
          now
        );
    });

    const row = this.store.db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id) as unknown as WatcherRow;
    this.startWatcherForRow(row);
    this.broadcast({ type: 'watcher_updated' });
    return this.toWatcherFolder(row, true);
  }

  toggleWatcher(id: string, enabled: boolean): WatcherFolder | null {
    this.closed = false;
    const row = this.store.db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id) as unknown as WatcherRow | undefined;
    if (!row) return null;
    this.store.withTransaction(() => {
      this.store.db.prepare('UPDATE watched_folders SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    });
    const updated = this.store.db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id) as unknown as WatcherRow;
    if (updated.enabled) {
      this.startWatcherForRow(updated);
    } else {
      this.stopWatcherById(id);
    }
    this.broadcast({ type: 'watcher_updated' });
    return this.toWatcherFolder(updated);
  }

  removeWatcher(id: string): boolean {
    this.stopWatcherById(id);
    this.needsSyncWatchers.delete(id);
    const removed = this.store.withTransaction(() => {
      const info = this.store.db.prepare('DELETE FROM watched_folders WHERE id = ?').run(id);
      return Number(info.changes) > 0;
    });
    this.broadcast({ type: 'watcher_updated' });
    return removed;
  }

  async scanWatcherFolder(
    id: string,
    options?: { batchLimit?: number }
  ): Promise<WatcherScanResult> {
    const row = this.store.db.prepare('SELECT * FROM watched_folders WHERE id = ?').get(id) as unknown as WatcherRow | undefined;
    if (!row) throw new Error('监听配置不存在');
    if (!fs.existsSync(row.folder_path)) throw new Error('该本地文件夹不存在');

    const limit = Math.max(1, Math.floor(options?.batchLimit ?? INITIAL_SCAN_BATCH_LIMIT));
    const candidates: { filePath: string; mtimeMs: number; size: number; stat: fs.Stats }[] = [];
    let walkFailed = 0;

    const walk = (dir: string, depth: number) => {
      if (depth > MAX_WATCH_DEPTH) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        walkFailed++;
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name.startsWith('~$') || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && !this.isIgnoredFile(full)) {
          try {
            const stat = fs.statSync(full);
            if (!stat.isFile() || stat.size === 0 || stat.size > MAX_WATCH_FILE_BYTES) continue;
            candidates.push({
              filePath: path.resolve(full),
              mtimeMs: Math.floor(stat.mtimeMs),
              size: stat.size,
              stat,
            });
          } catch {
            walkFailed++;
          }
        }
      }
    };

    walk(row.folder_path, 0);

    // Prioritize most recently modified files first
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

    // Fast-path skip files whose source_path + mtime + size match already-archived docs (no read/parse, no quota used)
    const sourceIndex = this.store.listSourcePathIndex();
    let unchanged = 0;
    const pending: typeof candidates = [];
    for (const c of candidates) {
      const existing = sourceIndex.get(c.filePath);
      if (
        existing &&
        existing.source_mtime_ms !== null &&
        existing.source_size !== null &&
        existing.source_mtime_ms === c.mtimeMs &&
        existing.source_size === c.size
      ) {
        unchanged++;
      } else {
        pending.push(c);
      }
    }

    const batch = pending.slice(0, limit);
    const skipped = Math.max(0, pending.length - batch.length);

    let processed = 0;
    let imported = 0;
    let updated = 0;
    let ingestFailed = 0;

    for (const item of batch) {
      const res = await this.ingestFilePath(item.filePath, row, true, item.stat);
      processed++;
      if (res.action === 'document_created') imported++;
      else if (res.action === 'version_added') updated++;
      else if (res.action === 'unchanged') unchanged++;
      else if (res.action === 'failed') ingestFailed++;
    }

    const totalFailed = walkFailed + ingestFailed;
    if (skipped === 0 && totalFailed === 0) {
      this.needsSyncWatchers.delete(id);
    }

    return {
      scanned: candidates.length + walkFailed,
      processed,
      imported,
      updated,
      unchanged,
      skipped,
      failed: totalFailed,
    };
  }

  /**
   * Prepares a working copy for opening in an external native app (e.g., Word / WPS / VS Code).
   * When `trackEdits` is true, watches the edit directory so any Ctrl+S save automatically
   * creates a brand-new version (vN+1) inside the document's version tree!
   */
  prepareExternalEdit(versionId: string, trackEdits: boolean): { editPath: string; tracking: boolean } {
    const ver = this.store.getVersionById(versionId);
    if (!ver) throw new Error('版本不存在');
    const blob = this.store.readBlob(ver.blob_hash);
    if (!blob) throw new Error('原始快照文件丢失');

    const editDir = path.join(this.store.dataDir, 'live-edits', ver.document_id);
    fs.mkdirSync(editDir, { recursive: true });
    const ext = ver.file_ext || '.md';
    const baseName = sanitizeFileName(ver.document_title);
    const fileName = `${baseName}${ext}`;
    const targetFilePath = path.join(editDir, fileName);

    // Pause any existing live-edit watcher for this document before overwriting working copy
    const oldSession = this.liveEdits.get(ver.document_id);
    if (oldSession) {
      oldSession.watcher.close().catch(() => {});
      this.liveEdits.delete(ver.document_id);
    }

    fs.writeFileSync(targetFilePath, blob);

    if (!trackEdits) {
      return { editPath: targetFilePath, tracking: false };
    }

    const session: LiveEditSession = {
      watcher: null as unknown as FSWatcher,
      documentId: ver.document_id,
      lastVersionId: ver.id,
      lastHash: ver.blob_hash,
      targetFilePath: path.resolve(targetFilePath),
      fileName,
    };

    const handleLiveSave = (changedPath: string) => {
      if (path.resolve(changedPath).toLowerCase() !== session.targetFilePath.toLowerCase()) return;
      const timerKey = `live:${session.documentId}`;
      const prev = this.debounceTimers.get(timerKey);
      if (prev) clearTimeout(prev);
      const timer = setTimeout(async () => {
        this.debounceTimers.delete(timerKey);
        try {
          if (!fs.existsSync(session.targetFilePath)) return;
          const buf = fs.readFileSync(session.targetFilePath);
          if (buf.length === 0) return;
          const parsed = await parseFileBuffer(buf, session.fileName);
          if (parsed.blobHash === session.lastHash) return;

          const created = this.store.addVersionToDocument({
            documentId: session.documentId,
            parentVersionId: session.lastVersionId,
            aiModel: '本地/手动',
            note: '外部程序保存自动生成新版本',
            contentText: parsed.contentText,
            renderedHtml: parsed.renderedHtml,
            fileName: session.fileName,
            fileExt: parsed.fileExt,
            mimeType: parsed.mimeType,
            fileBuffer: buf,
            isBinary: parsed.isBinary,
            setAsCurrent: true,
          });
          session.lastHash = parsed.blobHash;
          session.lastVersionId = created.id;

          const doc = this.store.getDocumentWithVersions(session.documentId);
          this.broadcast({
            type: 'live_edit_saved',
            documentId: session.documentId,
            versionId: created.id,
            title: doc?.title || session.fileName,
            versionLabel: created.version_label,
            source: 'live-edit',
          });
        } catch (err) {
          console.error('[LiveEdit] capture error:', err);
        }
      }, 900);
      this.debounceTimers.set(timerKey, timer);
    };

    // Watch the dedicated doc folder so Word/WPS atomic rename saves are always caught
    const watcher = chokidar.watch(editDir, {
      ignoreInitial: true,
      persistent: true,
      depth: 0,
      awaitWriteFinish: { stabilityThreshold: 600, pollInterval: 150 },
    });
    watcher.on('change', handleLiveSave);
    watcher.on('add', handleLiveSave);
    session.watcher = watcher;
    this.liveEdits.set(ver.document_id, session);

    return { editPath: targetFilePath, tracking: true };
  }

  closeAll(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const timer of this.debounceTimers.values()) clearTimeout(timer);
    this.debounceTimers.clear();
    this.pendingWatcherJobs.clear();
    for (const id of Array.from(this.activeWatchers.keys())) {
      this.stopWatcherById(id);
    }
    for (const session of this.liveEdits.values()) {
      session.watcher.close().catch(() => {});
    }
    this.liveEdits.clear();
    this.syncWatcher?.close().catch(() => {});
    this.inboxWatcher?.close().catch(() => {});
  }
}
