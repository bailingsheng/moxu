import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkbenchDatabase } from '../electron/database';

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
