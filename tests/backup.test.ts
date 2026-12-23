import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { WorkbenchDatabase } from '../core/database';
import { changeWork, sourceBytes, workIndex, workTask } from '../core/workflow';
import { createFullBackupBuffer, restoreFullBackupFromBuffer } from '../core/backup';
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
