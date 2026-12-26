import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  assertValidAppId,
  discoverPeer,
  readRuntimeRecord,
  requestPeerEndpoint,
  runtimeFilePath,
  startSuiteBridgeServer,
  writeInstallRecord,
} from '../electron/inkSuite.js';
import { WorkbenchDatabase } from '../core/database.js';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('InkSuite mutual discovery hides peer when missing or uninstalled and exposes icon when present', (t) => {
  const dir = makeTempDir('moxu-suite-disc-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.throws(() => assertValidAppId('../evil'));
  assert.throws(() => assertValidAppId('BadId'));
  assert.equal(discoverPeer(dir, 'moyi'), null);

  const fakeExe = path.join(dir, 'fake-electron.exe');
  const fakeAppDir = path.join(dir, 'moyi-app');
  const fakeIcon = path.join(fakeAppDir, 'moyi.png');
  fs.mkdirSync(fakeAppDir, { recursive: true });
  fs.writeFileSync(fakeExe, 'stub');
  fs.writeFileSync(fakeIcon, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  writeInstallRecord(dir, {
    id: 'moyi',
    name: '墨议',
    nameEn: 'Moyi',
    version: '0.5.0',
    executablePath: fakeExe,
    launchArgs: [fakeAppDir],
    cwd: fakeAppDir,
    iconPath: fakeIcon,
    capabilities: ['workspace-flip', 'discuss-version'],
  });

  const peer = discoverPeer(dir, 'moyi');
  assert.ok(peer);
  assert.equal(peer.id, 'moyi');
  assert.equal(peer.name, '墨议');
  assert.equal(peer.running, false);
  assert.ok(peer.iconDataUrl?.startsWith('data:image/png;base64,'));

  // Deleting app directory simulates uninstall -> discovery immediately returns null
  fs.rmSync(fakeAppDir, { recursive: true, force: true });
  assert.equal(discoverPeer(dir, 'moyi'), null);
});

test('InkSuite loopback server enforces Bearer auth, rejects Origin header, and protects newer runtime ownership on close', async (t) => {
  const dir = makeTempDir('moxu-suite-sec-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const notifications: unknown[] = [];
  const bridge = await startSuiteBridgeServer(
    dir,
    'moxu',
    { theme: 'light', stylePreset: 'swiss' },
    {
      getHealth: () => ({ visible: true }),
      onActivate: (req) => ({ visible: true, echoAction: req.action }),
      onNotify: (req) => {
        notifications.push(req);
      },
    }
  );

  const rt = readRuntimeRecord(dir, 'moxu');
  assert.ok(rt);
  assert.equal(rt.port, bridge.port);

  // Origin header must be blocked with 403 even with valid Bearer token
  const originStatus = await new Promise<number>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: rt.port,
        path: '/health',
        method: 'GET',
        headers: {
          Authorization: `Bearer ${rt.token}`,
          Origin: 'https://malicious.example',
        },
      },
      (res) => resolve(res.statusCode || 0)
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(originStatus, 403);

  // Wrong token must fail with 401
  await assert.rejects(() =>
    requestPeerEndpoint({ ...rt, token: '0'.repeat(64) }, 'GET', '/health')
  );

  // Valid notify + activate succeed
  await requestPeerEndpoint(rt, 'POST', '/notify', {
    from: 'moyi',
    type: 'task-status',
    busy: false,
    completedWhileHidden: true,
    title: '复核完成',
  });
  assert.equal(notifications.length, 1);

  const act = await requestPeerEndpoint<{ ok: boolean; echoAction: string }>(rt, 'POST', '/activate', {
    from: 'moyi',
    action: 'flip',
    theme: 'dark',
    stylePreset: 'craft',
  });
  assert.equal(act.ok, true);
  assert.equal(act.echoAction, 'flip');

  // If a newer instance replaces runtime.json, closing the older instance must NOT delete the newer file
  const newerBridge = await startSuiteBridgeServer(
    dir,
    'moxu',
    { theme: 'dark', stylePreset: 'swiss' },
    {
      getHealth: () => ({ visible: true }),
      onActivate: () => ({ visible: true }),
    }
  );
  await bridge.close();
  const stillLive = readRuntimeRecord(dir, 'moxu');
  assert.ok(stillLive);
  assert.equal(stillLive.token, newerBridge.token);

  await newerBridge.close();
  assert.equal(fs.existsSync(runtimeFilePath(dir, 'moxu')), false);
});

test('InkSuite /save-version validates source hash, rejects trashed docs, and saves replies idempotently', async (t) => {
  const dir = makeTempDir('moxu-suite-ver-');
  const regDir = path.join(dir, 'reg');
  const dataDir = path.join(dir, 'data');

  const store = new WorkbenchDatabase(dataDir);
  const { docId, verId } = store.createDocumentWithVersion({
    title: '传热学笔记',
    aiModel: 'Claude',
    contentText: '# 第一章\n\n稳态导热正文',
    fileExt: '.md',
  });
  const baseVer = store.getVersionById(verId)!;
  const created = { id: docId };

  const bridge = await startSuiteBridgeServer(
    regDir,
    'moxu',
    {},
    {
      getHealth: () => ({ visible: true }),
      onActivate: () => ({ visible: true }),
      onSaveVersion: (req) => {
        const ver = store.getVersionById(req.parentVersionId);
        const doc = ver ? store.getDocumentWithVersions(ver.document_id) : null;
        if (!ver || !doc || doc.id !== req.docId || !doc.versions.some((x) => x.id === ver.id)) {
          throw Object.assign(new Error('原文档或版本已移入回收站'), { statusCode: 404 });
        }
        if (req.expectedBlobHash && ver.blob_hash !== req.expectedBlobHash) {
          throw Object.assign(new Error('源版本发生变化'), { statusCode: 409 });
        }
        const existing = doc.versions.find(
          (x) => x.parent_version_id === ver.id && x.note === req.note && x.content_text === req.contentText
        );
        if (existing) return { label: existing.version_label, versionId: existing.id, duplicate: true };
        const entry = store.addVersionToDocument({
          documentId: doc.id,
          parentVersionId: ver.id,
          aiModel: req.aiModel,
          note: req.note,
          contentText: req.contentText,
          fileExt: '.md',
          setAsCurrent: false,
        });
        return { label: entry.version_label, versionId: entry.id, duplicate: false };
      },
    }
  );
  t.after(async () => {
    await bridge.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const rt = readRuntimeRecord(regDir, 'moxu')!;

  // Hash mismatch rejected with 409
  await assert.rejects(
    () =>
      requestPeerEndpoint(rt, 'POST', '/save-version', {
        from: 'moyi',
        docId: created.id,
        parentVersionId: baseVer.id,
        expectedBlobHash: 'stale-hash',
        aiModel: 'Codex',
        note: '墨议 · chat1 · 100',
        contentText: '# 修订稿',
      }),
    /源版本发生变化/
  );

  // First valid save creates new version without changing current_version_id
  const first = await requestPeerEndpoint<{ ok: boolean; label: string; duplicate: boolean }>(
    rt,
    'POST',
    '/save-version',
    {
      from: 'moyi',
      docId: created.id,
      parentVersionId: baseVer.id,
      expectedBlobHash: baseVer.blob_hash,
      aiModel: 'Codex',
      note: '墨议 · chat1 · 100',
      contentText: '# 修订稿',
    }
  );
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);

  // Repeating exact save is idempotent
  const second = await requestPeerEndpoint<{ ok: boolean; label: string; duplicate: boolean }>(
    rt,
    'POST',
    '/save-version',
    {
      from: 'moyi',
      docId: created.id,
      parentVersionId: baseVer.id,
      expectedBlobHash: baseVer.blob_hash,
      aiModel: 'Codex',
      note: '墨议 · chat1 · 100',
      contentText: '# 修订稿',
    }
  );
  assert.equal(second.duplicate, true);
  assert.equal(second.label, first.label);

  // Trashed document is rejected with 404
  store.deleteDocument(created.id);
  await assert.rejects(
    () =>
      requestPeerEndpoint(rt, 'POST', '/save-version', {
        from: 'moyi',
        docId: created.id,
        parentVersionId: baseVer.id,
        expectedBlobHash: baseVer.blob_hash,
        aiModel: 'Codex',
        note: '墨议 · chat1 · 200',
        contentText: '# 再次修订',
      }),
    /回收站/
  );
});
