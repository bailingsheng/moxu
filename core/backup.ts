import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import type { WorkbenchDatabase } from './database.js';
import { sha256 } from './parser.js';
import type { BackupManifest, RestoreResult } from '../shared/types.js';

export const BACKUP_FORMAT = 'moxu-backup';
export const BACKUP_FORMAT_VERSION = 1;

function escapeSqlString(value: string): string {
  return value.replace(/'/g, "''");
}

function isValidBlobHash(name: string): boolean {
  return /^[a-f0-9]{64}$/i.test(name);
}

function collectReferencedHashes(db: DatabaseSync): Set<string> {
  const used = new Set<string>();
  const verRows = db.prepare('SELECT blob_hash, pdf_blob_hash FROM versions').all() as {
    blob_hash: string | null;
    pdf_blob_hash: string | null;
  }[];
  for (const r of verRows) {
    if (r.blob_hash) used.add(r.blob_hash);
    if (r.pdf_blob_hash) used.add(r.pdf_blob_hash);
  }
  const hasWorkSources = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_sources'")
    .get();
  if (hasWorkSources) {
    const cols = new Set(
      (db.prepare('PRAGMA table_info(work_sources)').all() as { name: string }[]).map((c) => c.name)
    );
    if (cols.has('blob_hash')) {
      const srcRows = db.prepare('SELECT blob_hash FROM work_sources').all() as {
        blob_hash: string | null;
      }[];
      for (const r of srcRows) {
        if (r.blob_hash) used.add(r.blob_hash);
      }
    }
  }
  return used;
}

function collectCounts(db: DatabaseSync): BackupManifest['counts'] {
  const count = (sql: string): number => {
    try {
      const row = db.prepare(sql).get() as { c?: number } | undefined;
      return Number(row?.c || 0);
    } catch {
      return 0;
    }
  };
  return {
    documents: count('SELECT COUNT(*) AS c FROM documents WHERE deleted_at IS NULL'),
    versions: count('SELECT COUNT(*) AS c FROM versions WHERE deleted_at IS NULL'),
    pdfs: count('SELECT COUNT(*) AS c FROM versions WHERE deleted_at IS NULL AND pdf_blob_hash IS NOT NULL'),
    projects: count('SELECT COUNT(*) AS c FROM projects'),
    collections: count('SELECT COUNT(*) AS c FROM collections'),
    tasks: count('SELECT COUNT(*) AS c FROM work_tasks'),
    sources: count('SELECT COUNT(*) AS c FROM work_sources'),
  };
}

/**
 * Computes a lightweight fingerprint of all mutable user data inside SQLite so restore can
 * detect any concurrent write committed by an external connection between snapshot & swap.
 */
function computeDbStateFingerprint(db: DatabaseSync, settingsPath?: string): string {
  const scalar = (sql: string): string => {
    try {
      const row = db.prepare(sql).get() as Record<string, unknown> | undefined;
      if (!row) return '';
      return Object.values(row)
        .map((v) => String(v ?? ''))
        .join(':');
    } catch {
      return '';
    }
  };
  let settingsHash = '';
  if (settingsPath && fs.existsSync(settingsPath)) {
    try {
      settingsHash = sha256(fs.readFileSync(settingsPath));
    } catch {
      settingsHash = 'unreadable';
    }
  }
  return [
    scalar('PRAGMA data_version'),
    scalar('SELECT COUNT(*), COALESCE(MAX(updated_at), ""), COALESCE(MAX(deleted_at), "") FROM documents'),
    scalar('SELECT COUNT(*), COALESCE(MAX(created_at), ""), COALESCE(MAX(deleted_at), ""), COALESCE(SUM(pdf_size), 0) FROM versions'),
    scalar('SELECT COUNT(*), COALESCE(MAX(updated_at), "") FROM projects'),
    scalar('SELECT COUNT(*), COALESCE(MAX(updated_at), "") FROM collections'),
    scalar('SELECT COUNT(*) FROM collection_documents'),
    scalar('SELECT COUNT(*) FROM project_documents'),
    scalar('SELECT COUNT(*), COALESCE(MAX(updated), ""), COALESCE(SUM(rev), 0) FROM work_tasks'),
    scalar('SELECT COUNT(*) FROM work_sources'),
    scalar('SELECT COUNT(*) FROM work_templates'),
    scalar('SELECT COUNT(*), COALESCE(MAX(last_event_at), "") FROM watched_folders'),
    settingsHash,
  ].join('|');
}

function describeAffectedHashes(db: DatabaseSync, hashes: Set<string>, limit = 5): string[] {
  const labels: string[] = [];
  if (hashes.size === 0) return labels;
  try {
    const verRows = db
      .prepare(
        `SELECT d.title, v.version_label, v.blob_hash, v.pdf_blob_hash
         FROM versions v
         LEFT JOIN documents d ON d.id = v.document_id`
      )
      .all() as {
      title: string | null;
      version_label: string;
      blob_hash: string | null;
      pdf_blob_hash: string | null;
    }[];
    for (const r of verRows) {
      if (labels.length >= limit) break;
      const title = r.title || '未命名文档';
      if (r.blob_hash && hashes.has(r.blob_hash)) {
        labels.push(`「${title}」${r.version_label}`);
      }
      if (labels.length < limit && r.pdf_blob_hash && hashes.has(r.pdf_blob_hash)) {
        labels.push(`「${title}」${r.version_label} PDF`);
      }
    }
  } catch {
    // ignore
  }
  try {
    const hasWorkSources = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_sources'")
      .get();
    if (hasWorkSources && labels.length < limit) {
      const srcRows = db.prepare('SELECT name, blob_hash FROM work_sources').all() as {
        name: string;
        blob_hash: string | null;
      }[];
      for (const r of srcRows) {
        if (labels.length >= limit) break;
        if (r.blob_hash && hashes.has(r.blob_hash)) {
          labels.push(`附件「${r.name}」`);
        }
      }
    }
  } catch {
    // ignore
  }
  return labels;
}

function writeFileAtomically(destPath: string, data: Buffer): void {
  const tmpPath = `${destPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, destPath);
  } finally {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // ignore
      }
    }
  }
}

function copyFileAtomically(srcPath: string, destPath: string): void {
  const tmpPath = `${destPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.copyFileSync(srcPath, tmpPath);
    fs.renameSync(tmpPath, destPath);
  } finally {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // ignore
      }
    }
  }
}

