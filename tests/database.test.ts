import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkbenchDatabase } from '../core/database';

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draftdesk-db-test-'));
  const store = new WorkbenchDatabase(dir);
  return {
    dir,
    store,
    cleanup: () => {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('creates linear versions, unique branch labels, and locks current version', () => {
  const { store, cleanup } = createTempDb();
  try {
    const { docId, verId: v1Id } = store.createDocumentWithVersion({
      title: '测试论文',
      aiModel: 'ChatGPT',
      contentText: '# 第一版\n初始内容',
    });

    const v2 = store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v1Id,
      aiModel: 'Claude',
      contentText: '# 第二版\n润色后的内容',
    });
    assert.equal(v2.version_label, 'v2');

    const b1 = store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v1Id,
      aiModel: 'Gemini',
      contentText: '# 分叉一\n不同思路',
      setAsCurrent: false,
    });
    assert.equal(b1.version_label, 'v1.1');

    const b2 = store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v1Id,
      aiModel: 'DeepSeek',
      contentText: '# 分叉二\n另一思路',
      setAsCurrent: false,
    });
    assert.equal(b2.version_label, 'v1.2');

    const detail = store.getDocumentWithVersions(docId)!;
    assert.equal(detail.versions.length, 4);
    assert.equal(detail.current_version_id, v2.id);
  } finally {
    cleanup();
  }
});

function space(store: WorkbenchDatabase, name: string, projectId?: string | null) {
  return store.changeLibrary({ type: 'save', kind: projectId === undefined ? 'project' : 'collection',
    name, projectId, description: '', color: '' }).id;
}

