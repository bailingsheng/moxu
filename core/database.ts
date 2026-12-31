import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  migrateWork,
  workIndex,
  workTask,
  sourceBytes,
  backfillProjectDocumentsFromTasks,
} from './workflow.js';
import { migrateLibrary, readLibrary, applyLibraryCommand } from './library.js';
import type { LibraryCommand } from '../shared/types.js';
import { sha256 } from './parser.js';
import type {
  DocumentDetail,
  DocumentSummary,
  Facets,
  ListFilterParams,
  TimelineItem,
  TrashItem,
  VersionItem,
} from '../shared/types.js';

export interface CreateDocInput {
  collectionId?: string;
  projectId?: string;
  title?: string;
  category?: string;
  status?: string;
  sourcePath?: string | null;
  sourceMtimeMs?: number | null;
  sourceSize?: number | null;
  isSample?: number;
  aiModel?: string;
  prompt?: string;
  note?: string;
  contentText?: string;
  renderedHtml?: string;
  fileName?: string;
  fileExt?: string;
  mimeType?: string;
  fileBuffer?: Buffer | null;
  isBinary?: number;
  createdAt?: string | null;
}

export interface AddVersionInput {
  collectionId?: string;
  projectId?: string;
  documentId: string;
  parentVersionId?: string | null;
  aiModel?: string;
  prompt?: string;
  note?: string;
  contentText?: string;
  renderedHtml?: string;
  fileName?: string;
  fileExt?: string;
  mimeType?: string;
  fileBuffer?: Buffer | null;
  isBinary?: number;
  setAsCurrent?: boolean;
  createdAt?: string | null;
  versionLabelOverride?: string | null;
  sourceMtimeMs?: number | null;
  sourceSize?: number | null;
}

const CURRENT_SCHEMA_VERSION = 10;

export function newId(prefix = ''): string {
  return `${prefix}${crypto.randomBytes(8).toString('hex')}`;
}

export function sanitizeFileName(name: string): string {
  return (name || 'untitled').replace(/[\\/:*?"<>|]/g, '_').trim() || 'untitled';
}

export interface RestoreLockPayload {
  pid: number;
  token: string;
  phase: 'packaging' | 'swapping' | 'reopening';
  startedAt: number;
  updatedAt?: number;
}

export type RestoreLockInspection =
  | { state: 'none' }
  | { state: 'active'; payload: RestoreLockPayload | null }
  | { state: 'stale'; reason: 'dead_pid' | 'orphaned_corrupt' };

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    // EPERM means the process exists under another user/privilege boundary
    return code === 'EPERM';
  }
}

const ORPHAN_CORRUPT_LOCK_GRACE_MS = 15_000;

// In-process reopen registry: allows this exact process (matching active lock token) to run
// post-swap/rollback migrations and GC without requiring extra disk writes on ENOSPC.
const inProcessReopeningTokens = new Map<string, string>();

export function beginInProcessRestoreReopen(dataDir: string, token: string): void {
  inProcessReopeningTokens.set(path.resolve(dataDir), token);
}

export function endInProcessRestoreReopen(dataDir: string, token: string): void {
  const key = path.resolve(dataDir);
  if (inProcessReopeningTokens.get(key) === token) {
    inProcessReopeningTokens.delete(key);
  }
}

/**
 * Inspects `<dataDir>/.restore.lock`.
 * Strictly distinguishes:
 *   1. ENOENT (genuinely absent) -> `none`
 *   2. Read I/O error (EBUSY/EPERM/etc.) after bounded retries -> conservatively `active` (NEVER deletes lock!)
 *   3. Successfully read content:
 *      - Valid alive PID -> `active` (never expires by wall-clock duration)
 *      - Valid dead PID -> `stale` (`dead_pid`)
 *      - Empty or malformed JSON -> `stale` (`orphaned_corrupt`) only after grace window; else `active`
 */
export function inspectRestoreLock(dataDir: string): RestoreLockInspection {
  const lockPath = path.join(path.resolve(dataDir), '.restore.lock');

  let raw: string | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      raw = fs.readFileSync(lockPath, 'utf8');
      break;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'ENOENT') return { state: 'none' };
      // Transient read error (EBUSY/EPERM/EACCES/EAGAIN): retry briefly; if still unreadable, NEVER treat as corrupt
      if (attempt === 2) {
        return { state: 'active', payload: null };
      }
    }
  }

  if (raw === null) {
    return { state: 'active', payload: null };
  }

  if (raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw) as Partial<RestoreLockPayload>;
      if (typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0) {
        if (isProcessAlive(parsed.pid)) {
          return {
            state: 'active',
            payload: {
              pid: parsed.pid,
              token: typeof parsed.token === 'string' ? parsed.token : '',
              phase:
                parsed.phase === 'swapping' || parsed.phase === 'reopening'
                  ? parsed.phase
                  : 'packaging',
              startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : 0,
              updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : undefined,
            },
          };
        }
        return { state: 'stale', reason: 'dead_pid' };
      }
    } catch {
      // Read succeeded, but JSON is malformed -> check mtime grace below
    }
  }

  try {
    const stat = fs.statSync(lockPath);
    const ageMs = Date.now() - stat.mtimeMs;
    if (ageMs > ORPHAN_CORRUPT_LOCK_GRACE_MS) {
      return { state: 'stale', reason: 'orphaned_corrupt' };
    }
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENOENT') return { state: 'none' };
    return { state: 'active', payload: null };
  }
  // Fresh empty/malformed lock could be mid-write by another process -> conservatively block
  return { state: 'active', payload: null };
}

export function assertDataDirWritable(
  dataDir: string,
  options?: { allowDuringReopen?: boolean }
): void {
  const resolvedDir = path.resolve(dataDir);
  const lockPath = path.join(resolvedDir, '.restore.lock');
  const inspection = inspectRestoreLock(resolvedDir);
  if (inspection.state === 'none') return;
  if (inspection.state === 'stale') {
    try {
      fs.rmSync(lockPath, { force: true });
    } catch {
      // ignore
    }
    return;
  }
  const lock = inspection.payload;
  const inProcessReopening =
    Boolean(lock && lock.token && inProcessReopeningTokens.get(resolvedDir) === lock.token);
  // Allow ONLY the restore process's own migration/GC pass during reopening (on-disk phase OR in-process token)
  if (
    lock &&
    options?.allowDuringReopen &&
    lock.pid === process.pid &&
    (lock.phase === 'reopening' || inProcessReopening)
  ) {
    return;
  }
  throw new Error('资料库正在执行恢复维护，写入已暂停，请等待恢复完成后重试');
}

export class WorkbenchDatabase {
  public readonly dataDir: string;
  public readonly blobsDir: string;
  public readonly dbPath: string;
  public readonly db: DatabaseSync;
  private txDepth = 0;
  private txCreatedBlobs: Set<string>[] = [];
  private txPostCommitCleanupBlobs: Set<string>[] = [];
  private inMigration = false;

