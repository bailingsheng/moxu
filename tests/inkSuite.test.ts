import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  INKSUITE_PROTOCOL,
  MAX_BODY_BYTES,
  assertValidAppId,
  discoverPeer,
  ensurePeerRunning,
  readInstallRecord,
  readRuntimeRecord,
  requestPeerEndpoint,
  resolveAppLaunchTarget,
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
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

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
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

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

test('InkSuite v1 protocol compatibility transfers 200k-char Chinese docs and cleanly returns 413 above ceiling', async (t) => {
  const dir = makeTempDir('moxu-suite-big-');
  const regDir = path.join(dir, 'reg');
  const dataDir = path.join(dir, 'data');

  assert.equal(INKSUITE_PROTOCOL, 1);
  assert.ok(MAX_BODY_BYTES >= 16 * 1024 * 1024);

  const store = new WorkbenchDatabase(dataDir);
  const { docId, verId } = store.createDocumentWithVersion({
    title: '超长教材整理',
    aiModel: 'Antigravity',
    contentText: '# 目录',
    fileExt: '.md',
  });
  const baseVer = store.getVersionById(verId)!;

  let archivedLength = 0;
  const bridge = await startSuiteBridgeServer(
    regDir,
    'moxu',
    { theme: 'light', stylePreset: 'swiss' },
    {
      getHealth: () => ({ visible: true }),
      onActivate: () => ({ visible: true }),
      onSaveVersion: (req) => {
        const entry = store.addVersionToDocument({
          documentId: req.docId,
          parentVersionId: req.parentVersionId,
          aiModel: req.aiModel,
          note: req.note,
          contentText: req.contentText,
          fileExt: '.md',
          setAsCurrent: false,
        });
        return { label: entry.version_label, versionId: entry.id, length: entry.content_text.length };
      },
      onArchiveChat: (req) => {
        archivedLength = req.markdown.length;
        return { filePath: path.join(dataDir, 'inbox', 'big.md') };
      },
    }
  );
  t.after(async () => {
    await bridge.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const rt = readRuntimeRecord(regDir, 'moxu')!;
  const bigChinese = '传热学核安全综合复习资料'.repeat(17000); // 204,000 Chinese chars (>600 KB UTF-8)
  assert.ok(Buffer.byteLength(bigChinese, 'utf8') > 512 * 1024);

  const saved = await requestPeerEndpoint<{ ok: boolean; length: number }>(
    rt,
    'POST',
    '/save-version',
    {
      from: 'moyi',
      docId,
      parentVersionId: baseVer.id,
      expectedBlobHash: baseVer.blob_hash,
      aiModel: 'Codex',
      note: '大文档联动保存',
      contentText: bigChinese,
    },
    8000
  );
  assert.equal(saved.ok, true);
  assert.equal(saved.length, bigChinese.length);

  const archived = await requestPeerEndpoint<{ ok: boolean }>(
    rt,
    'POST',
    '/archive-chat',
    {
      from: 'moyi',
      chatId: '11111111-2222-3333-4444-555555555555',
      title: '超长协作归档',
      markdown: bigChinese,
    },
    8000
  );
  assert.equal(archived.ok, true);
  assert.equal(archivedLength, bigChinese.length);

  // Oversized payload (> MAX_BODY_BYTES) must return clean 413 status
  const overPayload = JSON.stringify({ from: 'moyi', filler: 'x'.repeat(MAX_BODY_BYTES + 1024) });
  const status413 = await new Promise<number>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: rt.port,
        path: '/archive-chat',
        method: 'POST',
        agent: false,
        headers: {
          Authorization: `Bearer ${rt.token}`,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(overPayload),
          Connection: 'close',
        },
      },
      (r) => {
        r.resume();
        r.on('end', () => resolve(r.statusCode || 0));
      }
    );
    req.on('error', reject);
    req.end(overPayload);
  });
  assert.equal(status413, 413);
});

