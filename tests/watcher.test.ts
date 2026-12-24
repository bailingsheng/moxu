import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkbenchDatabase } from '../core/database';
import { FolderWatcherService, INITIAL_SCAN_BATCH_LIMIT } from '../core/watcher';

test('incremental watcher scan handles 500 files across consecutive passes, skips unchanged without quota cost, and updates modified files', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-watcher-test-'));
  const dataDir = path.join(rootDir, 'data');
  const watchDir = path.join(rootDir, 'watched');
  fs.mkdirSync(watchDir, { recursive: true });

  const store = new WorkbenchDatabase(dataDir);
  const watcher = new FolderWatcherService(store);

  try {
    assert.equal(INITIAL_SCAN_BATCH_LIMIT, 200);

    // Create 500 distinct markdown files
    for (let i = 1; i <= 500; i++) {
      const name = `note_${String(i).padStart(3, '0')}.md`;
      fs.writeFileSync(path.join(watchDir, name), `# 文档 ${i}\n正文内容 ${i}`, 'utf8');
    }

    const row = watcher.addWatcher({
      folderPath: watchDir,
      aiModelDefault: '本地自动捕获',
      categoryDefault: '测试目录',
    });
    // Stop live chokidar watcher so only explicit scanWatcherFolder drives ingestion deterministically
    watcher.closeAll();

    // Pass 1: 500 discovered -> processes 200, skips remaining 300
    const pass1 = await watcher.scanWatcherFolder(row.id);
    assert.equal(pass1.scanned, 500);
    assert.equal(pass1.processed, 200);
    assert.equal(pass1.imported, 200);
    assert.equal(pass1.updated, 0);
    assert.equal(pass1.unchanged, 0);
    assert.equal(pass1.skipped, 300);
    assert.equal(pass1.failed, 0);

    // Pass 2: already-synced 200 hit fast path (unchanged, 0 quota used) -> processes next 200, skips 100
    const pass2 = await watcher.scanWatcherFolder(row.id);
    assert.equal(pass2.scanned, 500);
    assert.equal(pass2.processed, 200);
    assert.equal(pass2.imported, 200);
    assert.equal(pass2.updated, 0);
    assert.equal(pass2.unchanged, 200);
    assert.equal(pass2.skipped, 100);
    assert.equal(pass2.failed, 0);

    // Pass 3: processes final 100 -> skipped drops to 0
    const pass3 = await watcher.scanWatcherFolder(row.id);
    assert.equal(pass3.scanned, 500);
    assert.equal(pass3.processed, 100);
    assert.equal(pass3.imported, 100);
    assert.equal(pass3.updated, 0);
    assert.equal(pass3.unchanged, 400);
    assert.equal(pass3.skipped, 0);
    assert.equal(pass3.failed, 0);
    assert.equal(store.listDocuments().length, 500);

    // Pass 4: everything unchanged -> 0 processed, 500 fast-path unchanged
    const pass4 = await watcher.scanWatcherFolder(row.id);
    assert.equal(pass4.scanned, 500);
    assert.equal(pass4.processed, 0);
    assert.equal(pass4.imported, 0);
    assert.equal(pass4.updated, 0);
    assert.equal(pass4.unchanged, 500);
    assert.equal(pass4.skipped, 0);
    assert.equal(pass4.failed, 0);

    // Modify 1 old file -> only that 1 file is processed and gets v2
    const targetFile = path.join(watchDir, 'note_001.md');
    fs.writeFileSync(targetFile, '# 文档 1\n这是修改后的第二版正文内容', 'utf8');
    const futureTime = new Date(Date.now() + 5000);
    fs.utimesSync(targetFile, futureTime, futureTime);

    const pass5 = await watcher.scanWatcherFolder(row.id);
    assert.equal(pass5.scanned, 500);
    assert.equal(pass5.processed, 1);
    assert.equal(pass5.imported, 0);
    assert.equal(pass5.updated, 1);
    assert.equal(pass5.unchanged, 499);
    assert.equal(pass5.skipped, 0);
    assert.equal(pass5.failed, 0);

    const updatedDoc = store.findDocumentBySourcePath(path.resolve(targetFile))!;
    const detail = store.getDocumentWithVersions(updatedDoc.id)!;
    assert.equal(detail.versions.length, 2);
    assert.equal(detail.versions[1].version_label, 'v2');

    // Touch mtime without changing content -> refreshes source_mtime_ms without creating v3
    const laterTime = new Date(Date.now() + 10000);
    fs.utimesSync(targetFile, laterTime, laterTime);
    const pass6 = await watcher.scanWatcherFolder(row.id);
    assert.equal(pass6.processed, 1);
    assert.equal(pass6.updated, 0);
    assert.equal(pass6.unchanged, 500);
    assert.equal(store.getDocumentWithVersions(updatedDoc.id)!.versions.length, 2);

    // Subsequent scan hits fast path again (0 processed)
    const pass7 = await watcher.scanWatcherFolder(row.id);
    assert.equal(pass7.processed, 0);
    assert.equal(pass7.unchanged, 500);
  } finally {
    watcher.closeAll();
    store.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('watcher automatically reconnects an enabled folder when it returns online and stops stale watchers when offline', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-watcher-reconnect-'));
  const dataDir = path.join(rootDir, 'data');
  const watchDir = path.join(rootDir, 'removable');
  const offlineDir = path.join(rootDir, 'unmounted');
  fs.mkdirSync(watchDir, { recursive: true });

  const store = new WorkbenchDatabase(dataDir);
  const watcher = new FolderWatcherService(store);

  try {
    const added = watcher.addWatcher({ folderPath: watchDir });
    assert.equal(added.active, true);
    assert.equal(added.exists, true);

    // Pause, move folder offline, then re-enable while offline
    watcher.toggleWatcher(added.id, false);
    fs.renameSync(watchDir, offlineDir);
    const offlineState = watcher.toggleWatcher(added.id, true)!;
    assert.equal(offlineState.enabled, 1);
    assert.equal(offlineState.exists, false);
    assert.equal(offlineState.active, false);

    // Folder returns online -> listWatchers reconciles and automatically activates watcher
    fs.renameSync(offlineDir, watchDir);
    const reconnected = watcher.listWatchers().find((w) => w.id === added.id)!;
    assert.equal(reconnected.enabled, 1);
    assert.equal(reconnected.exists, true);
    assert.equal(reconnected.active, true);

    // Folder goes offline again -> reconcile stops stale watcher
    fs.renameSync(watchDir, offlineDir);
    const goneAgain = watcher.listWatchers().find((w) => w.id === added.id)!;
    assert.equal(goneAgain.enabled, 1);
    assert.equal(goneAgain.exists, false);
    assert.equal(goneAgain.active, false);
  } finally {
    watcher.closeAll();
    store.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('watcher detects same-path directory replacement via filesystem identity and rebinds to capture new writes', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-watcher-replace-'));
  const dataDir = path.join(rootDir, 'data');
  const watchDir = path.join(rootDir, 'replaced');
  const movedDir = path.join(rootDir, 'old-replaced');
  fs.mkdirSync(watchDir, { recursive: true });

  const events: string[] = [];
  const store = new WorkbenchDatabase(dataDir);
  const watcher = new FolderWatcherService(store, (evt) => {
    events.push(`${evt.type}:${evt.source || ''}`);
  });

  try {
    const added = watcher.addWatcher({ folderPath: watchDir });
    assert.equal(added.active, true);
    const prevIno = fs.statSync(watchDir, { bigint: true }).ino;

    // Move original folder aside and immediately recreate a fresh directory at the same path
    fs.renameSync(watchDir, movedDir);
    fs.mkdirSync(watchDir);
    const nextIno = fs.statSync(watchDir, { bigint: true }).ino;
    assert.notEqual(prevIno, nextIno);

    // reconcileWatchers detects the changed (dev, ino), rebinds, and emits watcher_updated
    events.length = 0;
    const rebound = watcher.reconcileWatchers(true);
    assert.equal(rebound, true);
    assert.ok(events.some((e) => e.startsWith('watcher_updated:')));

    // Give fresh chokidar watcher a moment to become ready, then write a file and verify live capture
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(path.join(watchDir, '替换后新建.md'), '# 替换后新建\n\n重建目录后的新文件。', 'utf8');
    await new Promise((r) => setTimeout(r, 2600));

    const titles = store.listDocuments().map((d) => d.title);
    assert.ok(titles.includes('替换后新建'), `Expected live capture after directory replacement, got: ${titles.join(', ')}`);
  } finally {
    watcher.closeAll();
    store.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