  constructor(dataDir: string) {
    if (!dataDir || !String(dataDir).trim()) {
      throw new Error('WorkbenchDatabase requires an explicit dataDir path');
    }
    this.dataDir = path.resolve(dataDir);
    this.blobsDir = path.join(this.dataDir, 'blobs');
    this.dbPath = path.join(this.dataDir, 'workbench.db');
    fs.mkdirSync(this.blobsDir, { recursive: true });

    this.db = new DatabaseSync(this.dbPath);
    try {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA foreign_keys = ON;');
      this.db.exec('PRAGMA busy_timeout = 5000;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
      this.runMigrations();
    } catch (err) {
      try {
        if (this.db.isOpen) this.db.close();
      } catch {
        // ignore secondary close error
      }
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }

  private assertWritableOutsideRestore(): void {
    assertDataDirWritable(this.dataDir, { allowDuringReopen: this.inMigration });
  }

  /**
   * Executes a synchronous callback inside an atomic SQLite transaction.
   * Reentrant: nested calls automatically use SAVEPOINTs so compound operations compose safely.
   */
  withTransaction<T>(fn: () => T): T {
    const depth = this.txDepth;
    if (depth === 0) {
      this.assertWritableOutsideRestore();
    }
    const spName = `moxu_sp_${depth}`;
    if (depth === 0) {
      this.db.exec('BEGIN IMMEDIATE');
    } else {
      this.db.exec(`SAVEPOINT ${spName}`);
    }
    this.txDepth = depth + 1;
    const createdFrame = new Set<string>();
    const cleanupFrame = new Set<string>();
    this.txCreatedBlobs.push(createdFrame);
    this.txPostCommitCleanupBlobs.push(cleanupFrame);
    try {
      const result = fn();
      if (depth === 0) {
        // Re-check maintenance lock while still holding SQLite's write lock to close WAL-mode race windows
        this.assertWritableOutsideRestore();
        // Bump monotonic write revision inside the same atomic transaction so restore fingerprint catches even same-connection writes
        if (!this.inMigration) {
          this.db.exec(
            "INSERT INTO meta (key, value) VALUES ('write_seq', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)"
          );
        }
        this.db.exec('COMMIT');
        this.txCreatedBlobs.pop();
        this.txPostCommitCleanupBlobs.pop();
        for (const h of cleanupFrame) {
          this.tryRemoveUnreferencedBlob(h);
        }
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        this.txCreatedBlobs.pop();
        this.txPostCommitCleanupBlobs.pop();
        const parentCreated = this.txCreatedBlobs[this.txCreatedBlobs.length - 1];
        if (parentCreated) {
          for (const h of createdFrame) parentCreated.add(h);
        }
        const parentCleanup = this.txPostCommitCleanupBlobs[this.txPostCommitCleanupBlobs.length - 1];
        if (parentCleanup) {
          for (const h of cleanupFrame) parentCleanup.add(h);
        }
      }
      return result;
    } catch (err) {
      this.txCreatedBlobs.pop();
      this.txPostCommitCleanupBlobs.pop();
      try {
        if (depth === 0) {
          this.db.exec('ROLLBACK');
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
          this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        }
      } catch {
        // ignore secondary rollback failure
      }
      for (const h of createdFrame) {
        this.tryRemoveUnreferencedBlob(h);
      }
      throw err;
    } finally {
      this.txDepth = depth;
    }
  }

  private runMigrations(): void {
    this.inMigration = true;
    try {
      this.withTransaction(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS documents (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT '默认',
          status TEXT NOT NULL DEFAULT 'iterating',
          current_version_id TEXT,
          version_locked INTEGER NOT NULL DEFAULT 0,
          starred INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          source_path TEXT,
          source_mtime_ms INTEGER,
          source_size INTEGER,
          is_sample INTEGER NOT NULL DEFAULT 0,
          deleted_at TEXT,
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
          pdf_blob_hash TEXT,
          pdf_size INTEGER NOT NULL DEFAULT 0,
          is_binary INTEGER NOT NULL DEFAULT 0,
          deleted_at TEXT,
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

      migrateLibrary(this.db);
      migrateWork(this);

      // Safe idempotent column migrations for existing databases
      const docCols = new Set(
        (this.db.prepare('PRAGMA table_info(documents)').all() as { name: string }[]).map((c) => c.name)
      );
      if (!docCols.has('starred')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;');
        this.db.exec('UPDATE documents SET starred = 1 WHERE pinned = 1;');
      }
      if (!docCols.has('deleted_at')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN deleted_at TEXT;');
      }
      if (!docCols.has('version_locked')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN version_locked INTEGER NOT NULL DEFAULT 0;');
      }
      if (!docCols.has('source_mtime_ms')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN source_mtime_ms INTEGER;');
      }
      if (!docCols.has('source_size')) {
        this.db.exec('ALTER TABLE documents ADD COLUMN source_size INTEGER;');
      }

      const verCols = new Set(
        (this.db.prepare('PRAGMA table_info(versions)').all() as { name: string }[]).map((c) => c.name)
      );
      if (!verCols.has('pdf_blob_hash')) {
        this.db.exec('ALTER TABLE versions ADD COLUMN pdf_blob_hash TEXT;');
      }
      if (!verCols.has('pdf_size')) {
        this.db.exec('ALTER TABLE versions ADD COLUMN pdf_size INTEGER NOT NULL DEFAULT 0;');
      }
      if (!verCols.has('deleted_at')) {
        this.db.exec('ALTER TABLE versions ADD COLUMN deleted_at TEXT;');
      }

      const row = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
        | { value: string }
        | undefined;
      const current = row ? Number(row.value) : 0;
      if (current < 7) {
        this.db.exec("UPDATE documents SET status='iterating' WHERE status='draft'");
      }
      if (current < 9) {
        backfillProjectDocumentsFromTasks(this.db);
      }
      if (current < 10) {
        this.db.exec('UPDATE documents SET starred = 1 WHERE pinned = 1 AND starred = 0;');
      }
      if (current < CURRENT_SCHEMA_VERSION) {
        this.db
          .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)")
          .run(String(CURRENT_SCHEMA_VERSION));
      }
      });
    } finally {
      this.inMigration = false;
    }
  }

  getLibrary() {
    return readLibrary(this.db);
  }

  changeLibrary(command: LibraryCommand) {
    return this.withTransaction(() => applyLibraryCommand(this.db, command));
  }

  private linkCapture(collectionId: string | undefined, docId: string, projectId?: string) {
    if (collectionId) {
      applyLibraryCommand(this.db, { type: 'link', collectionId, documentIds: [docId] });
    } else if (projectId) {
      applyLibraryCommand(this.db, { type: 'linkProject', projectId, documentIds: [docId] });
    }
  }

  saveBlobDetailed(buffer: Buffer): { hash: string; created: boolean } {
    if (this.txDepth === 0) {
      this.assertWritableOutsideRestore();
    }
    const hash = sha256(buffer);
    const blobPath = path.join(this.blobsDir, hash);
    if (fs.existsSync(blobPath)) {
      try {
        if (fs.statSync(blobPath).size === buffer.length) {
          return { hash, created: false };
        }
      } catch {
        // rewrite atomically below
      }
    }
    const tmpPath = path.join(
      this.blobsDir,
      `.${hash}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
    );
    let created = false;
    try {
      fs.writeFileSync(tmpPath, buffer);
      try {
        fs.renameSync(tmpPath, blobPath);
        created = true;
      } catch (err) {
        if (fs.existsSync(blobPath) && fs.statSync(blobPath).size === buffer.length) {
          return { hash, created: false };
        }
        throw err;
      }
    } finally {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.rmSync(tmpPath, { force: true });
        } catch {
          // ignore temp cleanup errors
        }
      }
    }
    if (created && this.txCreatedBlobs.length > 0) {
      this.txCreatedBlobs[this.txCreatedBlobs.length - 1].add(hash);
    }
    return { hash, created };
  }

  saveBlob(buffer: Buffer): string {
    return this.saveBlobDetailed(buffer).hash;
  }

  scheduleBlobCleanup(hash: string | null | undefined): void {
    if (!hash) return;
    if (this.txPostCommitCleanupBlobs.length > 0) {
      this.txPostCommitCleanupBlobs[this.txPostCommitCleanupBlobs.length - 1].add(hash);
    } else {
      this.tryRemoveUnreferencedBlob(hash);
    }
  }

  tryRemoveUnreferencedBlob(hash: string): void {
    try {
      const refVer = this.db
        .prepare('SELECT 1 FROM versions WHERE blob_hash = ? OR pdf_blob_hash = ? LIMIT 1')
        .get(hash, hash);
      if (refVer) return;
      const hasWorkSources = this.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_sources'")
        .get();
      if (hasWorkSources) {
        const cols = new Set(
          (this.db.prepare('PRAGMA table_info(work_sources)').all() as { name: string }[]).map((c) => c.name)
        );
        if (cols.has('blob_hash')) {
          const refSrc = this.db
            .prepare('SELECT 1 FROM work_sources WHERE blob_hash = ? LIMIT 1')
            .get(hash);
          if (refSrc) return;
        }
      }
      fs.rmSync(path.join(this.blobsDir, hash), { force: true });
    } catch {
      // ignore cleanup failure; startup GC will sweep safely later
    }
  }

  readBlob(hash: string): Buffer | null {
    const blobPath = path.join(this.blobsDir, hash);
    if (!fs.existsSync(blobPath)) return null;
    return fs.readFileSync(blobPath);
  }

  private computeNextVersionMeta(documentId: string, parentVersionId: string | null) {
    const all = this.db
      .prepare(
        'SELECT id, version_number, version_label, parent_version_id, deleted_at FROM versions WHERE document_id = ? ORDER BY version_number ASC'
      )
      .all(documentId) as {
      id: string;
      version_number: number;
      version_label: string;
      parent_version_id: string | null;
      deleted_at: string | null;
    }[];

    const existing = all.filter((v) => !v.deleted_at);
    const nextNum = all.length === 0 ? 1 : all[all.length - 1].version_number + 1;
    const topMax = all.reduce((max, v) => {
      const m = /^v(\d+)$/.exec(v.version_label);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    if (!parentVersionId || existing.length === 0) {
      return {
        versionNumber: nextNum,
        versionLabel: `v${topMax + 1}`,
        resolvedParentId: existing.length ? existing[existing.length - 1].id : null,
      };
    }

    const parent = existing.find((v) => v.id === parentVersionId);
    if (!parent) {
      return {
        versionNumber: nextNum,
        versionLabel: `v${topMax + 1}`,
        resolvedParentId: existing[existing.length - 1].id,
      };
    }

    const latest = existing[existing.length - 1];
    const siblingsOfParent = existing.filter((v) => v.parent_version_id === parent.id);
    if (parent.id === latest.id && siblingsOfParent.length === 0 && !parent.version_label.includes('.')) {
      return { versionNumber: nextNum, versionLabel: `v${topMax + 1}`, resolvedParentId: parent.id };
    }

    const baseLabel = parent.version_label;
    let branchIdx = 1;
    let candidate = `${baseLabel}.${branchIdx}`;
    const existingLabels = new Set(all.map((v) => v.version_label));
    while (existingLabels.has(candidate)) {
      branchIdx += 1;
      candidate = `${baseLabel}.${branchIdx}`;
    }
    return { versionNumber: nextNum, versionLabel: candidate, resolvedParentId: parent.id };
  }

  createDocumentWithVersion(input: CreateDocInput): { docId: string; verId: string } {
    const now = input.createdAt || new Date().toISOString();
    const docId = newId('doc_');
    const verId = newId('ver_');
    const contentText = input.contentText || '';
    const fileExt = input.fileExt || '.md';
    const buf = input.fileBuffer || Buffer.from(contentText, 'utf8');
    const title = (input.title || '').trim() || '未命名文档';
    const safeFileName = input.fileName || `${sanitizeFileName(title)}${fileExt}`;
    const sourceMtimeMs =
      typeof input.sourceMtimeMs === 'number' && Number.isFinite(input.sourceMtimeMs)
        ? Math.floor(input.sourceMtimeMs)
        : null;
    const sourceSize =
      typeof input.sourceSize === 'number' && Number.isFinite(input.sourceSize)
        ? Math.floor(input.sourceSize)
        : null;

    this.withTransaction(() => {
      const { hash: blobHash } = this.saveBlobDetailed(buf);
      this.db
        .prepare(
          `INSERT INTO documents (id, title, category, status, current_version_id, starred, pinned, source_path, source_mtime_ms, source_size, is_sample, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          docId,
          title,
          (input.category || '默认').trim() || '默认',
          input.status === 'final' ? 'final' : 'iterating',
          verId,
          input.sourcePath ?? null,
          sourceMtimeMs,
          sourceSize,
          input.isSample ? 1 : 0,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO versions (
             id, document_id, parent_version_id, version_number, version_label,
             ai_model, prompt, note, content_text, rendered_html,
             file_name, file_ext, mime_type, file_size, blob_hash, is_binary, created_at
           )
           VALUES (?, ?, NULL, 1, 'v1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          verId,
          docId,
          (input.aiModel || '未指定').trim() || '未指定',
          input.prompt || '',
          input.note || '',
          contentText,
          input.renderedHtml || '',
          safeFileName,
          fileExt,
          input.mimeType || 'text/markdown; charset=utf-8',
          buf.length,
          blobHash,
          input.isBinary ? 1 : 0,
          now
        );
      this.linkCapture(input.collectionId, docId, input.projectId);
    });

    return { docId, verId };
  }

  addVersionToDocument(input: AddVersionInput): VersionItem {
    const contentText = input.contentText || '';
    const fileExt = input.fileExt || '.md';
    const buf = input.fileBuffer || Buffer.from(contentText, 'utf8');

    const verId = this.withTransaction(() => {
      const { hash: blobHash } = this.saveBlobDetailed(buf);
      const doc = this.db
        .prepare('SELECT id, title, version_locked FROM documents WHERE id = ? AND deleted_at IS NULL')
        .get(input.documentId) as { id: string; title: string; version_locked: number } | undefined;
      if (!doc) throw new Error('文档不存在');

        const now = input.createdAt || new Date().toISOString();
        const nextVerId = newId('ver_');
        const meta = this.computeNextVersionMeta(input.documentId, input.parentVersionId ?? null);
        const versionLabel = input.versionLabelOverride || meta.versionLabel;
        const safeFileName = input.fileName || `${sanitizeFileName(doc.title)}_${versionLabel}${fileExt}`;
        // Lock the delivery version independently of incoming AI, file and manual revisions.
        const setAsCurrent = !doc.version_locked && input.setAsCurrent !== false;
        const hasSourceMeta =
          typeof input.sourceMtimeMs === 'number' &&
          Number.isFinite(input.sourceMtimeMs) &&
          typeof input.sourceSize === 'number' &&
          Number.isFinite(input.sourceSize);

        this.db
          .prepare(
            `INSERT INTO versions (
               id, document_id, parent_version_id, version_number, version_label,
               ai_model, prompt, note, content_text, rendered_html,
               file_name, file_ext, mime_type, file_size, blob_hash, is_binary, created_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextVerId,
            input.documentId,
            meta.resolvedParentId,
            meta.versionNumber,
            versionLabel,
            (input.aiModel || '未指定').trim() || '未指定',
            input.prompt || '',
            input.note || '',
            contentText,
            input.renderedHtml || '',
            safeFileName,
            fileExt,
            input.mimeType || 'text/markdown; charset=utf-8',
            buf.length,
            blobHash,
            input.isBinary ? 1 : 0,
            now
          );

        if (setAsCurrent) {
          if (hasSourceMeta) {
            this.db
              .prepare(
                'UPDATE documents SET current_version_id = ?, source_mtime_ms = ?, source_size = ?, updated_at = ? WHERE id = ?'
              )
              .run(
                nextVerId,
                Math.floor(input.sourceMtimeMs!),
                Math.floor(input.sourceSize!),
                now,
                input.documentId
              );
          } else {
            this.db
              .prepare('UPDATE documents SET current_version_id = ?, updated_at = ? WHERE id = ?')
              .run(nextVerId, now, input.documentId);
          }
        } else if (hasSourceMeta) {
          this.db
            .prepare('UPDATE documents SET source_mtime_ms = ?, source_size = ?, updated_at = ? WHERE id = ?')
            .run(Math.floor(input.sourceMtimeMs!), Math.floor(input.sourceSize!), now, input.documentId);
        } else {
          this.db.prepare('UPDATE documents SET updated_at = ? WHERE id = ?').run(now, input.documentId);
        }

        this.linkCapture(input.collectionId, input.documentId, input.projectId);
        return nextVerId;
      });

    return this.getVersionById(verId)!;
  }

  getVersionById(id: string): (VersionItem & { document_title: string }) | null {
    const row = this.db
      .prepare(
        `SELECT v.*, d.title AS document_title
         FROM versions v
         JOIN documents d ON d.id = v.document_id
         WHERE v.id = ?`
      )
      .get(id) as (VersionItem & { document_title: string }) | undefined;
    return row ? { ...row } : null;
  }

  listDocuments(params: ListFilterParams = {}): DocumentSummary[] {
    const clauses: string[] = ['d.deleted_at IS NULL'];
    const values: (string | number)[] = [];

    if (params.status) {
      clauses.push('d.status = ?');
      values.push(params.status === 'draft' ? 'iterating' : params.status);
    }
    if (params.category) {
      clauses.push('d.category = ?');
      values.push(params.category);
    }
    if (params.starredOnly) {
      clauses.push('d.starred = 1');
    }
    if (params.pinnedOnly) {
      clauses.push('d.pinned = 1');
    }
    if (params.aiModel) {
      clauses.push(
        'EXISTS (SELECT 1 FROM versions vx WHERE vx.document_id = d.id AND vx.deleted_at IS NULL AND vx.ai_model = ?)'
      );
      values.push(params.aiModel);
    }
    if (params.q && params.q.trim()) {
      const like = `%${params.q.trim()}%`;
      clauses.push(`(
        d.title LIKE ? OR d.category LIKE ? OR EXISTS (
          SELECT 1 FROM versions vs WHERE vs.document_id = d.id AND vs.deleted_at IS NULL AND (
            vs.content_text LIKE ? OR vs.prompt LIKE ? OR vs.note LIKE ? OR vs.ai_model LIKE ? OR vs.file_name LIKE ?
          )
        )
      )`);
      values.push(like, like, like, like, like, like, like);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT
           d.*,
           (SELECT COUNT(*) FROM versions vc WHERE vc.document_id = d.id AND vc.deleted_at IS NULL) AS version_count,
           cv.version_label AS current_version_label,
           cv.ai_model AS current_ai_model,
           cv.file_ext AS current_file_ext,
           (cv.pdf_blob_hash IS NOT NULL) AS current_has_pdf,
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
         ORDER BY ${params.starredOnly ? 'd.pinned DESC, ' : ''}d.updated_at DESC`
      )
      .all(...values) as unknown as DocumentSummary[];

    if (rows.length === 0) return [];

    // Collect distinct participating AI models per document in chronological order,
    // placing earlier AIs in front and the last-modified AI at the end.
    const docIds = rows.map((r) => r.id);
    const placeholders = docIds.map(() => '?').join(',');
    const modelRows = this.db
      .prepare(
        `SELECT document_id, ai_model
         FROM versions
         WHERE document_id IN (${placeholders}) AND deleted_at IS NULL
         ORDER BY created_at ASC, version_number ASC`
      )
      .all(...docIds) as { document_id: string; ai_model: string }[];

    const byDoc = new Map<string, string[]>();
    for (const mr of modelRows) {
      const m = (mr.ai_model || '').trim();
      if (!m) continue;
      if (!byDoc.has(mr.document_id)) byDoc.set(mr.document_id, []);
      byDoc.get(mr.document_id)!.push(m);
    }

    return rows.map((r) => {
      const latestAi = (r.latest_ai_model || r.current_ai_model || '未指定').trim() || '未指定';
      const history = byDoc.get(r.id) || [];
      const earlier: string[] = [];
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

  private buildMatchedExcerpt(contentText: string | null | undefined, query: string): string {
    const raw = String(contentText || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    const q = query.trim();
    if (!q) return raw.slice(0, 200);

    const idx = raw.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) return raw.slice(0, 200);

    const start = Math.max(0, idx - 42);
    const end = Math.min(raw.length, idx + q.length + 128);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < raw.length ? '…' : '';
    return `${prefix}${raw.slice(start, end).trim()}${suffix}`;
  }

  listTimeline(params: ListFilterParams = {}): TimelineItem[] {
    const clauses: string[] = ['d.deleted_at IS NULL', 'v.deleted_at IS NULL'];
    const values: (string | number)[] = [];
    const trimmedQ = (params.q || '').trim();

    if (params.aiModel) {
      clauses.push('v.ai_model = ?');
      values.push(params.aiModel);
    }
    if (params.status) {
      clauses.push('d.status = ?');
      values.push(params.status === 'draft' ? 'iterating' : params.status);
    }
    if (params.category) {
      clauses.push('d.category = ?');
      values.push(params.category);
    }
    if (params.starredOnly) {
      clauses.push('d.starred = 1');
    }
    if (params.pinnedOnly) {
      clauses.push('d.pinned = 1');
    }
    if (trimmedQ) {
      const like = `%${trimmedQ}%`;
      clauses.push(
        '(d.title LIKE ? OR v.content_text LIKE ? OR v.prompt LIKE ? OR v.note LIKE ? OR v.ai_model LIKE ? OR v.file_name LIKE ?)'
      );
      values.push(like, like, like, like, like, like);
    }

    const limit = Math.min(Number(params.limit) || 200, 500);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const excerptSelect = trimmedQ ? 'v.content_text AS excerpt' : 'SUBSTR(v.content_text, 1, 200) AS excerpt';
    const rows = this.db
      .prepare(
        `SELECT
           v.id, v.document_id, v.parent_version_id, v.version_number, v.version_label,
           v.ai_model, v.prompt, v.note, v.file_name, v.file_ext, v.mime_type, v.file_size, v.is_binary, v.created_at,
           ${excerptSelect},
           d.title AS document_title, d.status AS document_status, d.category AS document_category,
           d.current_version_id AS document_current_version_id, d.starred AS document_starred, d.pinned AS document_pinned,
           (SELECT COUNT(*) FROM versions vc WHERE vc.document_id = d.id AND vc.deleted_at IS NULL) AS document_version_count
         FROM versions v
         JOIN documents d ON d.id = v.document_id
         ${where}
         ORDER BY v.created_at DESC, v.version_number DESC
         LIMIT ?`
      )
      .all(...values, limit) as unknown as TimelineItem[];

    return rows.map((r) => ({
      ...r,
      excerpt: trimmedQ ? this.buildMatchedExcerpt(r.excerpt, trimmedQ) : r.excerpt,
    }));
  }

  getDocumentWithVersions(docId: string): DocumentDetail | null {
    const doc = this.db.prepare('SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL').get(docId) as
      | Omit<DocumentDetail, 'versions'>
      | undefined;
    if (!doc) return null;

    const versions = this.db
      .prepare('SELECT * FROM versions WHERE document_id = ? AND deleted_at IS NULL ORDER BY version_number ASC, created_at ASC')
      .all(docId) as unknown as VersionItem[];

    return { ...doc, versions: versions.map((v) => ({ ...v })) };
  }

  updateDocument(
    docId: string,
    patch: Partial<{ title: string; category: string; status: string; starred: boolean; pinned: boolean; current_version_id: string; version_locked: boolean }>
  ): DocumentDetail | null {
    return this.withTransaction(() => {
      const doc = this.db.prepare('SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL').get(docId) as
        | Omit<DocumentDetail, 'versions'>
        | undefined;
      if (!doc) return null;

      const title = patch.title !== undefined ? String(patch.title).trim() || doc.title : doc.title;
      const category = patch.category !== undefined ? String(patch.category).trim() || '默认' : doc.category;
      const status =
        patch.status === 'draft' ? 'iterating' : patch.status && ['iterating', 'final'].includes(patch.status) ? patch.status : doc.status;
      let starred = patch.starred !== undefined ? (patch.starred ? 1 : 0) : Number(Boolean(doc.starred));
      let pinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : Number(Boolean(doc.pinned));

      // Enforce invariant: a document must be favorited (starred=1) before it can be pinned (pinned=1);
      // removing from favorites automatically clears pinned.
      if (patch.starred === false) {
        starred = 0;
        pinned = 0;
      } else if (pinned === 1 && starred === 0) {
        throw new Error('请先收藏文档，再设为置顶收藏');
      }

      const target = patch.current_version_id ?? doc.current_version_id;
      if (patch.current_version_id !== undefined && !this.db.prepare(
        'SELECT 1 FROM versions WHERE id = ? AND document_id = ? AND deleted_at IS NULL'
      ).get(target, docId)) return null;

      const locked = patch.version_locked === undefined ? doc.version_locked : Number(Boolean(patch.version_locked));
      const onlyBookmarkPatch =
        patch.title === undefined &&
        patch.category === undefined &&
        patch.status === undefined &&
        patch.current_version_id === undefined &&
        patch.version_locked === undefined;
      const nextUpdatedAt = onlyBookmarkPatch ? doc.updated_at : new Date().toISOString();
      this.db.prepare(
        'UPDATE documents SET title = ?, category = ?, status = ?, starred = ?, pinned = ?, current_version_id = ?, version_locked = ?, updated_at = ? WHERE id = ?'
      ).run(title, category, status, starred, pinned, target, locked, nextUpdatedAt, docId);

      return this.getDocumentWithVersions(docId);
    });
  }

  updateVersionMeta(
    verId: string,
    patch: Partial<{ ai_model: string; prompt: string; note: string; version_label: string }>
  ): VersionItem | null {
    return this.withTransaction(() => {
      const ver = this.db.prepare('SELECT * FROM versions WHERE id = ?').get(verId) as VersionItem | undefined;
      if (!ver) return null;

      const aiModel = patch.ai_model !== undefined ? String(patch.ai_model).trim() || '未指定' : ver.ai_model;
      const prompt = patch.prompt !== undefined ? String(patch.prompt) : ver.prompt;
      const note = patch.note !== undefined ? String(patch.note) : ver.note;
      const versionLabel =
        patch.version_label !== undefined ? String(patch.version_label).trim() || ver.version_label : ver.version_label;

      this.db
        .prepare('UPDATE versions SET ai_model = ?, prompt = ?, note = ?, version_label = ? WHERE id = ?')
        .run(aiModel, prompt, note, versionLabel, verId);

      return this.getVersionById(verId);
    });
  }

  attachPdfToVersion(verId: string, pdfBuffer: Buffer): VersionItem | null {
    const existing = this.getVersionById(verId);
    if (!existing) return null;
    const prevHash = existing.pdf_blob_hash || null;
    this.withTransaction(() => {
      const { hash: pdfHash } = this.saveBlobDetailed(pdfBuffer);
      this.db
        .prepare('UPDATE versions SET pdf_blob_hash = ?, pdf_size = ? WHERE id = ?')
        .run(pdfHash, pdfBuffer.length, verId);
      if (prevHash && prevHash !== pdfHash) {
        this.scheduleBlobCleanup(prevHash);
      }
    });
    return this.getVersionById(verId);
  }

  removePdfFromVersion(verId: string): VersionItem | null {
    const existing = this.getVersionById(verId);
    if (!existing) return null;
    const prevHash = existing.pdf_blob_hash || null;
    this.withTransaction(() => {
      this.db
        .prepare('UPDATE versions SET pdf_blob_hash = NULL, pdf_size = 0 WHERE id = ?')
        .run(verId);
      if (prevHash) {
        this.scheduleBlobCleanup(prevHash);
      }
    });
    return this.getVersionById(verId);
  }

  deleteVersion(verId: string): {
    deleted: boolean;
    documentDeleted?: boolean;
    documentId?: string;
    fallbackVersionId?: string;
  } {
    return this.withTransaction(() => {
      const ver = this.db
        .prepare('SELECT * FROM versions WHERE id = ? AND deleted_at IS NULL')
        .get(verId) as VersionItem | undefined;
      if (!ver) return { deleted: false };

      const now = new Date().toISOString();
      const siblings = this.db
        .prepare(
          'SELECT id FROM versions WHERE document_id = ? AND id != ? AND deleted_at IS NULL ORDER BY created_at DESC, version_number DESC'
        )
        .all(ver.document_id, verId) as { id: string }[];

      if (siblings.length === 0) {
        // Soft-delete the whole document while keeping its last version intact so restoring brings back everything
        this.db.prepare('UPDATE documents SET deleted_at = ? WHERE id = ?').run(now, ver.document_id);
        return { deleted: true, documentDeleted: true, documentId: ver.document_id };
      }

      this.db.prepare('UPDATE versions SET deleted_at = ? WHERE id = ?').run(now, verId);

      const doc = this.db.prepare('SELECT current_version_id FROM documents WHERE id = ?').get(ver.document_id) as
        | { current_version_id: string | null }
        | undefined;
      if (doc && doc.current_version_id === verId) {
        this.db
          .prepare('UPDATE documents SET current_version_id = ?, version_locked = 0 WHERE id = ?')
          .run(siblings[0].id, ver.document_id);
      }

      return {
        deleted: true,
        documentDeleted: false,
        documentId: ver.document_id,
        fallbackVersionId: siblings[0].id,
      };
    });
  }

  deleteDocument(docId: string): boolean {
    return this.withTransaction(() => {
      const now = new Date().toISOString();
      const info = this.db
        .prepare('UPDATE documents SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
        .run(now, docId);
      return Number(info.changes) > 0;
    });
  }

  listTrash(): TrashItem[] {
    const trashedDocs = this.db
      .prepare(
        `SELECT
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
         WHERE d.deleted_at IS NOT NULL`
      )
      .all() as {
      id: string;
      title: string;
      deleted_at: string;
      version_count: number;
      latest_ai_model: string | null;
      latest_note: string | null;
      latest_file_ext: string | null;
    }[];

    const trashedVers = this.db
      .prepare(
        `SELECT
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
         WHERE v.deleted_at IS NOT NULL AND d.deleted_at IS NULL`
      )
      .all() as {
      id: string;
      document_id: string;
      version_label: string;
      ai_model: string;
      note: string;
      file_ext: string;
      deleted_at: string;
      document_title: string;
    }[];

    const items: TrashItem[] = [
      ...trashedDocs.map((d) => ({
        kind: 'document' as const,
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
        kind: 'version' as const,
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

  restoreDocument(docId: string): DocumentDetail | null {
    return this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT id, current_version_id FROM documents WHERE id = ? AND deleted_at IS NOT NULL')
        .get(docId) as { id: string; current_version_id: string | null } | undefined;
      if (!existing) return null;

      const now = new Date().toISOString();
      this.db.prepare('UPDATE documents SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, docId);

      // Ensure at least one version is active (in case all versions were individually trashed before doc was trashed)
      const activeCount = this.db
        .prepare('SELECT COUNT(*) AS c FROM versions WHERE document_id = ? AND deleted_at IS NULL')
        .get(docId) as { c: number };
      if (activeCount.c === 0) {
        this.db.prepare('UPDATE versions SET deleted_at = NULL WHERE document_id = ?').run(docId);
      }

      const latest = this.getLatestVersionForDocument(docId);
      if (latest) {
        const curOk = existing.current_version_id
          ? this.db
              .prepare('SELECT id FROM versions WHERE id = ? AND deleted_at IS NULL')
              .get(existing.current_version_id)
          : null;
        if (!curOk) {
          this.db.prepare('UPDATE documents SET current_version_id = ?, version_locked = 0 WHERE id = ?').run(latest.id, docId);
        }
      }

      return this.getDocumentWithVersions(docId);
    });
  }

  restoreVersion(verId: string): VersionItem | null {
    return this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT id, document_id FROM versions WHERE id = ? AND deleted_at IS NOT NULL')
        .get(verId) as { id: string; document_id: string } | undefined;
      if (!existing) return null;

      const now = new Date().toISOString();
      this.db.prepare('UPDATE versions SET deleted_at = NULL WHERE id = ?').run(verId);
      this.db
        .prepare('UPDATE documents SET deleted_at = NULL, updated_at = ? WHERE id = ?')
        .run(now, existing.document_id);

      return this.getVersionById(verId);
    });
  }

  cleanupUnreferencedBlobs(options?: { minAgeMs?: number; allowDuringRestoreReopen?: boolean }): number {
    assertDataDirWritable(this.dataDir, {
      allowDuringReopen: Boolean(options?.allowDuringRestoreReopen),
    });
    const minAgeMs = Math.max(0, Number(options?.minAgeMs) || 0);
    const tmpMinAgeMs = Math.max(minAgeMs, 60_000);
    const rows = this.db.prepare('SELECT blob_hash, pdf_blob_hash FROM versions').all() as {
      blob_hash: string | null;
      pdf_blob_hash: string | null;
    }[];
    const used = new Set<string>();
    for (const r of rows) {
      if (r.blob_hash) used.add(r.blob_hash);
      if (r.pdf_blob_hash) used.add(r.pdf_blob_hash);
    }
    const hasWorkSources = this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_sources'")
      .get();
    if (hasWorkSources) {
      const cols = new Set(
        (this.db.prepare('PRAGMA table_info(work_sources)').all() as { name: string }[]).map((c) => c.name)
      );
      if (cols.has('blob_hash')) {
        const srcRows = this.db.prepare('SELECT blob_hash FROM work_sources').all() as {
          blob_hash: string | null;
        }[];
        for (const r of srcRows) {
          if (r.blob_hash) used.add(r.blob_hash);
        }
      }
    }

    let removed = 0;
    const nowMs = Date.now();
    try {
      for (const name of fs.readdirSync(this.blobsDir)) {
        const full = path.join(this.blobsDir, name);
        // Never remove an in-flight atomic temp file; only prune stale orphaned .tmp files
        if (name.endsWith('.tmp')) {
          try {
            if (nowMs - fs.statSync(full).mtimeMs >= tmpMinAgeMs) {
              fs.rmSync(full, { force: true });
            }
          } catch {
            // ignore
          }
          continue;
        }
        if (!used.has(name)) {
          if (minAgeMs > 0) {
            try {
              if (nowMs - fs.statSync(full).mtimeMs < minAgeMs) {
                continue;
              }
            } catch {
              continue;
            }
          }
          fs.rmSync(full, { force: true });
          removed++;
        }
      }
    } catch {
      // ignore fs cleanup error
    }
    return removed;
  }

  permanentlyDeleteDocument(docId: string): boolean {
    const deleted = this.withTransaction(() => {
      const info = this.db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
      return Number(info.changes) > 0;
    });
    if (deleted) {
      this.cleanupUnreferencedBlobs();
      return true;
    }
    return false;
  }

  permanentlyDeleteVersion(verId: string): boolean {
    const deleted = this.withTransaction(() => {
      const ver = this.db.prepare('SELECT id, document_id, parent_version_id FROM versions WHERE id = ?').get(verId) as
        | { id: string; document_id: string; parent_version_id: string | null }
        | undefined;
      if (!ver) return false;

      this.db
        .prepare('UPDATE versions SET parent_version_id = ? WHERE parent_version_id = ?')
        .run(ver.parent_version_id, verId);
      const info = this.db.prepare('DELETE FROM versions WHERE id = ?').run(verId);
      const remaining = this.db
        .prepare('SELECT COUNT(*) AS c FROM versions WHERE document_id = ?')
        .get(ver.document_id) as { c: number };
      if (remaining.c === 0) {
        this.db.prepare('DELETE FROM documents WHERE id = ?').run(ver.document_id);
      }
      return Number(info.changes) > 0;
    });

    if (deleted) {
      this.cleanupUnreferencedBlobs();
    }
    return deleted;
  }

  emptyTrash(): number {
    const total = this.withTransaction(() => {
      const docInfo = this.db.prepare('DELETE FROM documents WHERE deleted_at IS NOT NULL').run();
      const verInfo = this.db.prepare('DELETE FROM versions WHERE deleted_at IS NOT NULL').run();
      return Number(docInfo.changes) + Number(verInfo.changes);
    });
    if (total > 0) {
      this.cleanupUnreferencedBlobs();
    }
    return total;
  }

  clearSampleDocuments(): number {
    const removed = this.withTransaction(() => {
      const info = this.db.prepare('DELETE FROM documents WHERE is_sample = 1').run();
      return Number(info.changes);
    });
    if (removed > 0) {
      this.cleanupUnreferencedBlobs();
    }
    return removed;
  }

  getFacets(): Facets {
    const models = this.db
      .prepare(
        `SELECT v.ai_model AS name, COUNT(DISTINCT v.document_id) AS count
         FROM versions v
         JOIN documents d ON d.id = v.document_id
         WHERE d.deleted_at IS NULL AND v.deleted_at IS NULL
         GROUP BY v.ai_model
         ORDER BY count DESC, v.ai_model ASC`
      )
      .all() as { name: string; count: number }[];

    const categories = this.db
      .prepare(
        'SELECT category AS name, COUNT(*) AS count FROM documents WHERE deleted_at IS NULL GROUP BY category ORDER BY count DESC, category ASC'
      )
      .all() as { name: string; count: number }[];

    const stats = this.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL) AS total_documents,
           (SELECT COUNT(*) FROM versions v JOIN documents d ON d.id = v.document_id WHERE d.deleted_at IS NULL AND v.deleted_at IS NULL) AS total_versions,
           (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND status = 'final') AS final_documents,
           (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND starred = 1) AS starred_documents,
           (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND pinned = 1) AS pinned_documents,
           (SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND is_sample = 1) AS sample_documents,
           (
             (SELECT COUNT(*) FROM documents WHERE deleted_at IS NOT NULL) +
             (SELECT COUNT(*) FROM versions v JOIN documents d ON d.id = v.document_id WHERE v.deleted_at IS NOT NULL AND d.deleted_at IS NULL)
           ) AS trash_count`
      )
      .get() as Facets['stats'];

    return {
      models: models.map((m) => ({ ...m })),
      categories: categories.map((c) => ({ ...c })),
      stats: { ...stats },
    };
  }

  findDocumentBySourcePath(
    sourcePath: string
  ): { id: string; title: string; source_mtime_ms: number | null; source_size: number | null } | undefined {
    return this.db
      .prepare(
        'SELECT id, title, source_mtime_ms, source_size FROM documents WHERE source_path = ? AND deleted_at IS NULL'
      )
      .get(sourcePath) as
      | { id: string; title: string; source_mtime_ms: number | null; source_size: number | null }
      | undefined;
  }

  listSourcePathIndex(): Map<
    string,
    { id: string; source_mtime_ms: number | null; source_size: number | null }
  > {
    const rows = this.db
      .prepare(
        'SELECT id, source_path, source_mtime_ms, source_size FROM documents WHERE source_path IS NOT NULL AND deleted_at IS NULL'
      )
      .all() as {
      id: string;
      source_path: string;
      source_mtime_ms: number | null;
      source_size: number | null;
    }[];
    const map = new Map<
      string,
      { id: string; source_mtime_ms: number | null; source_size: number | null }
    >();
    for (const r of rows) {
      map.set(r.source_path, {
        id: r.id,
        source_mtime_ms: r.source_mtime_ms,
        source_size: r.source_size,
      });
    }
    return map;
  }

  updateDocumentSourceMeta(docId: string, sourceMtimeMs: number | null, sourceSize: number | null): void {
    this.withTransaction(() => {
      this.db
        .prepare('UPDATE documents SET source_mtime_ms = ?, source_size = ? WHERE id = ?')
        .run(
          typeof sourceMtimeMs === 'number' && Number.isFinite(sourceMtimeMs) ? Math.floor(sourceMtimeMs) : null,
          typeof sourceSize === 'number' && Number.isFinite(sourceSize) ? Math.floor(sourceSize) : null,
          docId
        );
    });
  }

  findDocumentByTitle(title: string): { id: string; title: string } | undefined {
    const trimmed = (title || '').trim();
    if (!trimmed) return undefined;
    return this.db
      .prepare(
        'SELECT id, title FROM documents WHERE LOWER(TRIM(title)) = LOWER(?) AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1'
      )
      .get(trimmed) as { id: string; title: string } | undefined;
  }

  touchSyncSignal(event: {
    type: string;
    documentId?: string;
    versionId?: string;
    title?: string;
    versionLabel?: string;
    source?: string;
  }): void {
    try {
      const sigPath = path.join(this.dataDir, '.sync-signal');
      const tmpPath = `${sigPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify({ ...event, ts: Date.now() }), 'utf8');
      fs.renameSync(tmpPath, sigPath);
    } catch {
      // ignore signal write failure
    }
  }

  getLatestVersionForDocument(docId: string): VersionItem | undefined {
    return this.db
      .prepare(
        'SELECT * FROM versions WHERE document_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, version_number DESC LIMIT 1'
      )
      .get(docId) as VersionItem | undefined;
  }

  /**
   * Exports all documents, versions, attached PDFs, projects/collections, and workflow tasks/sources
   * cleanly into human-readable folders so user data is never locked inside SQLite.
   */
  exportAllToFolderDetailed(destDir: string): {
    documents: number;
    versions: number;
    pdfs: number;
    projects: number;
    collections: number;
    tasks: number;
    sources: number;
    missingFiles: number;
  } {
    fs.mkdirSync(destDir, { recursive: true });
    const docs = this.db
      .prepare('SELECT id FROM documents WHERE deleted_at IS NULL ORDER BY updated_at DESC')
      .all() as { id: string }[];
    let docCount = 0;
    let verCount = 0;
    let pdfCount = 0;
    const missingItems: { kind: 'version' | 'pdf' | 'source'; title: string; detail: string }[] = [];
    const plainTextExts = new Set(['.md', '.markdown', '.txt', '.json', '.csv', '.ts', '.tsx', '.js', '.py', '.html', '.css', '.yml', '.yaml']);

    for (const { id } of docs) {
      const detail = this.getDocumentWithVersions(id);
      if (!detail) continue;
      const folderName = `${sanitizeFileName(detail.title)}_${detail.id.slice(-4)}`;
      const docDir = path.join(destDir, folderName);
      fs.mkdirSync(docDir, { recursive: true });

      const manifestVersions = detail.versions.map((v) => {
        const ext = v.file_ext || '.md';
        const baseName = `${sanitizeFileName(v.version_label)}_${sanitizeFileName(v.ai_model)}`;
        let exportedFile = `${baseName}${ext}`;
        let originalMissing = false;
        const blob = this.readBlob(v.blob_hash);
        if (blob) {
          fs.writeFileSync(path.join(docDir, exportedFile), blob);
        } else {
          originalMissing = true;
          missingItems.push({
            kind: 'version',
            title: detail.title,
            detail: `${v.version_label} (${v.file_name || exportedFile}) 原始文件缺失`,
          });
          if (plainTextExts.has(ext.toLowerCase()) && !v.is_binary) {
            fs.writeFileSync(path.join(docDir, exportedFile), v.content_text || '', 'utf8');
          } else {
            exportedFile = `${baseName}.missing-original.txt`;
            const fallbackBody = [
              `[墨序导出提示] 原件文件 (${v.file_name || ext}) 在本地快照仓中缺失，以下为已索引的纯文本提取内容：`,
              '',
              v.content_text || '(无可用纯文本内容)',
            ].join('\n');
            fs.writeFileSync(path.join(docDir, exportedFile), fallbackBody, 'utf8');
          }
        }
        verCount++;

        let pdfFileName: string | null = null;
        let pdfMissing = false;
        if (v.pdf_blob_hash) {
          const pdfBuf = this.readBlob(v.pdf_blob_hash);
          if (pdfBuf) {
            pdfFileName = `${baseName}${ext.toLowerCase() === '.pdf' ? '_attached' : ''}.pdf`;
            fs.writeFileSync(path.join(docDir, pdfFileName), pdfBuf);
            pdfCount++;
          } else {
            pdfMissing = true;
            missingItems.push({
              kind: 'pdf',
              title: detail.title,
              detail: `${v.version_label} 附属 PDF 快照缺失`,
            });
          }
        }

        return {
          id: v.id,
          version_label: v.version_label,
          parent_version_id: v.parent_version_id,
          ai_model: v.ai_model,
          prompt: v.prompt,
          note: v.note,
          file_name: v.file_name,
          exported_file: exportedFile,
          ...(originalMissing ? { original_missing: true } : {}),
          ...(pdfFileName ? { pdf_file: pdfFileName } : {}),
          ...(pdfMissing ? { pdf_missing: true } : {}),
          created_at: v.created_at,
        };
      });

      const manifest = {
        id: detail.id,
        title: detail.title,
        category: detail.category,
        status: detail.status,
        current_version_id: detail.current_version_id,
        version_locked: detail.version_locked,
        created_at: detail.created_at,
        updated_at: detail.updated_at,
        versions: manifestVersions,
      };
      fs.writeFileSync(path.join(docDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
      docCount++;
    }

    // Export Projects & Collections structure when present
    const library = this.getLibrary();
    if (library.projects.length > 0 || library.collections.length > 0) {
      const projDir = path.join(destDir, '_projects');
      fs.mkdirSync(projDir, { recursive: true });
      fs.writeFileSync(path.join(projDir, 'library.json'), JSON.stringify(library, null, 2), 'utf8');

      const lines: string[] = ['# 项目空间与资料集目录', ''];
      for (const proj of library.projects) {
        lines.push(`## ${proj.name}`);
        if (proj.description) lines.push('', proj.description);
        const projCols = library.collections.filter((c) => c.project_id === proj.id);
        const inCollection = new Set<string>();
        for (const col of projCols) {
          const colMembers = library.members.filter((m) => m.collection_id === col.id);
          lines.push('', `### 资料集：${col.name}（${colMembers.length} 篇）`);
          if (col.description) lines.push(col.description);
          for (const m of colMembers) {
            inCollection.add(m.document_id);
            lines.push(`- ${m.title}（${m.ai_model}${m.fixed_label ? ` · 固定 ${m.fixed_label}` : ''}）`);
          }
        }
        const directDocs = library.projectMembers.filter(
          (pm) => pm.project_id === proj.id && !inCollection.has(pm.document_id)
        );
        if (directDocs.length > 0) {
          lines.push('', `### 未归类文档（${directDocs.length} 篇）`);
          for (const m of directDocs) {
            lines.push(`- ${m.title}（${m.ai_model}）`);
          }
        }
        lines.push('');
      }
      const standalone = library.collections.filter((c) => !c.project_id);
      if (standalone.length > 0) {
        lines.push('## 独立资料集', '');
        for (const col of standalone) {
          const colMembers = library.members.filter((m) => m.collection_id === col.id);
          lines.push(`### ${col.name}（${colMembers.length} 篇）`);
          for (const m of colMembers) {
            lines.push(`- ${m.title}（${m.ai_model}${m.fixed_label ? ` · 固定 ${m.fixed_label}` : ''}）`);
          }
          lines.push('');
        }
      }
      fs.writeFileSync(path.join(projDir, 'README.md'), lines.join('\n'), 'utf8');
    }

    // Export AI Workflow tasks, templates & original source attachments when present
    const work = workIndex(this.db);
    let sourceCount = 0;
    if (work.tasks.length > 0 || work.templates.length > 0) {
      const wfDir = path.join(destDir, '_workflows');
      fs.mkdirSync(wfDir, { recursive: true });
      if (work.templates.length > 0) {
        fs.writeFileSync(
          path.join(wfDir, 'templates.json'),
          JSON.stringify(work.templates, null, 2),
          'utf8'
        );
      }
      for (const row of work.tasks) {
        let task;
        try {
          task = workTask(this.db, row.id);
        } catch {
          continue;
        }
        const taskDir = path.join(wfDir, `${sanitizeFileName(task.title)}_${task.id.slice(-4)}`);
        fs.mkdirSync(taskDir, { recursive: true });
        fs.writeFileSync(path.join(taskDir, 'task.json'), JSON.stringify(task, null, 2), 'utf8');

        const md: string[] = [
          `# ${task.title}`,
          '',
          `- 模型：${task.model}`,
          `- 阶段：${task.finished ? '已完成' : task.phase}`,
          `- 更新时间：${task.updated}`,
        ];
        if (task.goal) md.push('', '## 原始需求', '', task.goal);
        if (task.decisions) md.push('', '## 已确认方案', '', task.decisions);
        if (task.next) md.push('', '## 下一步', '', task.next);
        if (task.plan.length > 0) {
          md.push('', '## 协作编排');
          task.plan.forEach((group, gi) => {
            md.push(
              `- 第 ${gi + 1} 组：${group.map((s) => `${s.name}（${s.model} · ${s.format}）`).join(' / ')}`
            );
          });
        }
        if (task.history.length > 0) {
          md.push('', '## 记录与接力历史');
          for (const e of task.history) {
            md.push('', `### [${e.kind}] ${e.model} · ${e.at}`, '', e.text);
            if (e.next) md.push('', `> 下一步：${e.next}`);
          }
        }
        fs.writeFileSync(path.join(taskDir, 'task.md'), md.join('\n'), 'utf8');

        if (task.sources.length > 0) {
          const srcDir = path.join(taskDir, 'sources');
          fs.mkdirSync(srcDir, { recursive: true });
          task.sources.forEach((s, idx) => {
            try {
              const bytes = sourceBytes(this, s.id);
              fs.writeFileSync(path.join(srcDir, `${idx + 1}-${sanitizeFileName(s.name)}`), bytes);
              sourceCount++;
            } catch {
              missingItems.push({
                kind: 'source',
                title: task.title,
                detail: `原始资料「${s.name}」快照缺失`,
              });
            }
          });
        }
      }
    }

    if (missingItems.length > 0) {
      fs.writeFileSync(
        path.join(destDir, '_export-warnings.json'),
        JSON.stringify({ missingCount: missingItems.length, items: missingItems }, null, 2),
        'utf8'
      );
    }

    return {
      documents: docCount,
      versions: verCount,
      pdfs: pdfCount,
      projects: library.projects.length,
      collections: library.collections.length,
      tasks: work.tasks.length,
      sources: sourceCount,
      missingFiles: missingItems.length,
    };
  }

  exportAllToFolder(destDir: string): number {
    return this.exportAllToFolderDetailed(destDir).documents;
  }

  seedInitialSamplesIfNeeded(): void {
    this.withTransaction(() => {
      const row = this.db.prepare("SELECT value FROM meta WHERE key = 'seeded_v1'").get();
      if (row) return;

      const now = Date.now();
    const min = (m: number) => new Date(now - m * 60 * 1000).toISOString();
    const hr = (h: number) => new Date(now - h * 3600 * 1000).toISOString();

    const s1 = this.createDocumentWithVersion({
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

    const s1v2 = this.addVersionToDocument({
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

    this.addVersionToDocument({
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
打磨独立桌面端，加入系统托盘、全局热键一键收录与 Word 直开自动存版。`,
    });

    const s1v3 = this.addVersionToDocument({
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
3. 本地目录实时监听防覆盖 + 批量散乱文件智能归并`,
    });
    this.db.prepare('UPDATE documents SET current_version_id = ?, starred = 1, pinned = 1 WHERE id = ?').run(s1v3.id, s1.docId);

    const s2 = this.createDocumentWithVersion({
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

    this.addVersionToDocument({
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

    this.createDocumentWithVersion({
      title: '技术文档排版与术语校对 Prompt 模板',
      category: '提示词库',
      status: 'iterating',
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

    this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded_v1', '1')").run();
    });
  }

  /**
   * Re-parses previously archived Office (.docx / .xlsx / .pptx) versions once when the
   * built-in parser gains new capabilities (e.g. Word OMML equation rendering, Excel/PPT preview),
   * reading from untouched original blobs so existing documents immediately upgrade without re-importing.
   */
  async reparseStoredOfficeVersionsIfNeeded(
    parseFn: (buffer: Buffer, fileName: string) => Promise<{ contentText: string; renderedHtml: string }>
  ): Promise<number> {
    const TARGET_PARSER_VERSION = 2;
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'parser_version'").get() as
      | { value: string }
      | undefined;
    if (row && Number(row.value) >= TARGET_PARSER_VERSION) {
      return 0;
    }

    const targets = this.db
      .prepare(
        "SELECT id, file_name, file_ext, blob_hash FROM versions WHERE LOWER(file_ext) IN ('.docx', '.xlsx', '.pptx')"
      )
      .all() as { id: string; file_name: string; file_ext: string; blob_hash: string }[];

    const updateStmt = this.db.prepare(
      'UPDATE versions SET content_text = ?, rendered_html = ? WHERE id = ?'
    );

    let updated = 0;
    for (const item of targets) {
      const buf = this.readBlob(item.blob_hash);
      if (!buf) continue;
      try {
        const parsed = await parseFn(buf, item.file_name || `document${item.file_ext}`);
        this.withTransaction(() => {
          updateStmt.run(parsed.contentText, parsed.renderedHtml, item.id);
        });
        updated++;
      } catch (err) {
        console.warn('[ParserUpgrade] skipped version', item.id, err);
      }
    }

    this.withTransaction(() => {
      this.db
        .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('parser_version', ?)")
        .run(String(TARGET_PARSER_VERSION));
    });
    return updated;
  }
}