test('upgrading pre-project databases keeps the original files, history and links on reopen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moxu-migration-'));
  let store = new WorkbenchDatabase(dir);
  try {
    const { docId, verId } = store.createDocumentWithVersion({ title: '备考', contentText: '旧库初稿' });
    const v2 = store.addVersionToDocument({ documentId: docId, contentText: '旧库定稿' });
    // Recreate the previous schema only inside this disposable test database.
    store.db.exec(`
      DROP TABLE collection_documents;
      DROP TABLE collections;
      DROP TABLE projects;
      UPDATE meta SET value='5' WHERE key='schema_version';
    `);
    store.close();
    store = new WorkbenchDatabase(dir);
    assert.deepEqual(store.getLibrary(), { projects: [], collections: [], members: [], projectMembers: [] });
    const c = space(store, '复习', space(store, '期末'));
    store.changeLibrary({ type: 'link', collectionId: c, documentIds: [docId] });
    store.changeLibrary({ type: 'fix', collectionId: c, documentId: docId, versionId: verId });
    store.close();
    store = new WorkbenchDatabase(dir);
    assert.equal(store.getLibrary().members[0].fixed_version_id, verId);
    const doc = store.getDocumentWithVersions(docId)!;
    assert.equal(doc.current_version_id, v2.id);
    assert.equal(doc.versions.length, 2);
    assert.equal(doc.versions.find(v => v.id === verId)?.content_text, '旧库初稿');
    assert.equal(doc.versions.find(v => v.id === v2.id)?.content_text, '旧库定稿');
    for (const version of doc.versions) {
      assert.equal(store.readBlob(version.blob_hash)?.toString('utf8'), version.content_text);
    }
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    if (store.db.isOpen) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('collections share documents and keep independent versions across trash and restore', () => {
  const { store, cleanup } = createTempDb();
  try {
    const p = space(store, '期末考试');
    const a = space(store, '传热学', p);
    const b = space(store, '考前必看', p);
    const { docId, verId } = store.createDocumentWithVersion({ collectionId: a, contentText: '初稿', aiModel: 'ChatGPT' });
    const latest = store.addVersionToDocument({ documentId: docId, collectionId: b, contentText: '定稿', aiModel: 'Claude' });
    store.changeLibrary({ type: 'fix', collectionId: b, documentId: docId, versionId: verId });
    const member = (id: string) => store.getLibrary().members.find(m => m.collection_id === id)!;
    assert.equal(member(a).fixed_version_id, null);
    assert.equal(member(a).ai_model, 'Claude');
    assert.equal(member(b).ai_model, 'ChatGPT');
    assert.equal(member(b).fixed_label, 'v1');
    assert.equal(store.getDocumentWithVersions(docId)?.current_version_id, latest.id);
    assert.equal(store.changeLibrary({ type: 'link', collectionId: b, documentIds: [docId,docId] }).changed, 0);
    assert.equal(member(b).fixed_version_id, verId);
    store.deleteVersion(verId);
    assert.equal(member(b).fixed_label, null);
    assert.equal(member(b).ai_model, 'Claude');
    store.restoreVersion(verId);
    assert.equal(member(b).fixed_label, 'v1');
    store.deleteDocument(docId);
    assert.equal(store.getLibrary().members.length, 0);
    store.restoreDocument(docId);
    assert.equal(store.getLibrary().members.length, 2);
    store.deleteVersion(verId);
    store.permanentlyDeleteVersion(verId);
    assert.equal(member(b).fixed_version_id, null);
    store.changeLibrary({ type: 'delete', kind: 'project', id: p });
    assert.ok(store.getLibrary().collections.every(c => !c.project_id));
    store.changeLibrary({ type: 'delete', kind: 'collection', id: a });
    assert.equal(store.getLibrary().members.length, 1);
    store.changeLibrary({ type: 'unlink', collectionId: b, documentIds: [docId] });
    assert.equal(store.getLibrary().members.length, 0);
    assert.equal(store.getDocumentWithVersions(docId)?.current_version_id, latest.id);
  } finally { cleanup(); }
});

test('manual sort preserves group order and keeps sibling collections in their project', () => {
  const { store, cleanup } = createTempDb();
  try {
    const p = space(store, '项目');
    const a = space(store, '资料一', p);
    const b = space(store, '资料二', p);
    const c = space(store, '独立', null);
    const reorder = { type: 'reorder' as const, kind: 'collection' as const, id: b, targetId: a, after: false };
    store.changeLibrary(reorder);
    assert.throws(() => store.changeLibrary({ ...reorder, targetId: c }));
    assert.deepEqual(store.getLibrary().collections.filter(item => item.project_id === p).map(item => item.id), [b, a]);

    const [one,two,three,four] = ['一','二','三','四'].map(contentText =>
      store.createDocumentWithVersion({ collectionId: a, contentText }).docId);
    const move = { type: 'position' as const, collectionId: a, documentIds: [three,one], targetId: four, after: true };
    store.changeLibrary(move);
    const order = () => store.getLibrary().members.map(item => item.document_id);
    assert.deepEqual(order(), [two,four,one,three]);
    assert.throws(() => store.changeLibrary({ ...move, targetId: one }));
    assert.throws(() => store.changeLibrary({ ...move, documentIds: [one,'missing'] }));
    assert.deepEqual(order(), [two,four,one,three]);
  } finally { cleanup(); }
});

test('batch membership and capture are atomic, and sorting and moving retain version choices', () => {
  const { store, cleanup } = createTempDb();
  try {
    const a = space(store, 'A', null);
    const b = space(store, 'B', null);
    const one = store.createDocumentWithVersion({ collectionId: a, contentText: '正文一' });
    const two = store.createDocumentWithVersion({ collectionId: a, contentText: '正文二' });
    const cmd = { type: 'fix' as const, collectionId: a, documentId: one.docId };
    assert.throws(() => store.changeLibrary({ ...cmd, versionId: two.verId }));
    store.changeLibrary({ ...cmd, versionId: one.verId });
    store.changeLibrary({ type: 'position', collectionId: a, documentIds: [one.docId], targetId: two.docId, after: true });
    assert.deepEqual(store.getLibrary().members.map(m => m.document_id), [two.docId,one.docId]);
    store.changeLibrary({ type: 'link', collectionId: b, documentIds: [two.docId] });
    const move = { type: 'link' as const, collectionId: b, moveFrom: a };
    assert.throws(() => store.changeLibrary({ ...move, documentIds: [one.docId,two.docId] }));
    assert.equal(store.getLibrary().members.find(m => m.document_id === one.docId)?.collection_id, a);
    store.changeLibrary({ ...move, documentIds: [one.docId] });
    const moved = store.getLibrary().members.find(m => m.document_id === one.docId);
    assert.equal(moved?.collection_id, b);
    assert.equal(moved?.fixed_version_id, one.verId);
    assert.throws(() => store.createDocumentWithVersion({ collectionId: 'missing', contentText: '无效资料集' }));
    assert.throws(() => store.addVersionToDocument({ documentId: one.docId, collectionId: 'missing', contentText: '撤销' }));
    assert.equal(store.listDocuments().length, 2);
    assert.equal(store.getDocumentWithVersions(one.docId)?.versions.length, 1);
  } finally { cleanup(); }
});

test('supports Chinese substring search, fallback on version deletion, and standard export', () => {
  const { store, dir, cleanup } = createTempDb();
  try {
    const { docId, verId: v1Id } = store.createDocumentWithVersion({
      title: '系统架构设计综述草稿',
      category: '技术文档',
      aiModel: 'Claude',
      note: '包含离线优先存储方案综述',
      contentText: '本文系统梳理了离线优先架构在本地知识工具中的应用。',
    });

    const v2 = store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v1Id,
      aiModel: 'Gemini',
      contentText: '修订版：补充了数据同步与冲突合并分析。',
    });

    // Search historical v1 content even though v2 is current
    const hits = store.listTimeline({ q: '离线优先' });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, v1Id);

    // Export standard folder archive
    const exportDir = path.join(dir, 'exported');
    const exportedCount = store.exportAllToFolder(exportDir);
    assert.equal(exportedCount, 1);
    const subFolders = fs.readdirSync(exportDir);
    assert.equal(subFolders.length, 1);
    assert.ok(fs.existsSync(path.join(exportDir, subFolders[0], 'manifest.json')));

    // Deleting current version falls back cleanly to v1
    const delRes = store.deleteVersion(v2.id);
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.documentDeleted, false);
    assert.equal(delRes.fallbackVersionId, v1Id);
    assert.equal(store.getDocumentWithVersions(docId)!.current_version_id, v1Id);
  } finally {
    cleanup();
  }
});

