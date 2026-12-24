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

async function waitUntil(fn: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for watcher readiness');
}

test('watcher automatically reconnects an enabled folder when it returns online and stops stale watchers when offline', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-watcher-reconnect-'));
  const dataDir = path.join(rootDir, 'data');
  const watchDir = path.join(rootDir, 'removable');
  const offlineDir = path.join(rootDir, 'unmounted');
  fs.mkdirSync(watchDir, { recursive: true });

  const events: Array<{ type: string; source?: string; title?: string }> = [];
  const store = new WorkbenchDatabase(dataDir);
  const watcher = new FolderWatcherService(store, (e) =>
    events.push({ type: e.type, source: e.source, title: e.title })
  );

  try {
    const added = watcher.addWatcher({ folderPath: watchDir });
    assert.equal(added.exists, true);
    assert.equal(added.active, false);
    assert.equal(added.starting, true);
    await waitUntil(() => Boolean(watcher.listWatchers().find((w) => w.id === added.id)?.active));

    // Pause, move folder offline, then re-enable while offline
    watcher.toggleWatcher(added.id, false);
    fs.renameSync(watchDir, offlineDir);
    const offlineState = watcher.toggleWatcher(added.id, true)!;
    assert.equal(offlineState.enabled, 1);
    assert.equal(offlineState.exists, false);
    assert.equal(offlineState.active, false);

    // Folder returns online -> listWatchers starts reconnecting (starting=true, active=false until ready)
    events.length = 0;
    fs.renameSync(offlineDir, watchDir);
    const reconnecting = watcher.listWatchers().find((w) => w.id === added.id)!;
    assert.equal(reconnecting.enabled, 1);
    assert.equal(reconnecting.exists, true);
    assert.equal(reconnecting.active, false);
    assert.equal(reconnecting.starting, true);
    assert.equal(reconnecting.needs_sync, true);

    await waitUntil(() => Boolean(watcher.listWatchers().find((w) => w.id === added.id)?.active));
    assert.ok(events.some((e) => e.source === 'watcher-rebound' && e.title === 'removable'));

    // Manual scan clears needs_sync once all files are synced
    await watcher.scanWatcherFolder(added.id);
    assert.equal(watcher.listWatchers().find((w) => w.id === added.id)?.needs_sync, false);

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

test('watcher detects same-path directory replacement, cancels stale pending debounce jobs, and emits catch-up events for all rebound folders', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-watcher-replace-'));
  const dataDir = path.join(rootDir, 'data');
  const watchDirA = path.join(rootDir, 'replacedA');
  const watchDirB = path.join(rootDir, 'replacedB');
  const pauseDir = path.join(rootDir, 'pausedDir');
  fs.mkdirSync(watchDirA, { recursive: true });
  fs.mkdirSync(watchDirB, { recursive: true });
  fs.mkdirSync(pauseDir, { recursive: true });

  const events: Array<{ type: string; source?: string; title?: string }> = [];
  const store = new WorkbenchDatabase(dataDir);
  const watcher = new FolderWatcherService(store, (evt) => {
    events.push({ type: evt.type, source: evt.source, title: evt.title });
  });

  try {
    const rowA = watcher.addWatcher({ folderPath: watchDirA });
    const rowB = watcher.addWatcher({ folderPath: watchDirB });
    const rowP = watcher.addWatcher({ folderPath: pauseDir });
    await waitUntil(() => watcher.listWatchers().every((w) => w.active));

    // Queue real pending debounce timers, then pause pauseDir and replace watchDirA+B before timer fires
    const pauseFile = path.join(pauseDir, 'draft.md');
    const fileA = path.join(watchDirA, 'draft.md');
    fs.writeFileSync(pauseFile, '# 停用前\n\n旧内容', 'utf8');
    fs.writeFileSync(fileA, '# 替换前\n\n旧内容', 'utf8');
    await waitUntil(() => {
      const timers = (watcher as unknown as { debounceTimers: Map<string, NodeJS.Timeout> }).debounceTimers;
      return timers.has(path.resolve(pauseFile)) && timers.has(path.resolve(fileA));
    });

    // Pause pauseDir and overwrite with post-pause content -> must NOT ingest post-pause text
    watcher.toggleWatcher(rowP.id, false);
    fs.writeFileSync(pauseFile, '# 停用后\n\n暂停后绝不应被收录', 'utf8');

    // Swap BOTH watchDirA and watchDirB in the same cycle; pre-seed watchDirA with an existing file
    const prevInoA = fs.statSync(watchDirA, { bigint: true }).ino;
    fs.renameSync(watchDirA, path.join(rootDir, 'oldA'));
    fs.mkdirSync(watchDirA);
    fs.writeFileSync(fileA, '# 新目录预存\n\n旧监听队列绝不能读取此内容', 'utf8');
    assert.notEqual(prevInoA, fs.statSync(watchDirA, { bigint: true }).ino);

    fs.renameSync(watchDirB, path.join(rootDir, 'oldB'));
    fs.mkdirSync(watchDirB);

    events.length = 0;
    const rebound = watcher.reconcileWatchers(true);
    assert.equal(rebound, true);
    await waitUntil(() => {
      const list = watcher.listWatchers();
      return Boolean(list.find((w) => w.id === rowA.id)?.active && list.find((w) => w.id === rowB.id)?.active);
    });

    // Both replaced folders emitted distinct watcher-rebound events
    const reboundTitles = events.filter((e) => e.source === 'watcher-rebound').map((e) => e.title);
    assert.ok(reboundTitles.includes('replacedA'));
    assert.ok(reboundTitles.includes('replacedB'));

    // Wait past debounce window: neither paused post-stop content nor swapped pre-existing file may be ingested
    await new Promise((r) => setTimeout(r, 1700));
    assert.equal(store.findDocumentBySourcePath(path.resolve(pauseFile)), undefined);
    assert.equal(store.findDocumentBySourcePath(path.resolve(fileA)), undefined);

    // Fresh write after rebind IS captured live
    fs.writeFileSync(path.join(watchDirA, '替换后新建.md'), '# 替换后新建\n\n重建目录后的新文件。', 'utf8');
    await waitUntil(() => store.listDocuments().some((d) => d.title === '替换后新建'), 5000);
    assert.ok(store.listDocuments().some((d) => d.title === '替换后新建'));
  } finally {
    watcher.closeAll();
    store.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('watcher preserves overlapping parent/child pending jobs on single pause, scans 5 levels deep, and keeps needs_sync on scan failures', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-watcher-overlap-'));
  const dataDir = path.join(rootDir, 'data');
  const parentDir = path.join(rootDir, 'parent');
  const childDir = path.join(parentDir, 'child');
  const deepDir = path.join(rootDir, 'deep');
  fs.mkdirSync(childDir, { recursive: true });
  fs.mkdirSync(deepDir, { recursive: true });

  const store = new WorkbenchDatabase(dataDir);
  const watcher = new FolderWatcherService(store);

  try {
    const parentRow = watcher.addWatcher({ folderPath: parentDir });
    const childRow = watcher.addWatcher({ folderPath: childDir });
    const deepRow = watcher.addWatcher({ folderPath: deepDir });
    await waitUntil(() => watcher.listWatchers().every((w) => w.active));

    // Swap deepDir with a 5-level nested file and verify needs_sync survives a failed scan & clears on retry
    fs.renameSync(deepDir, path.join(rootDir, 'deep-old'));
    const level5 = path.join(deepDir, '1', '2', '3', '4', '5');
    fs.mkdirSync(level5, { recursive: true });
    const deepFile = path.join(level5, '第五层文件.md');
    fs.writeFileSync(deepFile, '# 第五层文件\n\n深层内容', 'utf8');
    watcher.reconcileWatchers(true);
    await waitUntil(() => Boolean(watcher.listWatchers().find((w) => w.id === deepRow.id)?.active));

    store.db.exec(
      "CREATE TEMP TRIGGER fail_deep BEFORE INSERT ON documents WHEN NEW.title='第五层文件' BEGIN SELECT RAISE(ABORT,'simulated'); END;"
    );
    const failedScan = await watcher.scanWatcherFolder(deepRow.id);
    assert.equal(failedScan.failed, 1);
    assert.equal(watcher.listWatchers().find((w) => w.id === deepRow.id)?.needs_sync, true);

    store.db.exec('DROP TRIGGER temp.fail_deep');
    const retryScan = await watcher.scanWatcherFolder(deepRow.id);
    assert.equal(retryScan.failed, 0);
    assert.equal(retryScan.imported, 1);
    assert.ok(store.findDocumentBySourcePath(path.resolve(deepFile)));
    assert.equal(watcher.listWatchers().find((w) => w.id === deepRow.id)?.needs_sync, false);

    // Overlapping parent + child watchers: pause whichever registered last; the other still captures the file
    const overlapFile = path.join(childDir, '重叠测试.md');
    fs.writeFileSync(overlapFile, '# 重叠测试\n\n父子重叠', 'utf8');
    const jobs = (
      watcher as unknown as {
        pendingWatcherJobs: Map<string, { watcherId: string; sources: Map<string, unknown> }>;
      }
    ).pendingWatcherJobs;
    await waitUntil(() => (jobs.get(path.resolve(overlapFile))?.sources.size ?? 0) === 2, 4000);

    const lastOwner = jobs.get(path.resolve(overlapFile))!.watcherId;
    watcher.toggleWatcher(lastOwner, false);
    assert.equal(jobs.get(path.resolve(overlapFile))?.sources.size, 1);

    await waitUntil(() => Boolean(store.findDocumentBySourcePath(path.resolve(overlapFile))), 4000);
    assert.ok(store.findDocumentBySourcePath(path.resolve(overlapFile)));
  } finally {
    watcher.closeAll();
    store.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