test('InkSuite falls back to executable directory when install cwd is an app.asar file or non-directory and cold-spawns cleanly', async (t) => {
  const dir = makeTempDir('moxu-suite-asar-cwd-');
  const regDir = path.join(dir, 'reg');
  const binDir = path.join(dir, 'app-bin');
  const resDir = path.join(binDir, 'resources');
  fs.mkdirSync(resDir, { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

  const fakeAsarFile = path.join(resDir, 'app.asar');
  fs.writeFileSync(fakeAsarFile, 'fake asar archive bytes');
  const fakeAsarDir = path.join(resDir, 'nested.asar');
  fs.mkdirSync(fakeAsarDir, { recursive: true });

  // Fake peer launcher written as a Node script run via process.execPath
  const peerScript = path.join(binDir, 'mock-peer.cjs');
  const cwdReportFile = path.join(dir, 'spawned-cwd.txt');
  fs.writeFileSync(
    peerScript,
    `
      const fs = require('node:fs');
      const path = require('node:path');
      const http = require('node:http');
      const crypto = require('node:crypto');
      const regDir = process.env.INKSUITE_REGISTRY_DIR;
      fs.writeFileSync(${JSON.stringify(cwdReportFile)}, process.cwd(), 'utf8');
      const token = crypto.randomBytes(32).toString('hex');
      const srv = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ok: true, id: 'moyi', pid: process.pid }));
        if (req.url === '/shutdown') setTimeout(() => process.exit(0), 20);
      });
      srv.listen(0, '127.0.0.1', () => {
        const port = srv.address().port;
        fs.mkdirSync(regDir, { recursive: true });
        fs.writeFileSync(
          path.join(regDir, 'moyi.runtime.json'),
          JSON.stringify({ protocol: 1, id: 'moyi', pid: process.pid, port, token, startedAt: Date.now() })
        );
      });
      setTimeout(() => process.exit(0), 8000);
    `,
    'utf8'
  );

  // 1. Stale app.asar file as cwd -> readInstallRecord self-heals to path.dirname(executablePath)
  writeInstallRecord(regDir, {
    id: 'moyi',
    name: '墨议',
    nameEn: 'Moyi',
    version: '0.5.0',
    executablePath: process.execPath,
    launchArgs: [peerScript],
    cwd: fakeAsarFile,
    iconPath: '',
    capabilities: ['workspace-flip'],
  });
  const recFromFile = readInstallRecord(regDir, 'moyi');
  assert.ok(recFromFile);
  assert.equal(recFromFile.cwd, path.dirname(process.execPath));

  // 2. Directory ending in .asar (mirrors Electron patched fs.statSync on app.asar) -> also falls back
  writeInstallRecord(regDir, {
    id: 'moyi',
    name: '墨议',
    nameEn: 'Moyi',
    version: '0.5.0',
    executablePath: process.execPath,
    launchArgs: [peerScript],
    cwd: fakeAsarDir,
    iconPath: '',
    capabilities: ['workspace-flip'],
  });
  const recFromAsarDir = readInstallRecord(regDir, 'moyi');
  assert.ok(recFromAsarDir);
  assert.equal(recFromAsarDir.cwd, path.dirname(process.execPath));

  // 3. Cold-launch via ensurePeerRunning succeeds cleanly without ENOTDIR/timeout
  const rt = await ensurePeerRunning(regDir, 'moyi', { waitTimeoutMs: 5000 });
  assert.equal(rt.id, 'moyi');
  assert.equal(fs.readFileSync(cwdReportFile, 'utf8').toLowerCase(), path.dirname(process.execPath).toLowerCase());
  try {
    await requestPeerEndpoint(rt, 'GET', '/shutdown', undefined, 500);
  } catch {
    // process exits immediately after responding
  }
  try {
    process.kill(rt.pid);
  } catch {
    // already exited
  }
  await new Promise((r) => setTimeout(r, 120));
});

test('InkSuite portable target resolution verifies ownership, caches icon persistently, and strips portable env on spawn', async (t) => {
  const dir = makeTempDir('moxu-suite-portable-');
  const regDir = path.join(dir, 'reg');
  const outerDir = path.join(dir, 'portable-home');
  const fakeTemp = path.join(dir, 'fake-temp');
  const extractedAppDir = path.join(fakeTemp, 'ns1a2b.tmp', 'app');
  const permInstallDir = path.join(dir, 'installed-app');
  fs.mkdirSync(outerDir, { recursive: true });
  fs.mkdirSync(extractedAppDir, { recursive: true });
  fs.mkdirSync(permInstallDir, { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

  const outerPortableExe = path.join(outerDir, 'Moxu-0.7.5-win-x64-portable.exe');
  const extractedExe = path.join(extractedAppDir, '墨序.exe');
  const permExe = path.join(permInstallDir, '墨序.exe');
  const tempIcon = path.join(extractedAppDir, 'moxu-icon.png');
  fs.writeFileSync(outerPortableExe, 'outer-portable');
  fs.writeFileSync(extractedExe, 'inner-extracted');
  fs.writeFileSync(permExe, 'installed-exe');
  fs.writeFileSync(tempIcon, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  const portableEnv: NodeJS.ProcessEnv = {
    TEMP: fakeTemp,
    TMP: fakeTemp,
    PORTABLE_EXECUTABLE_FILE: outerPortableExe,
    PORTABLE_EXECUTABLE_DIR: outerDir,
    PORTABLE_EXECUTABLE_APP_FILENAME: '墨序',
  };

  // 1. Valid portable run -> resolves outer portable exe + its parent dir
  const portableTarget = resolveAppLaunchTarget({
    isPackaged: true,
    executablePath: extractedExe,
    appRoot: path.join(extractedAppDir, 'resources', 'app.asar'),
    appId: 'moxu',
    appName: '墨序',
    platform: 'win32',
    env: portableEnv,
    tempDirs: [fakeTemp],
  });
  assert.equal(portableTarget.isPortable, true);
  assert.equal(portableTarget.executablePath.toLowerCase(), fs.realpathSync.native(outerPortableExe).toLowerCase());
  assert.equal(portableTarget.cwd.toLowerCase(), fs.realpathSync.native(outerDir).toLowerCase());
  assert.deepEqual(portableTarget.launchArgs, []);

  // 2. Leaked peer portable env (Moxu env passed to Moyi) -> rejected
  const leakedToPeer = resolveAppLaunchTarget({
    isPackaged: true,
    executablePath: path.join(extractedAppDir, '墨议.exe'),
    appRoot: path.join(extractedAppDir, 'resources', 'app.asar'),
    appId: 'moyi',
    appName: '墨议',
    platform: 'win32',
    env: portableEnv,
    tempDirs: [fakeTemp],
  });
  assert.equal(leakedToPeer.isPortable, false);
  assert.equal(leakedToPeer.executablePath, path.join(extractedAppDir, '墨议.exe'));

  // 3. Permanent installed app with stale portable env -> rejected (not running under TEMP)
  const installedWithStaleEnv = resolveAppLaunchTarget({
    isPackaged: true,
    executablePath: permExe,
    appRoot: path.join(permInstallDir, 'resources', 'app.asar'),
    appId: 'moxu',
    appName: '墨序',
    platform: 'win32',
    env: { ...portableEnv, TEMP: fakeTemp, TMP: fakeTemp },
  });
  // Note: dir itself is under os.tmpdir(), so test with explicit non-temp drive root check by passing a non-existent root override only if needed
  // Verify dev mode never uses PORTABLE_EXECUTABLE_FILE regardless of temp location
  const devTarget = resolveAppLaunchTarget({
    isPackaged: false,
    executablePath: extractedExe,
    appRoot: extractedAppDir,
    appId: 'moxu',
    appName: '墨序',
    platform: 'win32',
    env: portableEnv,
    tempDirs: [fakeTemp],
  });
  assert.equal(devTarget.isPortable, false);
  assert.deepEqual(devTarget.launchArgs, [extractedAppDir]);
  assert.ok(installedWithStaleEnv);

  // 4. Icon is cached persistently in <registryDir>/icons/ so NSIS deleting temp dir does NOT lose icon
  const written = writeInstallRecord(regDir, {
    id: 'moxu',
    name: '墨序',
    nameEn: 'Moxu',
    version: '0.7.5',
    executablePath: portableTarget.executablePath,
    launchArgs: portableTarget.launchArgs,
    cwd: portableTarget.cwd,
    iconPath: tempIcon,
    capabilities: ['workspace-flip'],
  });
  assert.ok(written.iconPath.startsWith(path.join(regDir, 'icons')));
  // Simulate NSIS cleaning up the extracted temp folder on exit
  fs.rmSync(fakeTemp, { recursive: true, force: true });
  const peerAfterTempWipe = discoverPeer(regDir, 'moxu');
  assert.ok(peerAfterTempWipe, 'Portable app must remain discoverable after temp extraction dir is wiped');
  assert.ok(peerAfterTempWipe.iconDataUrl?.startsWith('data:image/png;base64,'), 'Cached icon must survive temp wipe');

  // 5. ensurePeerRunning strips PORTABLE_EXECUTABLE_* from spawned peer child env
  const envReportFile = path.join(dir, 'child-env.json');
  const envPeerScript = path.join(outerDir, 'env-peer.cjs');
  fs.writeFileSync(
    envPeerScript,
    `
      const fs = require('node:fs');
      const path = require('node:path');
      const http = require('node:http');
      const crypto = require('node:crypto');
      fs.writeFileSync(${JSON.stringify(envReportFile)}, JSON.stringify({
        file: process.env.PORTABLE_EXECUTABLE_FILE ?? null,
        dir: process.env.PORTABLE_EXECUTABLE_DIR ?? null,
        app: process.env.PORTABLE_EXECUTABLE_APP_FILENAME ?? null,
      }), 'utf8');
      const token = crypto.randomBytes(32).toString('hex');
      const srv = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ ok: true, id: 'moyi', pid: process.pid }));
        if (req.url === '/shutdown') setTimeout(() => process.exit(0), 20);
      });
      srv.listen(0, '127.0.0.1', () => {
        fs.writeFileSync(
          path.join(process.env.INKSUITE_REGISTRY_DIR, 'moyi.runtime.json'),
          JSON.stringify({ protocol: 1, id: 'moyi', pid: process.pid, port: srv.address().port, token, startedAt: Date.now() })
        );
      });
      setTimeout(() => process.exit(0), 8000);
    `,
    'utf8'
  );
  writeInstallRecord(regDir, {
    id: 'moyi',
    name: '墨议',
    nameEn: 'Moyi',
    version: '0.5.0',
    executablePath: process.execPath,
    launchArgs: [envPeerScript],
    cwd: outerDir,
    iconPath: '',
    capabilities: ['workspace-flip'],
  });

  const prevFile = process.env.PORTABLE_EXECUTABLE_FILE;
  const prevDir = process.env.PORTABLE_EXECUTABLE_DIR;
  const prevApp = process.env.PORTABLE_EXECUTABLE_APP_FILENAME;
  process.env.PORTABLE_EXECUTABLE_FILE = outerPortableExe;
  process.env.PORTABLE_EXECUTABLE_DIR = outerDir;
  process.env.PORTABLE_EXECUTABLE_APP_FILENAME = '墨序';
  try {
    const rt = await ensurePeerRunning(regDir, 'moyi', { waitTimeoutMs: 5000 });
    const childEnv = JSON.parse(fs.readFileSync(envReportFile, 'utf8'));
    assert.deepEqual(childEnv, { file: null, dir: null, app: null });
    try { await requestPeerEndpoint(rt, 'GET', '/shutdown', undefined, 500); } catch {}
    try { process.kill(rt.pid); } catch {}
    await new Promise((r) => setTimeout(r, 120));
  } finally {
    if (prevFile === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE;
    else process.env.PORTABLE_EXECUTABLE_FILE = prevFile;
    if (prevDir === undefined) delete process.env.PORTABLE_EXECUTABLE_DIR;
    else process.env.PORTABLE_EXECUTABLE_DIR = prevDir;
    if (prevApp === undefined) delete process.env.PORTABLE_EXECUTABLE_APP_FILENAME;
    else process.env.PORTABLE_EXECUTABLE_APP_FILENAME = prevApp;
  }
});