test('attaches and removes optional PDF deliverable on an individual version without affecting other versions', () => {
  const { store, cleanup } = createTempDb();
  try {
    const { docId, verId: v1Id } = store.createDocumentWithVersion({
      title: '核工程实验报告',
      aiModel: 'Antigravity',
      fileExt: '.docx',
      fileName: '核工程实验报告.docx',
      contentText: 'v1 content',
    });
    const v2 = store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v1Id,
      aiModel: 'Antigravity',
      fileExt: '.docx',
      fileName: '核工程实验报告.docx',
      contentText: 'v2 content',
    });

    assert.equal(v2.pdf_blob_hash ?? null, null);
    assert.equal(v2.pdf_size ?? 0, 0);

    const fakePdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');
    const attached = store.attachPdfToVersion(v2.id, fakePdf);
    assert.ok(attached?.pdf_blob_hash);
    assert.equal(attached?.pdf_size, fakePdf.length);

    // v1 must remain completely clean without a PDF attachment
    const detail = store.getDocumentWithVersions(docId)!;
    const v1After = detail.versions.find((v) => v.id === v1Id)!;
    const v2After = detail.versions.find((v) => v.id === v2.id)!;
    assert.equal(v1After.pdf_blob_hash ?? null, null);
    assert.equal(v2After.pdf_blob_hash, attached?.pdf_blob_hash);
    assert.deepEqual(store.readBlob(v2After.pdf_blob_hash!), fakePdf);

    // Removing attached PDF keeps the version intact
    const detached = store.removePdfFromVersion(v2.id)!;
    assert.equal(detached.pdf_blob_hash ?? null, null);
    assert.equal(detached.pdf_size ?? 0, 0);
    assert.equal(store.getDocumentWithVersions(docId)!.versions.length, 2);
  } finally {
    cleanup();
  }
});