function verifyBlobFileHash(filePath: string, expectedHash: string): boolean {
  try {
    const buf = fs.readFileSync(filePath);
    return sha256(buf).toLowerCase() === expectedHash.toLowerCase();
  } catch {
    return false;
  }
}

interface RestoreLockHandle {
  path: string;
  token: string;
  setPhase: (phase: 'packaging' | 'swapping' | 'reopening') => void;
  release: () => void;
}

function acquireRestoreLock(dataDir: string): RestoreLockHandle {
  const lockPath = path.join(dataDir, '.restore.lock');
  const token = crypto.randomBytes(8).toString('hex');
  const writePayload = (phase: 'packaging' | 'swapping' | 'reopening') =>
    JSON.stringify({ pid: process.pid, token, phase, startedAt: Date.now() });

  const tryCreate = () => {
    const fd = fs.openSync(lockPath, 'wx');
    try {
      fs.writeFileSync(fd, writePayload('packaging'), 'utf8');
    } finally {
      fs.closeSync(fd);
    }
  };

  try {
    tryCreate();
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'EEXIST') throw err;
    // Check whether existing lock is stale
    let stale = false;
    try {
      const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number; startedAt?: number };
      const ageMs = typeof existing.startedAt === 'number' ? Date.now() - existing.startedAt : 0;
      if (ageMs > 10 * 60 * 1000) {
        stale = true;
      } else if (typeof existing.pid === 'number' && existing.pid > 0 && existing.pid !== process.pid) {
        try {
          process.kill(existing.pid, 0);
        } catch (killErr) {
          if ((killErr as { code?: string })?.code === 'ESRCH') stale = true;
        }
      }
    } catch {
      stale = true;
    }
    if (!stale) {
      throw new Error('另一个进程或窗口正在执行备份恢复，请稍后再试');
    }
    try {
      fs.rmSync(lockPath, { force: true });
    } catch {
      // ignore
    }
    tryCreate();
  }

  return {
    path: lockPath,
    token,
    setPhase: (phase) => {
      try {
        writeFileAtomically(lockPath, Buffer.from(writePayload(phase), 'utf8'));
      } catch {
        // best-effort phase update
      }
    },
    release: () => {
      try {
        if (fs.existsSync(lockPath)) {
          const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { token?: string };
          if (raw.token === token) fs.rmSync(lockPath, { force: true });
        }
      } catch {
        try {
          fs.rmSync(lockPath, { force: true });
        } catch {
          // ignore
        }
      }
    },
  };
}

