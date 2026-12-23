import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import type { WorkbenchDatabase } from './database.js';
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
 * Creates a self-contained, WAL-consistent full snapshot backup (.zip) of Moxu:
 * - SQLite snapshot via VACUUM INTO
 * - All referenced deduplicated blobs (versions, PDFs, workflow source attachments)
 * - Optional desktop settings.json
 * - manifest.json with format metadata & integrity inventory
 */
export async function createFullBackupBuffer(
  store: WorkbenchDatabase,
  options?: { settingsPath?: string; appVersion?: string }
): Promise<{ buffer: Buffer; manifest: BackupManifest }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-backup-'));
  const snapshotPath = path.join(tmpDir, 'workbench.db');
  try {
    store.db.exec(`VACUUM INTO '${escapeSqlString(snapshotPath)}'`);

    const snapDb = new DatabaseSync(snapshotPath, { open: true, readOnly: true });
    let schemaVersion = 0;
    let counts: BackupManifest['counts'];
    let usedHashes: Set<string>;
    try {
      const row = snapDb.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
        | { value: string }
        | undefined;
      schemaVersion = row ? Number(row.value) : 0;
      counts = collectCounts(snapDb);
      usedHashes = collectReferencedHashes(snapDb);
    } finally {
      snapDb.close();
    }

    const zip = new JSZip();
    const dbBytes = fs.readFileSync(snapshotPath);
    zip.file('workbench.db', dbBytes, { compression: 'DEFLATE', compressionOptions: { level: 6 } });

    const includedBlobs: string[] = [];
    const missingBlobs: string[] = [];
    for (const hash of Array.from(usedHashes).sort()) {
      if (!isValidBlobHash(hash)) continue;
      const buf = store.readBlob(hash);
      if (buf) {
        zip.file(`blobs/${hash}`, buf, { compression: 'STORE' });
        includedBlobs.push(hash);
      } else {
        missingBlobs.push(hash);
      }
    }

    let hasSettings = false;
    const settingsPath = options?.settingsPath || path.join(store.dataDir, 'settings.json');
    if (fs.existsSync(settingsPath)) {
      try {
        zip.file('settings.json', fs.readFileSync(settingsPath), { compression: 'DEFLATE' });
        hasSettings = true;
      } catch {
        // optional settings file
      }
    }

    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      createdAt: new Date().toISOString(),
      appVersion: options?.appVersion || '0.6.0',
      schemaVersion,
      blobCount: includedBlobs.length,
      missingBlobCount: missingBlobs.length,
      hasSettings,
      counts,
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });

    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    return { buffer, manifest };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function writeFullBackupToFile(
  store: WorkbenchDatabase,
  destPath: string,
  options?: { settingsPath?: string; appVersion?: string }
): Promise<{ path: string; size: number; manifest: BackupManifest }> {
  const { buffer, manifest } = await createFullBackupBuffer(store, options);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpDest = `${destPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpDest, buffer);
    fs.renameSync(tmpDest, destPath);
  } finally {
    if (fs.existsSync(tmpDest)) {
      try {
        fs.rmSync(tmpDest, { force: true });
      } catch {
        // ignore
      }
    }
  }
  return { path: destPath, size: buffer.length, manifest };
}

/**
 * Validates a backup archive in an isolated staging directory BEFORE touching live data,
 * saves a pre-restore safety snapshot of the current database, swaps cleanly, and rolls back
 * automatically if reopening fails.
 */
export async function restoreFullBackupFromBuffer(
  dataDir: string,
  zipBuffer: Buffer,
  hooks: {
    beforeSwap: () => void;
    reopen: () => WorkbenchDatabase;
  }
): Promise<RestoreResult> {
  const resolvedDir = path.resolve(dataDir);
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

  const stageDir = path.join(resolvedDir, `.restore-stage-${crypto.randomBytes(6).toString('hex')}`);
  const stageBlobsDir = path.join(stageDir, 'blobs');
  const stageDbPath = path.join(stageDir, 'workbench.db');
  const safetyDir = path.join(
    resolvedDir,
    `.pre-restore-safety-${new Date().toISOString().replace(/[:.]/g, '-')}`
  );

  fs.mkdirSync(stageBlobsDir, { recursive: true });

  try {
    const dbBytes = await dbEntry.async('nodebuffer');
    fs.writeFileSync(stageDbPath, dbBytes);

    // Extract blobs safely (strictly validating flat 64-hex names to block zip-slip)
    const stagedBlobs = new Set<string>();
    const blobEntries = Object.values(zip.files).filter(
      (f) => !f.dir && f.name.startsWith('blobs/')
    );
    for (const entry of blobEntries) {
      const name = entry.name.slice('blobs/'.length);
      if (!isValidBlobHash(name)) continue;
      const bytes = await entry.async('nodebuffer');
      fs.writeFileSync(path.join(stageBlobsDir, name), bytes);
      stagedBlobs.add(name);
    }

    // Validate SQLite integrity & blob completeness BEFORE touching live data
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
        if (!stagedBlobs.has(h) && !fs.existsSync(path.join(resolvedDir, 'blobs', h))) {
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

    const settingsEntry = zip.file('settings.json');
    const settingsBytes = settingsEntry ? await settingsEntry.async('nodebuffer') : null;

    // Close live DB & watchers cleanly before swapping files
    hooks.beforeSwap();

    // Save safety copy of previous database before overwriting
    const liveDbPath = path.join(resolvedDir, 'workbench.db');
    const liveWalPath = `${liveDbPath}-wal`;
    const liveShmPath = `${liveDbPath}-shm`;
    fs.mkdirSync(safetyDir, { recursive: true });
    if (fs.existsSync(liveDbPath)) {
      fs.copyFileSync(liveDbPath, path.join(safetyDir, 'workbench.db'));
    }
    if (fs.existsSync(liveWalPath)) {
      fs.copyFileSync(liveWalPath, path.join(safetyDir, 'workbench.db-wal'));
    }
    if (fs.existsSync(liveShmPath)) {
      fs.copyFileSync(liveShmPath, path.join(safetyDir, 'workbench.db-shm'));
    }

    try {
      if (fs.existsSync(liveWalPath)) fs.rmSync(liveWalPath, { force: true });
      if (fs.existsSync(liveShmPath)) fs.rmSync(liveShmPath, { force: true });
      fs.copyFileSync(stageDbPath, liveDbPath);

      const liveBlobsDir = path.join(resolvedDir, 'blobs');
      fs.mkdirSync(liveBlobsDir, { recursive: true });
      for (const hash of stagedBlobs) {
        const destBlob = path.join(liveBlobsDir, hash);
        if (!fs.existsSync(destBlob)) {
          const tmpBlob = `${destBlob}.${process.pid}.tmp`;
          fs.copyFileSync(path.join(stageBlobsDir, hash), tmpBlob);
          fs.renameSync(tmpBlob, destBlob);
        }
      }

      if (settingsBytes) {
        try {
          JSON.parse(settingsBytes.toString('utf8'));
          fs.writeFileSync(path.join(resolvedDir, 'settings.json'), settingsBytes);
        } catch {
          // ignore malformed optional settings.json
        }
      }

      const reopened = hooks.reopen();
      // Keep safety backup for manual peace-of-mind only if needed; clean up staging now
      reopened.cleanupUnreferencedBlobs({ minAgeMs: 0 });
      return {
        restored: true,
        manifest: { ...manifest, counts },
        safetyBackupDir: safetyDir,
      };
    } catch (swapErr) {
      // Automatic rollback to pre-restore safety snapshot
      try {
        if (fs.existsSync(liveWalPath)) fs.rmSync(liveWalPath, { force: true });
        if (fs.existsSync(liveShmPath)) fs.rmSync(liveShmPath, { force: true });
        const safeDb = path.join(safetyDir, 'workbench.db');
        if (fs.existsSync(safeDb)) fs.copyFileSync(safeDb, liveDbPath);
        const safeWal = path.join(safetyDir, 'workbench.db-wal');
        if (fs.existsSync(safeWal)) fs.copyFileSync(safeWal, liveWalPath);
        const safeShm = path.join(safetyDir, 'workbench.db-shm');
        if (fs.existsSync(safeShm)) fs.copyFileSync(safeShm, liveShmPath);
        hooks.reopen();
      } catch {
        // best-effort rollback
      }
      throw swapErr;
    }
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}