test('listDocuments orders distinct earlier AI models ahead of the last-modified AI', () => {
  const { store, cleanup } = createTempDb();
  try {
    const { docId, verId: v1 } = store.createDocumentWithVersion({
      title: '多 AI 协同方案',
      aiModel: 'ChatGPT',
      contentText: 'v1',
      createdAt: '2026-12-15T10:00:00.000Z',
    });
    const v2 = store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v1,
      aiModel: 'Claude',
      contentText: 'v2',
      createdAt: '2026-12-15T11:00:00.000Z',
    });
    store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v2.id,
      aiModel: 'Gemini',
      contentText: 'v2.1',
      setAsCurrent: false,
      createdAt: '2026-12-15T12:00:00.000Z',
    });
    store.addVersionToDocument({
      documentId: docId,
      parentVersionId: v2.id,
      aiModel: 'Claude',
      contentText: 'v3',
      createdAt: '2026-12-15T13:00:00.000Z',
    });

    const docs = store.listDocuments();
    assert.equal(docs.length, 1);
    assert.deepEqual(docs[0].ai_models, ['ChatGPT', 'Gemini', 'Claude']);
  } finally {
    cleanup();
  }
});

test('soft-deletes documents and versions into Trash, restores without label collision, and purges unreferenced blobs', () => {
  const { store, dir, cleanup } = createTempDb();
  try {
    const { docId: docA, verId: a1 } = store.createDocumentWithVersion({
      title: '回收站测试文档 A',
      aiModel: 'Claude',
      note: 'A 首版',
      contentText: '文档 A 第一版正文内容',
    });
    const a2 = store.addVersionToDocument({
      documentId: docA,
      parentVersionId: a1,
      aiModel: 'Gemini',
      note: 'A 第二版',
      contentText: '文档 A 第二版正文内容',
    });

    const { docId: docB, verId: b1 } = store.createDocumentWithVersion({
      title: '回收站测试文档 B',
      aiModel: 'Antigravity',
      note: 'B 唯一版本',
      contentText: '文档 B 独有正文内容',
    });

    const a2BlobHash = a2.blob_hash;
    const b1BlobHash = store.getVersionById(b1)!.blob_hash;
    const blobsDir = path.join(dir, 'blobs');
    assert.ok(fs.existsSync(path.join(blobsDir, a2BlobHash)));
    assert.ok(fs.existsSync(path.join(blobsDir, b1BlobHash)));

    // 1. Soft-delete v2 of docA -> still in Trash, hidden from live views
    const delA2 = store.deleteVersion(a2.id);
    assert.equal(delA2.deleted, true);
    assert.equal(delA2.documentDeleted, false);
    assert.equal(delA2.fallbackVersionId, a1);
    assert.equal(store.getDocumentWithVersions(docA)!.versions.length, 1);

    // 2. Adding a new version while a2 is in Trash must not collide with 'v2'
    const a3 = store.addVersionToDocument({
      documentId: docA,
      parentVersionId: a1,
      aiModel: 'DeepSeek',
      contentText: '文档 A 新建第三版',
    });
    assert.equal(a3.version_label, 'v3');

    // 3. Deleting the sole version of docB soft-deletes docB cleanly as a single Trash document
    const delB1 = store.deleteVersion(b1);
    assert.equal(delB1.deleted, true);
    assert.equal(delB1.documentDeleted, true);
    assert.equal(store.listDocuments().length, 1);
    assert.equal(store.findDocumentByTitle('回收站测试文档 B'), undefined);
    assert.equal(store.listTimeline({ q: '独有正文' }).length, 0);

    // Export should exclude trashed docs & versions
    const exportDir = path.join(dir, 'exported-trash-check');
    assert.equal(store.exportAllToFolder(exportDir), 1);

    // Trash should have 2 items: docB (document) and a2 (version)
    assert.equal(store.getFacets().stats.trash_count, 2);
    const trash = store.listTrash();
    assert.equal(trash.length, 2);
    assert.ok(trash.some((t) => t.kind === 'document' && t.id === docB));
    assert.ok(trash.some((t) => t.kind === 'version' && t.id === a2.id && t.version_label === 'v2'));

    // 4. Restore a2 -> docA now has v1, v2, v3 with no collisions
    const restoredA2 = store.restoreVersion(a2.id);
    assert.ok(restoredA2);
    const docADetail = store.getDocumentWithVersions(docA)!;
    assert.equal(docADetail.versions.length, 3);
    assert.deepEqual(
      docADetail.versions.map((v) => v.version_label),
      ['v1', 'v2', 'v3']
    );
    assert.equal(store.listTrash().length, 1);

    // 5. Restore docB -> back in active library with its version intact
    const restoredB = store.restoreDocument(docB);
    assert.ok(restoredB);
    assert.equal(restoredB!.versions.length, 1);
    assert.equal(restoredB!.current_version_id, b1);
    assert.equal(store.listDocuments().length, 2);
    assert.equal(store.listTrash().length, 0);

    // 6. Move docB and a2 back to Trash, then emptyTrash -> permanently deletes rows & sweeps blobs
    assert.equal(store.deleteDocument(docB), true);
    assert.equal(store.deleteVersion(a2.id).deleted, true);
    assert.equal(store.listTrash().length, 2);

    const purged = store.emptyTrash();
    assert.equal(purged, 2);
    assert.equal(store.listTrash().length, 0);
    assert.equal(store.getFacets().stats.trash_count, 0);
    assert.equal(fs.existsSync(path.join(blobsDir, a2BlobHash)), false);
    assert.equal(fs.existsSync(path.join(blobsDir, b1BlobHash)), false);
    // Active v1 blob must remain intact
    const a1BlobHash = store.getVersionById(a1)!.blob_hash;
    assert.equal(fs.existsSync(path.join(blobsDir, a1BlobHash)), true);
  } finally {
    cleanup();
  }
});