/**
 * Builds a validated, WAL-consistent JSZip archive object using file streams for blobs
 * so large binaries are not duplicated simultaneously in memory.
 * Verifies SHA-256 integrity of EVERY referenced blob before writing; optionally supplements
 * missing/damaged blobs from a pre-verified `supplementBlobsDir` (e.g. incoming backup during restore).
 * Fails explicitly if ANY referenced blob remains missing or corrupted.
 */
async function buildVerifiedBackupZip(
  store: WorkbenchDatabase,
  tmpDir: string,
  options?: {
    settingsPath?: string;
    appVersion?: string;
    supplementBlobsDir?: string;
  }
): Promise<{ zip: JSZip; manifest: BackupManifest }> {
  const snapshotPath = path.join(tmpDir, 'workbench.db');
  store.db.exec(`VACUUM INTO '${escapeSqlString(snapshotPath)}'`);

  const snapDb = new DatabaseSync(snapshotPath, { open: true, readOnly: true });
  let schemaVersion = 0;
  let counts: BackupManifest['counts'];
  let usedHashes: Set<string>;
  try {
    const checkRow = snapDb.prepare('PRAGMA integrity_check').get() as
      | { integrity_check?: string }
      | undefined;
    if (checkRow?.integrity_check !== 'ok') {
      throw new Error('数据库完整性校验失败，无法创建完整备份');
    }
    const row = snapDb.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    schemaVersion = row ? Number(row.value) : 0;
    counts = collectCounts(snapDb);
    usedHashes = collectReferencedHashes(snapDb);
  } finally {
    snapDb.close();
  }

  const missingBlobs: string[] = [];
  const corruptBlobs: string[] = [];
  const validBlobs: { hash: string; filePath: string }[] = [];

  for (const hash of Array.from(usedHashes).sort()) {
    if (!isValidBlobHash(hash)) {
      corruptBlobs.push(hash);
      continue;
    }
    const blobPath = path.join(store.blobsDir, hash);
    if (fs.existsSync(blobPath) && verifyBlobFileHash(blobPath, hash)) {
      validBlobs.push({ hash, filePath: blobPath });
      continue;
    }
    // Check verified supplement directory (e.g. incoming backup healing a damaged local blob)
    if (options?.supplementBlobsDir) {
      const supPath = path.join(options.supplementBlobsDir, hash);
      if (fs.existsSync(supPath) && verifyBlobFileHash(supPath, hash)) {
        validBlobs.push({ hash, filePath: supPath });
        continue;
      }
    }
    if (!fs.existsSync(blobPath)) {
      missingBlobs.push(hash);
    } else {
      corruptBlobs.push(hash);
    }
  }

  if (missingBlobs.length > 0 || corruptBlobs.length > 0) {
    const parts: string[] = [];
    if (missingBlobs.length > 0) parts.push(`缺失 ${missingBlobs.length} 个引用原件`);
    if (corruptBlobs.length > 0) parts.push(`损坏 ${corruptBlobs.length} 个引用原件（哈希校验不匹配）`);
    const badSet = new Set([...missingBlobs, ...corruptBlobs]);
    let affected: string[] = [];
    try {
      const inspectDb = new DatabaseSync(snapshotPath, { open: true, readOnly: true });
      try {
        affected = describeAffectedHashes(inspectDb, badSet, 5);
      } finally {
        inspectDb.close();
      }
    } catch {
      // ignore
    }
    const detail = affected.length > 0 ? `；涉及：${affected.join('、')}${badSet.size > affected.length ? ' 等' : ''}` : '';
    throw new Error(
      `完整备份校验未通过：${parts.join('，')}${detail}（其余 ${validBlobs.length} 个完好原件仍保留在当前资料库）。请先排查或修复本地文件仓后再操作。`
    );
  }

  const zip = new JSZip();
  zip.file('workbench.db', fs.createReadStream(snapshotPath), {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  for (const { hash, filePath } of validBlobs) {
    zip.file(`blobs/${hash}`, fs.createReadStream(filePath), { compression: 'STORE' });
  }

  let hasSettings = false;
  const settingsPath = options?.settingsPath || path.join(store.dataDir, 'settings.json');
  if (fs.existsSync(settingsPath)) {
    try {
      const rawSettings = fs.readFileSync(settingsPath);
      JSON.parse(rawSettings.toString('utf8'));
      zip.file('settings.json', rawSettings, { compression: 'DEFLATE' });
      hasSettings = true;
    } catch {
      // ignore malformed optional settings
    }
  }

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt: new Date().toISOString(),
    appVersion: options?.appVersion || '0.6.0',
    schemaVersion,
    blobCount: validBlobs.length,
    missingBlobCount: 0,
    hasSettings,
    counts,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });

  return { zip, manifest };
}

