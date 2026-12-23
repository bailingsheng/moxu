import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { WorkbenchDatabase } from '../core/database';
import { changeWork, sourceBytes, workIndex, workTask } from '../core/workflow';
import {
  createFullBackupBuffer,
  restoreFullBackupFromBuffer,
  restoreFullBackupFromFile,
} from '../core/backup';
import type { TaskFields } from '../shared/workflow';

const baseFields: TaskFields = {
  title: '传热学期末冲刺',
  goal: '整合讲义与例题',
  decisions: '保留所有公式推导',
  model: 'Gemini',
  next: '整理第三章',
  phase: '等待接力',
  collectionId: null,
  projectId: null,
};

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('migrates legacy inline SQLite work_sources BLOBs to deduplicated blobs/ and protects them from GC', async () => {
  const dir = makeTempDir('moxu-blob-migrate-');
  let store = new WorkbenchDatabase(dir);
  try {
    // Simulate a legacy v7 database with inline BLOB column in work_sources
    const legacyTaskId = 'legacy-task-1';
    const now = new Date().toISOString();
    const legacyPayload = Buffer.from('legacy-courseware-pdf-bytes-123456', 'utf8');
    store.db.exec(`
      DROP TABLE work_sources;
      CREATE TABLE work_sources (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        data BLOB NOT NULL
      );
      UPDATE meta SET value='7' WHERE key='schema_version';
    `);
    store.db
      .prepare('INSERT INTO work_tasks VALUES (?, 1, ?, ?, ?)')
      .run(
        legacyTaskId,
        JSON.stringify({
          ...baseFields,
          id: legacyTaskId,
          rev: 1,
          updated: now,
          docId: null,
          versionId: null,
          started: false,
          finished: false,
          history: [],
          sources: [{ id: 'src-legacy-1', name: '讲义.pdf', size: legacyPayload.length }],
          plan: [],
        }),
        JSON.stringify({
          id: legacyTaskId,
          title: baseFields.title,
          model: 'Gemini',
          phase: '等待接力',
          updated: now,
          docId: null,
          collectionId: null,
          projectId: null,
          started: false,
          finished: false,
          summary: '',
          files: 1,
          chats: 0,
          steps: 1,
          done: 0,
        }),
        now
      );
    store.db
      .prepare('INSERT INTO work_sources VALUES (?, ?, ?, ?)')
      .run('src-legacy-1', legacyTaskId, '讲义.pdf', legacyPayload);
    store.close();

    // Reopen -> automatically migrates inline BLOB out to blobs/
    store = new WorkbenchDatabase(dir);
    const cols = (store.db.prepare('PRAGMA table_info(work_sources)').all() as { name: string }[]).map((c) => c.name);
    assert.ok(cols.includes('blob_hash'));
    assert.ok(!cols.includes('data'));
    assert.deepEqual(Buffer.from(sourceBytes(store, 'src-legacy-1')), legacyPayload);

    // Running aggressive GC (minAgeMs=0) MUST NOT delete blobs referenced only by work_sources!
    const swept = store.cleanupUnreferencedBlobs({ minAgeMs: 0 });
    assert.equal(swept, 0);
    assert.deepEqual(Buffer.from(sourceBytes(store, 'src-legacy-1')), legacyPayload);

    // Detaching source removes unreferenced blob cleanly
    const t = workTask(store.db, legacyTaskId);
    const row = store.db.prepare('SELECT blob_hash FROM work_sources WHERE id = ?').get('src-legacy-1') as {
      blob_hash: string;
    };
    await changeWork(store, { id: t.id, rev: t.rev, action: { type: 'detach', sourceId: 'src-legacy-1' } });
    assert.equal(fs.existsSync(path.join(dir, 'blobs', row.blob_hash)), false);
  } finally {
    if (store.db.isOpen) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nested outer transaction rollback cleans newly created blobs while preserving shared blobs', () => {
  const dir = makeTempDir('moxu-nested-blob-');
  const store = new WorkbenchDatabase(dir);
  try {

  const sharedBuf = Buffer.from('shared-across-outer-tx-payload', 'utf8');
  const { verId: sharedVerId } = store.createDocumentWithVersion({
    title: '共享内容文档',
    contentText: 'shared-across-outer-tx-payload',
    fileBuffer: sharedBuf,
  });
  const sharedHash = store.getVersionById(sharedVerId)!.blob_hash;

  // Outer transaction calls createDocumentWithVersion (inner savepoint) + another unique blob, then throws
  const uniqueContent = 'outer-tx-unique-content-must-be-cleaned-on-rollback';
  assert.throws(() => {
    store.withTransaction(() => {
      store.createDocumentWithVersion({
        title: '外层失败的新文档',
        contentText: uniqueContent,
      });
      store.createDocumentWithVersion({
        title: '外层失败的共享内容文档',
        contentText: 'shared-across-outer-tx-payload',
        fileBuffer: sharedBuf,
      });
      throw new Error('simulated outer failure after inner savepoint release');
    });
  }, /simulated outer failure/);

  // Only the original shared blob should remain on disk
  const blobsOnDisk = fs.readdirSync(path.join(dir, 'blobs'));
  assert.deepEqual(blobsOnDisk, [sharedHash]);
  assert.equal(store.listDocuments().length, 1);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exportAllToFolderDetailed exports docs, attached PDFs, projects/collections, and workflow tasks/sources', async () => {
  const dir = makeTempDir('moxu-export-all-');
  const store = new WorkbenchDatabase(dir);
  try {

  const projId = store.changeLibrary({
    type: 'save',
    kind: 'project',
    name: '2026 期末考试',
    description: '期末冲刺计划',
    color: '#3064d9',
  }).id;
  const colId = store.changeLibrary({
    type: 'save',
    kind: 'collection',
    name: '传热学',
    projectId: projId,
    description: '重点整理',
    color: '',
  }).id;

  const { docId, verId } = store.createDocumentWithVersion({
    title: '平壁稳态导热笔记',
    collectionId: colId,
    aiModel: 'Claude',
    contentText: '# 傅里叶定律\n热流密度与温度梯度成正比。',
  });
  const fakePdf = Buffer.from('%PDF-1.7\n%%EOF\n', 'utf8');
  store.attachPdfToVersion(verId, fakePdf);

  const task = await changeWork(
    store,
    {
      id: '',
      rev: 0,
      action: {
        type: 'create',
        fields: { ...baseFields, projectId: projId, collectionId: colId },
        chat: '第一轮复习对话记录',
      },
    },
    [{ name: '课件第二章.pdf', bytes: Buffer.from('%PDF-slide-2', 'utf8') }]
  );
  assert.ok(task);

  const exportDir = path.join(dir, 'exported');
  const summary = store.exportAllToFolderDetailed(exportDir);
  assert.equal(summary.documents, 1);
  assert.equal(summary.pdfs, 1);
  assert.equal(summary.projects, 1);
  assert.equal(summary.collections, 1);
  assert.equal(summary.tasks, 1);
  assert.equal(summary.sources, 1);

  const docFolder = fs.readdirSync(exportDir).find((n) => n.includes(docId.slice(-4)))!;
  const docFiles = fs.readdirSync(path.join(exportDir, docFolder));
  assert.ok(docFiles.some((f) => f.endsWith('.md')));
  assert.ok(docFiles.some((f) => f.endsWith('.pdf')));
  assert.ok(fs.existsSync(path.join(exportDir, '_projects', 'library.json')));
  assert.ok(fs.existsSync(path.join(exportDir, '_projects', 'README.md')));

  const wfFolders = fs.readdirSync(path.join(exportDir, '_workflows'));
  const taskFolder = wfFolders.find((n) => n.includes(task!.id.slice(-4)))!;
  assert.ok(fs.existsSync(path.join(exportDir, '_workflows', taskFolder, 'task.md')));
  assert.ok(fs.existsSync(path.join(exportDir, '_workflows', taskFolder, 'sources', '1-课件第二章.pdf')));
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('full backup and restore round-trips all docs, PDFs, projects, workflows, and rejects corrupted archives safely', async () => {
  const srcDir = makeTempDir('moxu-bak-src-');
  const dstDir = makeTempDir('moxu-bak-dst-');

  const srcStore = new WorkbenchDatabase(srcDir);
  let dstStore: WorkbenchDatabase | null = null;
  try {

  const projId = srcStore.changeLibrary({
    type: 'save',
    kind: 'project',
    name: '毕业论文',
    description: '完整备份测试',
    color: '',
  }).id;
  const colId = srcStore.changeLibrary({
    type: 'save',
    kind: 'collection',
    name: '文献综述',
    projectId: projId,
    description: '',
    color: '',
  }).id;
  const { docId, verId } = srcStore.createDocumentWithVersion({
    title: '实验方法学',
    collectionId: colId,
    aiModel: 'Antigravity',
    contentText: '完整备份正文',
  });
  const pdfBytes = Buffer.from('%PDF-1.7\nbackup-pdf\n%%EOF\n', 'utf8');
  srcStore.attachPdfToVersion(verId, pdfBytes);

  const task = (await changeWork(
    srcStore,
    {
      id: '',
      rev: 0,
      action: { type: 'create', fields: { ...baseFields, projectId: projId, collectionId: colId } },
    },
    [{ name: '参考数据.csv', bytes: Buffer.from('a,b\n1,2\n', 'utf8') }]
  ))!;

  const { buffer: backupZip, manifest } = await createFullBackupBuffer(srcStore);
  assert.equal(manifest.counts.documents, 1);
  assert.equal(manifest.counts.pdfs, 1);
  assert.equal(manifest.counts.projects, 1);
  assert.equal(manifest.counts.tasks, 1);
  assert.equal(manifest.counts.sources, 1);

  // Prepare destination with pre-existing doc that must remain untouched if a corrupt backup fails
  dstStore = new WorkbenchDatabase(dstDir);
  dstStore.createDocumentWithVersion({ title: '现有数据', contentText: '不应被坏备份破坏' });

  // Corrupt archive missing blobs must be rejected BEFORE calling beforeSwap
  const badZip = await JSZip.loadAsync(backupZip);
  for (const name of Object.keys(badZip.files)) {
    if (name.startsWith('blobs/')) badZip.remove(name);
  }
  const badBuf = await badZip.generateAsync({ type: 'nodebuffer' });
  let swapCalled = false;
  await assert.rejects(
    restoreFullBackupFromBuffer(dstDir, badBuf, {
      beforeSwap: () => {
        swapCalled = true;
      },
      reopen: () => dstStore!,
    }),
    /缺少.*文件快照/
  );
  assert.equal(swapCalled, false);
  assert.equal(dstStore.listDocuments()[0].title, '现有数据');

  // Valid restore replaces destination cleanly and preserves every artifact
  const restored = await restoreFullBackupFromBuffer(dstDir, backupZip, {
    getLiveStore: () => dstStore,
    beforeSwap: () => dstStore!.close(),
    reopen: () => {
      dstStore = new WorkbenchDatabase(dstDir);
      return dstStore;
    },
  });
  assert.equal(restored.restored, true);
  assert.equal(dstStore.listDocuments().length, 1);
  assert.equal(dstStore.getDocumentWithVersions(docId)?.title, '实验方法学');
  assert.deepEqual(dstStore.readBlob(dstStore.getVersionById(verId)!.pdf_blob_hash!), pdfBytes);
  assert.equal(dstStore.getLibrary().projects[0].name, '毕业论文');
  assert.equal(workIndex(dstStore.db).tasks.length, 1);
  assert.equal(Buffer.from(sourceBytes(dstStore, task.sources[0].id)).toString('utf8'), 'a,b\n1,2\n');
  } finally {
    if (srcStore.db.isOpen) srcStore.close();
    if (dstStore?.db.isOpen) dstStore.close();
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(dstDir, { recursive: true, force: true });
  }
});

test('P0 #1: pre-restore safety snapshot survives restart + aggressive GC and restores 3/3 unique artifacts + settings to empty dir', async () => {
  const dirA = makeTempDir('moxu-p01-a-');
  const dirB = makeTempDir('moxu-p01-b-');
  const dirRecovery = makeTempDir('moxu-p01-rec-');

  let storeA: WorkbenchDatabase | null = null;
  let storeB: WorkbenchDatabase | null = null;
  let storeRec: WorkbenchDatabase | null = null;
  try {
    // Library A: older backup
    storeA = new WorkbenchDatabase(dirA);
    storeA.createDocumentWithVersion({ title: '旧库 A 文档', contentText: 'library-A-only' });
    fs.writeFileSync(path.join(dirA, 'settings.json'), JSON.stringify({ stylePreset: 'swiss', locale: 'zh-CN' }), 'utf8');
    const { buffer: backupA } = await createFullBackupBuffer(storeA);

    // Library B: unique doc original, unique attached PDF, unique workflow source, unique settings
    storeB = new WorkbenchDatabase(dirB);
    const docBufB = Buffer.from('unique-B-docx-binary-content', 'utf8');
    const pdfBufB = Buffer.from('%PDF-1.7\nunique-B-pdf\n%%EOF\n', 'utf8');
    const srcBufB = Buffer.from('unique-B-courseware-slide-bytes', 'utf8');
    const { docId: docB, verId: verB } = storeB.createDocumentWithVersion({
      title: '库 B 独有文档',
      fileExt: '.docx',
      fileName: '库B独有.docx',
      fileBuffer: docBufB,
      contentText: '库 B 正文',
    });
    storeB.attachPdfToVersion(verB, pdfBufB);
    const taskB = (await changeWork(
      storeB,
      { id: '', rev: 0, action: { type: 'create', fields: baseFields } },
      [{ name: '库B课件.pdf', bytes: srcBufB }]
    ))!;
    const settingsB = JSON.stringify({ stylePreset: 'craft', locale: 'en', customFlag: 'B' });
    fs.writeFileSync(path.join(dirB, 'settings.json'), settingsB, 'utf8');

    // Restore A over B
    const restoreRes = await restoreFullBackupFromBuffer(dirB, backupA, {
      getLiveStore: () => storeB,
      beforeSwap: () => storeB!.close(),
      reopen: () => {
        storeB = new WorkbenchDatabase(dirB);
        return storeB;
      },
    });
    assert.equal(restoreRes.restored, true);
    assert.ok(restoreRes.safetyBackupDir && fs.existsSync(restoreRes.safetyBackupDir));

    // Restart B and run aggressive GC (minAgeMs=0) — safety ZIP must remain 100% self-contained!
    storeB.close();
    storeB = new WorkbenchDatabase(dirB);
    storeB.cleanupUnreferencedBlobs({ minAgeMs: 0 });

    // Restore ONLY from the safety snapshot into a brand-new empty directory
    storeRec = new WorkbenchDatabase(dirRecovery);
    const recRes = await restoreFullBackupFromFile(dirRecovery, restoreRes.safetyBackupDir!, {
      getLiveStore: () => storeRec,
      beforeSwap: () => storeRec!.close(),
      reopen: () => {
        storeRec = new WorkbenchDatabase(dirRecovery);
        return storeRec;
      },
    });
    assert.equal(recRes.restored, true);

    // Verify all 3/3 unique B artifacts + settings.json byte-for-byte!
    const recVer = storeRec.getVersionById(verB)!;
    assert.equal(storeRec.getDocumentWithVersions(docB)?.title, '库 B 独有文档');
    assert.deepEqual(storeRec.readBlob(recVer.blob_hash), docBufB);
    assert.deepEqual(storeRec.readBlob(recVer.pdf_blob_hash!), pdfBufB);
    assert.deepEqual(Buffer.from(sourceBytes(storeRec, taskB.sources[0].id)), srcBufB);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dirRecovery, 'settings.json'), 'utf8')), JSON.parse(settingsB));
  } finally {
    if (storeA?.db.isOpen) storeA.close();
    if (storeB?.db.isOpen) storeB.close();
    if (storeRec?.db.isOpen) storeRec.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
    fs.rmSync(dirRecovery, { recursive: true, force: true });
  }
});

test('P0 #2: backup fails on missing/corrupt blobs, restore heals corrupt local blobs and refuses archive missing blobs even if live has them', async () => {
  const dir = makeTempDir('moxu-p02-');
  let store: WorkbenchDatabase | null = null;
  try {
    store = new WorkbenchDatabase(dir);
    const originalBuf = Buffer.from('authentic-original-document-bytes-v1', 'utf8');
    const { verId } = store.createDocumentWithVersion({
      title: '完整性校验测试',
      fileExt: '.docx',
      fileName: '校验.docx',
      fileBuffer: originalBuf,
      contentText: '正文内容',
      isBinary: 1,
    });
    const blobHash = store.getVersionById(verId)!.blob_hash;
    const blobPath = path.join(dir, 'blobs', blobHash);

    // 1. Valid backup succeeds first
    const { buffer: goodBackup } = await createFullBackupBuffer(store);

    // 2. Corrupt local blob at same hash path -> backup creation MUST fail explicitly!
    fs.writeFileSync(blobPath, Buffer.from('CORRUPTED-LOCAL-DATA', 'utf8'));
    await assert.rejects(createFullBackupBuffer(store), /完整备份校验未通过.*损坏 1 个/);

    // 3. Restoring goodBackup over the corrupted local blob MUST overwrite & HEAL it byte-for-byte!
    await restoreFullBackupFromBuffer(dir, goodBackup, {
      getLiveStore: () => store,
      beforeSwap: () => store!.close(),
      reopen: () => {
        store = new WorkbenchDatabase(dir);
        return store;
      },
    });
    assert.deepEqual(store.readBlob(blobHash), originalBuf);

    // 4. Archive missing a blob MUST fail restore even though live blobs/ already has that exact hash!
    const strippedZip = await JSZip.loadAsync(goodBackup);
    strippedZip.remove(`blobs/${blobHash}`);
    const strippedBuf = await strippedZip.generateAsync({ type: 'nodebuffer' });
    await assert.rejects(
      restoreFullBackupFromBuffer(dir, strippedBuf, {
        getLiveStore: () => store,
        beforeSwap: () => store!.close(),
        reopen: () => {
          store = new WorkbenchDatabase(dir);
          return store;
        },
      }),
      /缺少 1 个引用的文件快照/
    );

    // 5. Missing blob during backup creation fails explicitly; readable export writes .missing-original.txt + _export-warnings.json
    fs.rmSync(blobPath, { force: true });
    await assert.rejects(createFullBackupBuffer(store), /完整备份校验未通过.*缺失 1 个/);

    const exportDir = path.join(dir, 'exported-missing');
    const exp = store.exportAllToFolderDetailed(exportDir);
    assert.equal(exp.missingFiles, 1);
    assert.ok(fs.existsSync(path.join(exportDir, '_export-warnings.json')));
    const docFolder = fs.readdirSync(exportDir).find((f) => f !== '_export-warnings.json')!;
    const exportedFiles = fs.readdirSync(path.join(exportDir, docFolder));
    assert.ok(exportedFiles.some((f) => f.endsWith('.missing-original.txt')));
    assert.ok(!exportedFiles.some((f) => f.endsWith('.docx')));
  } finally {
    if (store?.db.isOpen) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P1 #3: restore fault injection keeps DB open on safety failure and rolls back both DB and settings on reopen failure', async () => {
  const dirA = makeTempDir('moxu-p13-a-');
  const dirB = makeTempDir('moxu-p13-b-');
  let storeA: WorkbenchDatabase | null = null;
  let storeB: WorkbenchDatabase | null = null;
  try {
    storeA = new WorkbenchDatabase(dirA);
    storeA.createDocumentWithVersion({ title: '备份 A', contentText: 'backup-A' });
    fs.writeFileSync(path.join(dirA, 'settings.json'), JSON.stringify({ theme: 'dark', stylePreset: 'swiss' }), 'utf8');
    const { buffer: backupA } = await createFullBackupBuffer(storeA);

    storeB = new WorkbenchDatabase(dirB);
    storeB.createDocumentWithVersion({ title: '现有 B', contentText: 'live-B' });
    const originalSettings = JSON.stringify({ theme: 'light', stylePreset: 'craft' });
    fs.writeFileSync(path.join(dirB, 'settings.json'), originalSettings, 'utf8');

    // Fault 1: Simulated ENOSPC during safety snapshot creation -> beforeSwap never called, DB stays open & healthy!
    let swapCalls = 0;
    await assert.rejects(
      restoreFullBackupFromBuffer(dirB, backupA, {
        getLiveStore: () => storeB,
        writeSafetyBackup: async () => {
          throw new Error('ENOSPC: no space left on device');
        },
        beforeSwap: () => {
          swapCalls++;
          storeB!.close();
        },
        reopen: () => {
          storeB = new WorkbenchDatabase(dirB);
          return storeB;
        },
      }),
      /ENOSPC/
    );
    assert.equal(swapCalls, 0);
    assert.equal(storeB.db.isOpen, true);
    assert.equal(storeB.listDocuments()[0].title, '现有 B');

    // Fault 2: First reopen() throws after swap -> rolls back BOTH DB and settings.json cleanly!
    let reopenAttempts = 0;
    await assert.rejects(
      restoreFullBackupFromBuffer(dirB, backupA, {
        getLiveStore: () => storeB,
        beforeSwap: () => storeB!.close(),
        reopen: () => {
          reopenAttempts++;
          if (reopenAttempts === 1) {
            throw new Error('simulated reopen failure');
          }
          storeB = new WorkbenchDatabase(dirB);
          return storeB;
        },
      }),
      /已自动回滚/
    );
    assert.equal(reopenAttempts, 2);
    assert.equal(storeB.db.isOpen, true);
    assert.equal(storeB.listDocuments()[0].title, '现有 B');
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(dirB, 'settings.json'), 'utf8')),
      JSON.parse(originalSettings)
    );
  } finally {
    if (storeA?.db.isOpen) storeA.close();
    if (storeB?.db.isOpen) storeB.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});