test('enforces explicit dataDir, atomic blob writes, and transactional rollback with nested savepoints', () => {
  assert.throws(() => new WorkbenchDatabase(''), /explicit dataDir/);

  const { store, dir, cleanup } = createTempDb();
  try {
    const blobsDir = path.join(dir, 'blobs');
    const payload = Buffer.from('原子写入测试内容-atomic-blob-payload', 'utf8');
    const hash = store.saveBlob(payload);
    assert.deepEqual(store.readBlob(hash), payload);
    // Atomic rename leaves zero .tmp residue behind
    const leftoverTmp = fs.readdirSync(blobsDir).filter((f) => f.endsWith('.tmp'));
    assert.equal(leftoverTmp.length, 0);

    // An in-flight .tmp file must NOT be deleted by cleanupUnreferencedBlobs
    const inflightTmp = path.join(blobsDir, '.inflight-test.tmp');
    fs.writeFileSync(inflightTmp, Buffer.from('partial'));
    store.cleanupUnreferencedBlobs();
    assert.equal(fs.existsSync(inflightTmp), true);
    fs.rmSync(inflightTmp, { force: true });

    // Top-level transaction rollback leaves zero partial documents/versions
    assert.throws(() => {
      store.withTransaction(() => {
        store.createDocumentWithVersion({
          title: '应当回滚的文档',
          aiModel: 'Claude',
          contentText: '事务内写入但随后失败',
        });
        assert.equal(store.listDocuments().length, 1);
        throw new Error('simulated mid-transaction failure');
      });
    }, /simulated mid-transaction failure/);
    assert.equal(store.listDocuments().length, 0);

    // Nested savepoint rollback preserves outer transaction work cleanly
    store.withTransaction(() => {
      store.createDocumentWithVersion({
        title: '外层保留文档',
        aiModel: 'Gemini',
        contentText: '外层成功提交',
      });
      assert.throws(() => {
        store.withTransaction(() => {
          store.createDocumentWithVersion({
            title: '内层回滚文档',
            aiModel: 'Claude',
            contentText: '内层抛错应回滚',
          });
          throw new Error('inner savepoint failure');
        });
      }, /inner savepoint failure/);
    });
    const finalDocs = store.listDocuments();
    assert.equal(finalDocs.length, 1);
    assert.equal(finalDocs[0].title, '外层保留文档');
  } finally {
    cleanup();
  }
});