/**
 * Streams a verified full backup directly to a destination file on disk atomically.
 * Avoids buffering both the individual files and the finished ZIP simultaneously in RAM.
 */
export async function writeFullBackupToFile(
  store: WorkbenchDatabase,
  destPath: string,
  options?: { settingsPath?: string; appVersion?: string; supplementBlobsDir?: string }
): Promise<{ path: string; size: number; manifest: BackupManifest }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-backup-'));
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpDest = `${destPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const { zip, manifest } = await buildVerifiedBackupZip(store, tmpDir, options);
    const outStream = fs.createWriteStream(tmpDest);
    await pipeline(zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true }), outStream);
    fs.renameSync(tmpDest, destPath);
    const size = fs.statSync(destPath).size;
    return { path: destPath, size, manifest };
  } catch (err) {
    if (fs.existsSync(tmpDest)) {
      try {
        fs.rmSync(tmpDest, { force: true });
      } catch {
        // ignore
      }
    }
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function createFullBackupBuffer(
  store: WorkbenchDatabase,
  options?: { settingsPath?: string; appVersion?: string }
): Promise<{ buffer: Buffer; manifest: BackupManifest }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-backup-buf-'));
  const tmpZip = path.join(tmpDir, 'backup.zip');
  try {
    const { manifest } = await writeFullBackupToFile(store, tmpZip, options);
    const buffer = fs.readFileSync(tmpZip);
    return { buffer, manifest };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

interface VerifiedStage {
  stageDir: string;
  stageDbPath: string;
  stageBlobsDir: string;
  stagedBlobs: Set<string>;
  settingsBytes: Buffer | null;
  manifest: BackupManifest;
}

/**
 * Extracts and strictly verifies a backup ZIP inside an isolated staging directory
 * purely from the archive's own contents (never falling back to live blobs).
 * Checks: manifest format, SQLite PRAGMA integrity_check, presence & SHA-256 hash of every referenced blob.
 */
async function stageAndVerifyBackupZip(stageRoot: string, zipBuffer: Buffer): Promise<VerifiedStage> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBuffer);
  } catch {
    throw new Error('备份文件格式无效，无法解析为 ZIP 压缩包');
  }

  const manifestEntry = zip.file('manifest.json');
  const dbEntry = zip.file('workbench.db');
  if (!manifestEntry || !dbEntry) {
    throw new Error('备份包缺少必要文件（manifest.json 或 workbench.db）');
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(await manifestEntry.async('string')) as BackupManifest;
  } catch {
    throw new Error('备份包中的 manifest.json 已损坏');
  }
  if (manifest.format !== BACKUP_FORMAT || manifest.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new Error('不支持的备份格式或版本');
  }

  const stageDir = path.join(stageRoot, `.restore-stage-${crypto.randomBytes(6).toString('hex')}`);
  const stageBlobsDir = path.join(stageDir, 'blobs');
  const stageDbPath = path.join(stageDir, 'workbench.db');
  fs.mkdirSync(stageBlobsDir, { recursive: true });

  try {
    const dbBytes = await dbEntry.async('nodebuffer');
    fs.writeFileSync(stageDbPath, dbBytes);

    const stagedBlobs = new Set<string>();
    const blobEntries = Object.values(zip.files).filter((f) => !f.dir && f.name.startsWith('blobs/'));
    for (const entry of blobEntries) {
      const name = entry.name.slice('blobs/'.length);
      if (!isValidBlobHash(name)) continue;
      const bytes = await entry.async('nodebuffer');
      if (sha256(bytes).toLowerCase() !== name.toLowerCase()) {
        throw new Error(`备份包内快照文件校验失败（${name.slice(0, 12)}… 已损坏），已中止恢复`);
      }
      fs.writeFileSync(path.join(stageBlobsDir, name), bytes);
      stagedBlobs.add(name);
    }

    let counts: BackupManifest['counts'];
    const verifyDb = new DatabaseSync(stageDbPath, { open: true, readOnly: true });
    try {
      const checkRow = verifyDb.prepare('PRAGMA integrity_check').get() as
        | { integrity_check?: string }
        | undefined;
      if (checkRow?.integrity_check !== 'ok') {
        throw new Error('备份数据库完整性校验失败，已中止恢复');
      }
      const requiredHashes = collectReferencedHashes(verifyDb);
      const missing: string[] = [];
      for (const h of requiredHashes) {
        if (!stagedBlobs.has(h)) {
          missing.push(h);
        }
      }
      if (missing.length > 0) {
        throw new Error(`备份包缺少 ${missing.length} 个引用的文件快照，已中止恢复`);
      }
      counts = collectCounts(verifyDb);
    } finally {
      verifyDb.close();
    }

    let settingsBytes: Buffer | null = null;
    const settingsEntry = zip.file('settings.json');
    if (settingsEntry) {
      const raw = await settingsEntry.async('nodebuffer');
      try {
        JSON.parse(raw.toString('utf8'));
        settingsBytes = raw;
      } catch {
        // ignore malformed optional settings.json
      }
    }

    return {
      stageDir,
      stageDbPath,
      stageBlobsDir,
      stagedBlobs,
      settingsBytes,
      manifest: { ...manifest, counts, missingBlobCount: 0 },
    };
  } catch (err) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    throw err;
  }
}

export interface RestoreHooks {
  /** Live database handle used to build a verified, standalone pre-restore safety snapshot BEFORE closing anything. */
  getLiveStore?: () => WorkbenchDatabase | null;
  /** Optional custom safety snapshot writer (primarily for fault-injection tests). */
  writeSafetyBackup?: (store: WorkbenchDatabase, destPath: string) => Promise<void>;
  /** Stops watchers and closes live SQLite connection right before atomic file swap. */
  beforeSwap: () => void;
  /** Reopens SQLite database (and re-initializes settings/watchers) after swap or rollback. */
  reopen: () => WorkbenchDatabase;
}

/**
 * Restores a backup archive safely with strict end-to-end transactional & concurrency semantics:
 * 1. Extracts & strictly verifies the incoming archive solely from its own contents (SQLite integrity + SHA-256 of every referenced blob).
 * 2. Acquires an exclusive maintenance lock (`.restore.lock`) BEFORE snapshotting the live DB, preventing concurrent writes
 *    across desktop, web, watcher, MCP, CLI, or secondary SQLite handles during safety packaging & swap.
 * 3. Creates a strict, standalone, self-contained safety backup ZIP (DB + every referenced blob + settings.json).
 *    If live DB has a damaged/missing blob whose healthy copy exists in the incoming archive, supplements the safety backup
 *    automatically so restoring a valid backup still heals local corruption; otherwise aborts cleanly before touching live DB.
 * 4. Verifies the live DB fingerprint did not change during safety packaging AND prepares `.restore-rollback-*` BEFORE closing live DB.
 * 5. Closes live DB/watchers, swaps DB, overwrites missing OR corrupted blobs atomically, updates settings.json, and reopens.
 * 6. Any failure after `beforeSwap()` guarantees rollback of DB + settings + `reopen()`. If rollback itself fails, preserves
 *    both the standalone safety ZIP and rollback directory for manual rescue.
 */
export async function restoreFullBackupFromBuffer(
  dataDir: string,
  zipBuffer: Buffer,
  hooks: RestoreHooks
): Promise<RestoreResult> {
  const resolvedDir = path.resolve(dataDir);
  fs.mkdirSync(resolvedDir, { recursive: true });

  // Phase 1: Strictly verify incoming archive BEFORE locking or touching live DB
  const incoming = await stageAndVerifyBackupZip(resolvedDir, zipBuffer);

  // Phase 2: Enter exclusive maintenance mode BEFORE snapshotting live DB
  const lock = acquireRestoreLock(resolvedDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safetyRoot = path.join(resolvedDir, '.pre-restore-backups');
  const safetyZipPath = path.join(safetyRoot, `pre-restore-${stamp}.moxu-backup.zip`);
  const liveSettingsPath = path.join(resolvedDir, 'settings.json');
  const prevSettingsBytes = fs.existsSync(liveSettingsPath) ? fs.readFileSync(liveSettingsPath) : null;
  const liveDbPath = path.join(resolvedDir, 'workbench.db');
  const liveWalPath = `${liveDbPath}-wal`;
  const liveShmPath = `${liveDbPath}-shm`;
  let rollbackDir: string | null = null;
  let keepRollbackDirForRescue = false;
  let createdSafetyPath: string | undefined;

  try {
    const liveStore = hooks.getLiveStore?.() ?? null;
    let preSnapshotFingerprint: string | null = null;

    if (liveStore && liveStore.db.isOpen) {
      // Serialize behind any in-flight SQLite writer from another connection/process that started before .restore.lock
      try {
        liveStore.db.exec('BEGIN IMMEDIATE');
        liveStore.db.exec('ROLLBACK');
      } catch {
        // ignore if already inside a transaction or unavailable
      }
      preSnapshotFingerprint = computeDbStateFingerprint(liveStore.db, liveSettingsPath);
      fs.mkdirSync(safetyRoot, { recursive: true });
      if (hooks.writeSafetyBackup) {
        await hooks.writeSafetyBackup(liveStore, safetyZipPath);
      } else {
        // Strictly verified safety snapshot; supplements damaged/missing live blobs from incoming verified archive if available
        await writeFullBackupToFile(liveStore, safetyZipPath, {
          supplementBlobsDir: incoming.stageBlobsDir,
        });
      }
      if (!fs.existsSync(safetyZipPath) || fs.statSync(safetyZipPath).size === 0) {
        throw new Error('安全副本写入不完整，已中止恢复（当前资料库未受影响）');
      }
      // Verify the generated safety ZIP is independently restorable under the exact same strict rules
      if (!hooks.writeSafetyBackup) {
        const verifiedSafety = await stageAndVerifyBackupZip(resolvedDir, fs.readFileSync(safetyZipPath));
        fs.rmSync(verifiedSafety.stageDir, { recursive: true, force: true });
      }
      createdSafetyPath = safetyZipPath;

      // Belt-and-suspenders check: abort cleanly if ANY external writer bypassed the lock during packaging
      if (liveStore.db.isOpen) {
        const postSnapshotFingerprint = computeDbStateFingerprint(liveStore.db, liveSettingsPath);
        if (postSnapshotFingerprint !== preSnapshotFingerprint) {
          throw new Error('恢复中止：安全快照打包期间检测到资料库有新写入，已保留当前资料库');
        }
      }
    }

    // Prepare rollback directory BEFORE closing live DB so ENOSPC here leaves live DB open & untouched
    rollbackDir = path.join(resolvedDir, `.restore-rollback-${crypto.randomBytes(6).toString('hex')}`);
    fs.mkdirSync(rollbackDir, { recursive: true });

    // Phase 3: Close live DB & watchers cleanly — from this point on, EVERY error guarantees reopen()!
    lock.setPhase('swapping');
    hooks.beforeSwap();

    try {
      if (fs.existsSync(liveDbPath)) fs.copyFileSync(liveDbPath, path.join(rollbackDir, 'workbench.db'));
      if (fs.existsSync(liveWalPath)) fs.copyFileSync(liveWalPath, path.join(rollbackDir, 'workbench.db-wal'));
      if (fs.existsSync(liveShmPath)) fs.copyFileSync(liveShmPath, path.join(rollbackDir, 'workbench.db-shm'));
      if (prevSettingsBytes !== null) {
        fs.writeFileSync(path.join(rollbackDir, 'settings.json'), prevSettingsBytes);
      }
    } catch (snapErr) {
      lock.setPhase('reopening');
      try {
        hooks.reopen();
      } catch {
        keepRollbackDirForRescue = true;
      }
      throw new Error(
        `准备回滚副本失败，已保持原资料库不变：${snapErr instanceof Error ? snapErr.message : String(snapErr)}`
      );
    }

    // Phase 4: Swap live DB, heal/install verified blobs, update settings, and reopen
    try {
      if (fs.existsSync(liveWalPath)) fs.rmSync(liveWalPath, { force: true });
      if (fs.existsSync(liveShmPath)) fs.rmSync(liveShmPath, { force: true });
      copyFileAtomically(incoming.stageDbPath, liveDbPath);

      const liveBlobsDir = path.join(resolvedDir, 'blobs');
      fs.mkdirSync(liveBlobsDir, { recursive: true });
      for (const hash of incoming.stagedBlobs) {
        const destBlob = path.join(liveBlobsDir, hash);
        // Overwrite if missing OR if existing file at that hash path is corrupted
        if (!fs.existsSync(destBlob) || !verifyBlobFileHash(destBlob, hash)) {
          copyFileAtomically(path.join(incoming.stageBlobsDir, hash), destBlob);
        }
      }

      if (incoming.settingsBytes !== null) {
        writeFileAtomically(liveSettingsPath, incoming.settingsBytes);
      }

      lock.setPhase('reopening');
      const reopened = hooks.reopen();
      // Safe to sweep old live blobs now because the standalone verified safety ZIP preserves every old blob & setting
      reopened.cleanupUnreferencedBlobs({ minAgeMs: 0, allowDuringRestoreReopen: true });
      return {
        restored: true,
        manifest: incoming.manifest,
        safetyBackupDir: createdSafetyPath || safetyRoot,
      };
    } catch (swapErr) {
      // Automatic rollback of DB + settings + reopen so original library & preferences stay intact
      let rollbackOk = false;
      try {
        if (fs.existsSync(liveWalPath)) fs.rmSync(liveWalPath, { force: true });
        if (fs.existsSync(liveShmPath)) fs.rmSync(liveShmPath, { force: true });
        const safeDb = path.join(rollbackDir, 'workbench.db');
        if (fs.existsSync(safeDb)) copyFileAtomically(safeDb, liveDbPath);
        const safeWal = path.join(rollbackDir, 'workbench.db-wal');
        if (fs.existsSync(safeWal)) copyFileAtomically(safeWal, liveWalPath);
        const safeShm = path.join(rollbackDir, 'workbench.db-shm');
        if (fs.existsSync(safeShm)) copyFileAtomically(safeShm, liveShmPath);

        if (prevSettingsBytes !== null) {
          writeFileAtomically(liveSettingsPath, prevSettingsBytes);
        } else if (fs.existsSync(liveSettingsPath)) {
          fs.rmSync(liveSettingsPath, { force: true });
        }
        lock.setPhase('reopening');
        hooks.reopen();
        rollbackOk = true;
      } catch {
        rollbackOk = false;
        keepRollbackDirForRescue = true;
      }

      const baseMsg = swapErr instanceof Error ? swapErr.message : String(swapErr);
      if (rollbackOk) {
        throw new Error(`恢复失败，已自动回滚到恢复前状态（原库与设置完好）：${baseMsg}`);
      }
      const rescueHints = [
        createdSafetyPath ? `独立安全快照：${createdSafetyPath}` : '',
        rollbackDir ? `回滚目录：${rollbackDir}` : '',
      ].filter(Boolean);
      throw new Error(
        `恢复失败且自动回滚异常：${baseMsg}${rescueHints.length ? `。已保留救援文件（${rescueHints.join('；')}）` : ''}`
      );
    }
  } finally {
    lock.release();
    fs.rmSync(incoming.stageDir, { recursive: true, force: true });
    if (rollbackDir && !keepRollbackDirForRescue) {
      fs.rmSync(rollbackDir, { recursive: true, force: true });
    }
  }
}

export async function restoreFullBackupFromFile(
  dataDir: string,
  zipFilePath: string,
  hooks: RestoreHooks
): Promise<RestoreResult> {
  const zipBuffer = fs.readFileSync(zipFilePath);
  return restoreFullBackupFromBuffer(dataDir, zipBuffer, hooks);
}