test('separates favorites, pinned-favorites, and finalized docs cleanly and pins only within Favorites view', () => {
  const { store, cleanup } = createTempDb();
  try {
    const pinnedFav = store.createDocumentWithVersion({
      title: '置顶收藏草稿',
      status: 'iterating',
      aiModel: 'Claude',
      contentText: '迭代中但置顶收藏',
      createdAt: '2026-12-20T08:00:00.000Z',
    });
    // Pinning before favoriting must be rejected
    assert.throws(() => store.updateDocument(pinnedFav.docId, { pinned: true }), /先收藏/);
    store.updateDocument(pinnedFav.docId, { starred: true });
    store.updateDocument(pinnedFav.docId, { pinned: true });

    const regularFav = store.createDocumentWithVersion({
      title: '普通收藏文档',
      status: 'final',
      aiModel: 'Gemini',
      contentText: '已定稿且普通收藏',
      createdAt: '2026-12-21T08:00:00.000Z',
    });
    store.updateDocument(regularFav.docId, { starred: true });

    const plainNewest = store.createDocumentWithVersion({
      title: '最新普通文档',
      status: 'final',
      aiModel: 'Antigravity',
      contentText: '已定稿未收藏',
      createdAt: '2026-12-22T08:00:00.000Z',
    });

    const stats = store.getFacets().stats;
    assert.equal(stats.total_documents, 3);
    assert.equal(stats.final_documents, 2);
    assert.equal(stats.starred_documents, 2);
    assert.equal(stats.pinned_documents, 1);

    const finals = store.listDocuments({ status: 'final' }).map((d) => d.id).sort();
    assert.deepEqual(finals, [regularFav.docId, plainNewest.docId].sort());

    // Favorites view returns both starred docs with pinned-favorite sorted first
    const favOrder = store.listDocuments({ starredOnly: true }).map((d) => d.id);
    assert.deepEqual(favOrder, [pinnedFav.docId, regularFav.docId]);

    // Pinned-only filter returns only pinned-favorite
    const pinnedOnly = store.listDocuments({ pinnedOnly: true }).map((d) => d.id);
    assert.deepEqual(pinnedOnly, [pinnedFav.docId]);

    // Non-Favorites list does NOT float pinned docs ahead of newer updated_at
    const allOrder = store.listDocuments({});
    assert.equal(allOrder[0].id, plainNewest.docId);

    const starredTimeline = store.listTimeline({ starredOnly: true }).map((v) => v.document_id).sort();
    assert.deepEqual(starredTimeline, [pinnedFav.docId, regularFav.docId].sort());

    // Removing favorite automatically clears pinned too
    const unstarred = store.updateDocument(pinnedFav.docId, { starred: false });
    assert.ok(unstarred);
    assert.equal(unstarred.starred, 0);
    assert.equal(unstarred.pinned, 0);
    assert.equal(store.getFacets().stats.starred_documents, 1);
    assert.equal(store.getFacets().stats.pinned_documents, 0);
  } finally {
    cleanup();
  }
});

test('rolls back newly created orphan blob on DB failure, preserves shared blobs, and honors minAgeMs in startup GC', () => {
  const { store, dir, cleanup } = createTempDb();
  try {
    const blobsDir = path.join(dir, 'blobs');

    // 1. Failing addVersionToDocument with brand-new content immediately cleans up the newly created orphan blob
    const uniqueText = 'only-for-failed-tx-unique-content';
    const expectedOrphanHash = store.saveBlobDetailed(Buffer.from('seed-check', 'utf8'));
    assert.equal(expectedOrphanHash.created, true);
    // Re-saving same buffer must report created: false
    assert.equal(store.saveBlobDetailed(Buffer.from('seed-check', 'utf8')).created, false);

    assert.throws(() => {
      store.addVersionToDocument({
        documentId: 'doc_non_existent_id',
        aiModel: 'Claude',
        contentText: uniqueText,
      });
    }, /文档不存在/);

    // Verify no blob matching uniqueText was left behind on disk
    const existingBlobsAfterFail = fs.readdirSync(blobsDir);
    assert.equal(existingBlobsAfterFail.length, 1); // only 'seed-check' from above

    // 2. Shared blob: docA owns sharedText; failing addVersionToDocument with identical sharedText must NOT delete it
    const sharedText = 'shared-blob-protected-across-docs';
    const { verId: vA } = store.createDocumentWithVersion({
      title: '共享 Blob 文档 A',
      aiModel: 'Gemini',
      contentText: sharedText,
    });
    const sharedHash = store.getVersionById(vA)!.blob_hash;
    assert.equal(fs.existsSync(path.join(blobsDir, sharedHash)), true);

    assert.throws(() => {
      store.addVersionToDocument({
        documentId: 'doc_non_existent_id',
        aiModel: 'Claude',
        contentText: sharedText,
      });
    }, /文档不存在/);
    // Shared blob must still be intact!
    assert.equal(fs.existsSync(path.join(blobsDir, sharedHash)), true);
    assert.deepEqual(store.readBlob(sharedHash), Buffer.from(sharedText, 'utf8'));

    // 3. Startup GC with minAgeMs=60_000 skips fresh (<60s) orphan blobs and removes aged (>60s) orphan blobs
    const freshOrphanHash = store.saveBlobDetailed(Buffer.from('fresh-orphan-under-60s', 'utf8')).hash;
    const oldOrphanHash = store.saveBlobDetailed(Buffer.from('aged-orphan-over-60s', 'utf8')).hash;
    const oldOrphanPath = path.join(blobsDir, oldOrphanHash);
    const twoMinutesAgo = new Date(Date.now() - 120_000);
    fs.utimesSync(oldOrphanPath, twoMinutesAgo, twoMinutesAgo);

    const swept = store.cleanupUnreferencedBlobs({ minAgeMs: 60_000 });
    assert.equal(swept, 1);
    assert.equal(fs.existsSync(oldOrphanPath), false);
    assert.equal(fs.existsSync(path.join(blobsDir, freshOrphanHash)), true);
    assert.equal(fs.existsSync(path.join(blobsDir, sharedHash)), true);
  } finally {
    cleanup();
  }
});

test('listTimeline extracts centered context excerpt around deep full-text search matches', () => {
  const { store, cleanup } = createTempDb();
  try {
    const padding = '这是一段很长的前置实验背景描述文字。'.repeat(40);
    store.createDocumentWithVersion({
      title: '长篇核反应堆实验报告',
      aiModel: 'Claude',
      contentText: `${padding}这里出现了深处关键术语：慢化剂温度系数测定方法，以及后续结论。`,
    });

    const hits = store.listTimeline({ q: '慢化剂温度系数' });
    assert.equal(hits.length, 1);
    assert.ok(hits[0].excerpt.includes('慢化剂温度系数'));
    assert.ok(hits[0].excerpt.startsWith('…'));
  } finally {
    cleanup();
  }
});

test('P2 #8: outer transaction rollback after attachPdfToVersion or removePdfFromVersion preserves original PDF blob byte-for-byte', () => {
  const { store, cleanup } = createTempDb();
  try {
    const { verId } = store.createDocumentWithVersion({
      title: 'PDF 事务回滚测试',
      fileExt: '.docx',
      contentText: '正文',
    });
    const pdf1 = Buffer.from('%PDF-1.7\noriginal-pdf-v1\n%%EOF\n', 'utf8');
    const pdf2 = Buffer.from('%PDF-1.7\nreplacement-pdf-v2\n%%EOF\n', 'utf8');
    const attached1 = store.attachPdfToVersion(verId, pdf1)!;
    const hash1 = attached1.pdf_blob_hash!;
    assert.deepEqual(store.readBlob(hash1), pdf1);

    // 1. Replace PDF inside outer transaction that then rolls back -> pdf1 MUST still be readable byte-for-byte!
    assert.throws(() => {
      store.withTransaction(() => {
        store.attachPdfToVersion(verId, pdf2);
        throw new Error('outer rollback after replace pdf');
      });
    }, /outer rollback after replace pdf/);
    assert.equal(store.getVersionById(verId)!.pdf_blob_hash, hash1);
    assert.deepEqual(store.readBlob(hash1), pdf1);

    // 2. Remove PDF inside outer transaction that then rolls back -> pdf1 MUST still be readable byte-for-byte!
    assert.throws(() => {
      store.withTransaction(() => {
        store.removePdfFromVersion(verId);
        throw new Error('outer rollback after remove pdf');
      });
    }, /outer rollback after remove pdf/);
    assert.equal(store.getVersionById(verId)!.pdf_blob_hash, hash1);
    assert.deepEqual(store.readBlob(hash1), pdf1);
  } finally {
    cleanup();
  }
});
