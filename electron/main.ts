import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
  shell,
  Tray,
} from 'electron';
import type {
  WorkbenchEvent,
  ListFilterParams,
  SerializedUploadFile,
  ShortcutStatusMap,
} from '../shared/types.js';
import { finalizeExportFileName } from '../shared/sendName.js';
import { changeWork, workIndex, workTask, sourceBytes, versionBytes } from '../core/workflow.js';
import { writeFullBackupToFile, restoreFullBackupFromFile } from '../core/backup.js';
import type { WorkRequest } from '../shared/workflow.js';
import { WorkbenchDatabase, sanitizeFileName } from '../core/database.js';
import { parseFileBuffer } from '../core/parser.js';
import { copyFileToSystemClipboard, exportDocumentToPdf } from './pdfExport.js';
import { SettingsStore } from './settings.js';
import { registerAllShortcuts } from './shortcuts.js';
import { FolderWatcherService } from '../core/watcher.js';
import {
  discoverPeer,
  ensurePeerRunning,
  notifyPeerIfRunning,
  pingPeerRuntime,
  requestPeerEndpoint,
  resolveAppLaunchTarget,
  resolveRegistryDir,
  startSuiteBridgeServer,
  watchPeerInstall,
  writeInstallRecord,
  type SuiteBridgeHandle,
  type SuitePeerInfo,
  type SuiteWindowBounds,
} from './inkSuite.js';

// Register custom local protocol before app is ready (zero HTTP port needed!)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'folio',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let dbStore: WorkbenchDatabase;
let settingsStore: SettingsStore;
let watcherService: FolderWatcherService;
let suiteRegistryDir = '';
let suiteBridge: SuiteBridgeHandle | null = null;
let unwatchSuitePeer: (() => void) | null = null;
let currentPeerInfo: SuitePeerInfo | null = null;
let currentThemeMode: 'light' | 'dark' = 'light';
let currentStylePreset: 'swiss' | 'craft' = 'swiss';
let themeColorInitialized = false;
let suppressPeerThemeEcho = false;
let suiteFlipping = false;
let activatedBySuiteHandoff = false;
const isSuiteHandoffLaunch = process.argv.includes('--inksuite-handoff');
const PEER_APP_ID = 'moyi';

function getAppRoot(): string {
  return app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..');
}

function getIconPath(): string {
  const candidates = [
    path.join(getAppRoot(), 'assets', 'moxu.ico'),
    path.join(process.resourcesPath || '', 'assets', 'moxu.ico'),
    path.join(getAppRoot(), 'assets', 'folio.ico'),
    path.join(process.resourcesPath || '', 'assets', 'folio.ico'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || candidates[0];
}

function getPngIconPath(): string {
  const candidates = [
    ...(app.isPackaged
      ? [path.join(process.resourcesPath || '', 'app.asar.unpacked', 'assets', 'moxu-icon.png')]
      : []),
    path.join(getAppRoot(), 'assets', 'moxu-icon.png'),
    path.join(process.resourcesPath || '', 'assets', 'moxu-icon.png'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || candidates[0];
}

function resolveDataDir(): string {
  if (!app.isPackaged) {
    // Keep dev data cleanly inside project/data so existing drafts stay visible immediately
    return path.join(getAppRoot(), 'data');
  }
  return path.join(app.getPath('userData'), 'data');
}

function broadcastEvent(evt: WorkbenchEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('folio:event', evt);
  }
}

function safeSetOpacity(target: BrowserWindow | null, value: number): void {
  if (!target || target.isDestroyed()) return;
  try {
    target.setOpacity(Math.max(0, Math.min(1, value)));
  } catch {
    // Ignore on window managers without opacity support
  }
}

async function fadeInWindow(target: BrowserWindow): Promise<void> {
  if (target.isDestroyed()) return;
  try {
    safeSetOpacity(target, 0);
    if (target.isMinimized()) target.restore();
    target.show();
    target.setAlwaysOnTop(true);
    target.focus();
    target.moveTop();
    target.setAlwaysOnTop(false);
    const steps = [0.18, 0.4, 0.64, 0.84, 0.96, 1];
    for (const alpha of steps) {
      await new Promise((r) => setTimeout(r, 16));
      if (target.isDestroyed()) return;
      safeSetOpacity(target, alpha);
    }
  } finally {
    safeSetOpacity(target, 1);
  }
}

function showAndFocusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  safeSetOpacity(mainWindow, 1);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  // Punch through Windows foreground lock when waking from tray or second-instance launch
  mainWindow.setAlwaysOnTop(true);
  mainWindow.focus();
  mainWindow.moveTop();
  mainWindow.setAlwaysOnTop(false);
}

function triggerQuickCaptureClipboard(): void {
  const text = clipboard.readText() || '';
  showAndFocusWindow();
  broadcastEvent({
    type: 'quick_capture_clipboard',
    clipboardText: text,
  });
}

let lastShortcutStatus: ShortcutStatusMap | undefined;

function registerShortcuts(): ShortcutStatusMap {
  const cfg = settingsStore.get();
  lastShortcutStatus = registerAllShortcuts(cfg, globalShortcut, {
    onToggleWindow: () => {
      if (!mainWindow) return;
      if (mainWindow.isVisible() && mainWindow.isFocused()) {
        mainWindow.hide();
      } else {
        showAndFocusWindow();
      }
    },
    onQuickCapture: () => {
      triggerQuickCaptureClipboard();
    },
  });
  return lastShortcutStatus;
}

function applyLoginItemSetting(): void {
  try {
    const cfg = settingsStore.get();
    if (app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: cfg.launchAtStartup });
    }
  } catch (err) {
    console.warn('[Startup] setLoginItemSettings skipped:', err);
  }
}

function refreshTrayMenu(): void {
  if (!tray) return;
  const cfg = settingsStore.get();
  const captureHint = (cfg.quickCaptureShortcut || '').trim().replace('CommandOrControl', 'Ctrl');
  const captureLabel = captureHint ? `剪贴板一键收录 (${captureHint})` : '剪贴板一键收录';
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开墨序', click: () => showAndFocusWindow() },
      {
        label: captureLabel,
        click: () => triggerQuickCaptureClipboard(),
      },
      { type: 'separator' },
      { label: '打开本地数据目录', click: () => shell.openPath(dbStore.dataDir) },
      { type: 'separator' },
      {
        label: '完全退出墨序',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ])
  );
}

function createTray(): void {
  const iconPath = getIconPath();
  if (!fs.existsSync(iconPath)) return;
  const img = nativeImage.createFromPath(iconPath);
  tray = new Tray(img);
  tray.setToolTip('墨序 · Moxu');

  refreshTrayMenu();
  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide();
    } else {
      showAndFocusWindow();
    }
  });
}

function getTitleBarColors(theme: 'light' | 'dark', stylePreset: 'swiss' | 'craft') {
  if (stylePreset === 'craft') {
    return theme === 'dark'
      ? { bg: '#141312', symbol: '#f2efe9' }
      : { bg: '#edeae4', symbol: '#22201d' };
  }
  return theme === 'dark'
    ? { bg: '#09090b', symbol: '#fafafa' }
    : { bg: '#ffffff', symbol: '#09090b' };
}

function createWindow(): void {
  const iconPath = getIconPath();
  const initialCfg = settingsStore.get();
  const initialStyle = initialCfg.stylePreset || 'swiss';
  const initialTheme: 'light' | 'dark' =
    initialCfg.themePreference === 'dark'
      ? 'dark'
      : initialCfg.themePreference === 'system' && nativeTheme.shouldUseDarkColors
        ? 'dark'
        : 'light';
  currentThemeMode = initialTheme;
  currentStylePreset = initialStyle;
  const initialColors = getTitleBarColors(initialTheme, initialStyle);

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 940,
    minHeight: 600,
    show: false,
    title: '墨序 · Moxu',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: initialColors.bg,
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32'
      ? {
          titleBarOverlay: {
            color: initialColors.bg,
            symbolColor: initialColors.symbol,
            height: 36,
          },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!isSuiteHandoffLaunch) {
      showAndFocusWindow();
    }
  });

  mainWindow.on('focus', () => {
    if (!suiteRegistryDir) return;
    const next = discoverPeer(suiteRegistryDir, PEER_APP_ID);
    const prevKey = currentPeerInfo ? `${currentPeerInfo.id}:${currentPeerInfo.version}:${currentPeerInfo.running}` : 'null';
    const nextKey = next ? `${next.id}:${next.version}:${next.running}` : 'null';
    currentPeerInfo = next;
    if (prevKey !== nextKey && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('suite:peer-changed', currentPeerInfo);
    }
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && settingsStore.get().minimizeToTray && tray) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  // External http/https links open in the user's real default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(getAppRoot(), 'dist', 'index.html'));
  }
}

function toNodeBuffer(data: ArrayBuffer | Uint8Array): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(new Uint8Array(data));
}

function registerIpcHandlers(): void {
  ipcMain.handle('work:index', () => workIndex(dbStore.db));
  ipcMain.handle('work:task', (_e, id: string) => workTask(dbStore.db,id));
  ipcMain.handle('work:source', (_e, id: string) => sourceBytes(dbStore,id));
  ipcMain.handle('work:version', (_e, id: string) => versionBytes(dbStore,id));
  ipcMain.handle('work:change', async (_e, request: WorkRequest, files?: SerializedUploadFile[]) => {
    const list = Array.isArray(files) ? files : [];
    const task = await changeWork(dbStore,request,list.map(f => ({ name:f.name,bytes:toNodeBuffer(f.data) })));
    broadcastEvent({ type:'work_updated', documentId: task?.docId || undefined });
    return task;
  });
  ipcMain.handle('db:getLibrary', () => dbStore.getLibrary());
  ipcMain.handle('db:changeLibrary', (_e, command) => {
    const result = dbStore.changeLibrary(command);
    broadcastEvent({ type: 'library_updated' });
    if (command?.type === 'save' || command?.type === 'delete') {
      broadcastEvent({ type: 'work_updated' });
    }
    return result;
  });
  ipcMain.handle('db:getFacets', () => dbStore.getFacets());
  ipcMain.handle('db:getDocuments', (_e, params?: ListFilterParams) => dbStore.listDocuments(params));
  ipcMain.handle('db:getTimeline', (_e, params?: ListFilterParams) => dbStore.listTimeline(params));
  ipcMain.handle('db:getDocument', (_e, id: string) => {
    const doc = dbStore.getDocumentWithVersions(id);
    if (!doc) throw new Error('文档不存在');
    return doc;
  });

  ipcMain.handle('db:createDocumentText', (_e, payload) => {
    const contentText = String(payload?.contentText || '');
    let title = String(payload?.title || '').trim();
    if (!title) {
      const firstLine = contentText.split(/\r?\n/).find((l: string) => l.trim()) || '未命名文档';
      title = firstLine.replace(/^#+\s*/, '').slice(0, 48).trim() || '未命名文档';
    }
    const { docId, verId } = dbStore.createDocumentWithVersion({
      collectionId: payload.collectionId,
      title,
      category: payload?.category,
      status: payload?.status,
      aiModel: payload?.aiModel,
      prompt: payload?.prompt,
      note: payload?.note,
      contentText,
      fileExt: payload?.fileExt || '.md',
      createdAt: payload?.createdAt || null,
    });
    broadcastEvent({ type: 'document_created', documentId: docId, versionId: verId });
    return dbStore.getDocumentWithVersions(docId);
  });

  ipcMain.handle('db:createDocumentFile', async (_e, payload: {
    file: SerializedUploadFile;
    collectionId?: string;
    title?: string;
    category?: string;
    status?: string;
    aiModel?: string;
    prompt?: string;
    note?: string;
    createdAt?: string;
  }) => {
    const buf = toNodeBuffer(payload.file.data);
    const fileName = payload.file.name || '未命名文档.md';
    const parsed = await parseFileBuffer(buf, fileName);
    const title =
      (payload.title || '').trim() || path.basename(fileName, path.extname(fileName)) || fileName;
    const createdAt =
      payload.createdAt ||
      (payload.file.lastModified ? new Date(payload.file.lastModified).toISOString() : null);

    const { docId, verId } = dbStore.createDocumentWithVersion({
      collectionId: payload.collectionId,
      title,
      category: payload.category,
      status: payload.status,
      aiModel: payload.aiModel,
      prompt: payload.prompt,
      note: payload.note,
      contentText: parsed.contentText,
      renderedHtml: parsed.renderedHtml,
      fileName,
      fileExt: parsed.fileExt,
      mimeType: parsed.mimeType,
      fileBuffer: buf,
      isBinary: parsed.isBinary,
      createdAt,
    });
    broadcastEvent({ type: 'document_created', documentId: docId, versionId: verId });
    return dbStore.getDocumentWithVersions(docId);
  });

  ipcMain.handle('db:updateDocument', (_e, id: string, patch) => {
    const updated = dbStore.updateDocument(id, patch || {});
    if (!updated) throw new Error('文档不存在');
    broadcastEvent({ type: 'document_updated', documentId: id });
    return updated;
  });

  ipcMain.handle('db:deleteDocument', (_e, id: string) => {
    const deleted = dbStore.deleteDocument(id);
    broadcastEvent({ type: 'document_deleted', documentId: id });
    return { deleted };
  });

  ipcMain.handle('db:listTrash', () => dbStore.listTrash());

  ipcMain.handle('db:restoreDocument', (_e, id: string) => {
    const restored = dbStore.restoreDocument(id);
    if (restored) {
      broadcastEvent({ type: 'document_updated', documentId: restored.id });
    }
    return restored;
  });

  ipcMain.handle('db:restoreVersion', (_e, verId: string) => {
    const restored = dbStore.restoreVersion(verId);
    if (restored) {
      broadcastEvent({ type: 'version_updated', documentId: restored.document_id, versionId: restored.id });
    }
    return restored;
  });

  ipcMain.handle('db:permanentlyDeleteDocument', (_e, id: string) => {
    const deleted = dbStore.permanentlyDeleteDocument(id);
    return { deleted };
  });

  ipcMain.handle('db:permanentlyDeleteVersion', (_e, verId: string) => {
    const deleted = dbStore.permanentlyDeleteVersion(verId);
    return { deleted };
  });

  ipcMain.handle('db:emptyTrash', () => {
    const removed = dbStore.emptyTrash();
    return { removed };
  });

  ipcMain.handle('db:addVersionText', (_e, docId: string, payload) => {
    const ver = dbStore.addVersionToDocument({
      collectionId: payload.collectionId,
      documentId: docId,
      parentVersionId: payload?.parentVersionId ?? null,
      aiModel: payload?.aiModel,
      prompt: payload?.prompt,
      note: payload?.note,
      contentText: String(payload?.contentText || ''),
      fileExt: payload?.fileExt || '.md',
      setAsCurrent: payload?.setAsCurrent !== false,
      createdAt: payload?.createdAt || null,
    });
    broadcastEvent({ type: 'version_created', documentId: docId, versionId: ver.id });
    return ver;
  });

  ipcMain.handle('db:addVersionFile', async (_e, docId: string, payload: {
    file: SerializedUploadFile;
    parentVersionId?: string | null;
    aiModel?: string;
    prompt?: string;
    note?: string;
    collectionId?: string;
    setAsCurrent?: boolean;
    createdAt?: string;
  }) => {
    const buf = toNodeBuffer(payload.file.data);
    const fileName = payload.file.name || '草稿.md';
    const parsed = await parseFileBuffer(buf, fileName);
    const createdAt =
      payload.createdAt ||
      (payload.file.lastModified ? new Date(payload.file.lastModified).toISOString() : null);

    const ver = dbStore.addVersionToDocument({
      collectionId: payload.collectionId,
      documentId: docId,
      parentVersionId: payload.parentVersionId ?? null,
      aiModel: payload.aiModel,
      prompt: payload.prompt,
      note: payload.note,
      contentText: parsed.contentText,
      renderedHtml: parsed.renderedHtml,
      fileName,
      fileExt: parsed.fileExt,
      mimeType: parsed.mimeType,
      fileBuffer: buf,
      isBinary: parsed.isBinary,
      setAsCurrent: payload.setAsCurrent !== false,
      createdAt,
    });
    broadcastEvent({ type: 'version_created', documentId: docId, versionId: ver.id });
    return ver;
  });

  ipcMain.handle('db:updateVersion', (_e, verId: string, patch) => {
    const updated = dbStore.updateVersionMeta(verId, patch || {});
    if (!updated) throw new Error('版本不存在');
    broadcastEvent({ type: 'version_updated', documentId: updated.document_id, versionId: updated.id });
    return updated;
  });

  ipcMain.handle('db:deleteVersion', (_e, verId: string) => {
    const result = dbStore.deleteVersion(verId);
    broadcastEvent({ type: 'version_deleted', documentId: result.documentId });
    return result;
  });

  ipcMain.handle('db:clearSamples', () => {
    const removed = dbStore.clearSampleDocuments();
    broadcastEvent({ type: 'samples_cleared' });
    return { removed };
  });

  // Watchers
  ipcMain.handle('watchers:list', () => watcherService.listWatchers());
  ipcMain.handle('watchers:add', (_e, payload) => watcherService.addWatcher(payload));
  ipcMain.handle('watchers:toggle', (_e, id: string, enabled: boolean) => watcherService.toggleWatcher(id, enabled));
  ipcMain.handle('watchers:delete', (_e, id: string) => ({ deleted: watcherService.removeWatcher(id) }));
  ipcMain.handle('watchers:scan', (_e, id: string) => watcherService.scanWatcherFolder(id));

  // Native desktop features
  ipcMain.handle('desktop:pickFolder', async () => {
    const win = mainWindow ?? undefined;
    const res = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory'],
      title: '选择要自动监听的本地文件夹',
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('desktop:openVersionExternally', async (_e, verId: string, trackEdits: boolean) => {
    const { editPath, tracking } = watcherService.prepareExternalEdit(verId, Boolean(trackEdits));
    const errMsg = await shell.openPath(editPath);
    if (errMsg) throw new Error(`打开文件失败：${errMsg}`);
    return { ok: true, editPath, tracking };
  });

  const buildDragIcon = () => {
    const iconPath = getIconPath();
    let dragIcon = fs.existsSync(iconPath)
      ? nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 })
      : nativeImage.createEmpty();
    if (dragIcon.isEmpty()) {
      dragIcon = nativeImage.createFromDataURL(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
      );
    }
    return dragIcon;
  };

  const buildVersionPdfFileName = (ver: { file_name: string; document_title: string; version_label: string }) => {
    const rawBase = ver.file_name
      ? path.basename(ver.file_name, path.extname(ver.file_name))
      : ver.document_title || '未命名文档';
    const cleanBase = sanitizeFileName(rawBase);
    const hasVerSuffix = cleanBase.toLowerCase().endsWith(`_${(ver.version_label || '').toLowerCase()}`);
    return `${hasVerSuffix ? cleanBase : `${cleanBase}_${ver.version_label}`}.pdf`;
  };

  const materializeCustomExportFile = (verId: string, finalFileName: string, blob: Buffer): string => {
    const customRoot = path.join(dbStore.dataDir, 'drag-out', 'custom');
    fs.mkdirSync(customRoot, { recursive: true });
    const key = crypto
      .createHash('sha1')
      .update(`${verId}:${finalFileName}`)
      .digest('hex')
      .slice(0, 12);
    const subDir = path.join(customRoot, key);
    fs.mkdirSync(subDir, { recursive: true });
    const targetPath = path.join(subDir, finalFileName);
    if (!fs.existsSync(targetPath) || fs.statSync(targetPath).size !== blob.length) {
      fs.writeFileSync(targetPath, blob);
    } else {
      const now = new Date();
      try {
        fs.utimesSync(subDir, now, now);
      } catch {
        // ignore
      }
    }
    try {
      const entries = fs
        .readdirSync(customRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name !== key)
        .map((d) => {
          const full = path.join(customRoot, d.name);
          return { full, mtime: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      for (const stale of entries.slice(9)) {
        fs.rmSync(stale.full, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup errors
    }
    return targetPath;
  };

  const ensureCachedVersionPdf = (verId: string, customFileName?: string) => {
    const ver = dbStore.getVersionById(verId);
    if (!ver) throw new Error('版本不存在');
    if (!ver.pdf_blob_hash) throw new Error('该版本尚未生成 PDF');
    const pdfBlob = dbStore.readBlob(ver.pdf_blob_hash);
    if (!pdfBlob) throw new Error('PDF 快照文件丢失');

    if (customFileName && customFileName.trim()) {
      const pdfFileName = finalizeExportFileName(customFileName, '.pdf', ver.document_title || '未命名文档');
      const pdfPath = materializeCustomExportFile(`${ver.id}_pdf`, pdfFileName, pdfBlob);
      return { ver, pdfPath, pdfFileName, pdfBlob };
    }

    const cacheDir = path.join(dbStore.dataDir, 'drag-out', `${ver.id}_pdf`);
    fs.mkdirSync(cacheDir, { recursive: true });
    const pdfFileName = buildVersionPdfFileName(ver);
    const pdfPath = path.join(cacheDir, pdfFileName);
    if (!fs.existsSync(pdfPath) || fs.statSync(pdfPath).size !== pdfBlob.length) {
      fs.writeFileSync(pdfPath, pdfBlob);
    }
    return { ver, pdfPath, pdfFileName, pdfBlob };
  };

  const ensureCachedVersionFile = (verId: string, customFileName?: string) => {
    const ver = dbStore.getVersionById(verId);
    if (!ver) throw new Error('版本不存在');
    const blob = dbStore.readBlob(ver.blob_hash);
    if (!blob) throw new Error('原始快照文件丢失');

    const ext = ver.file_ext || '.md';
    if (customFileName && customFileName.trim()) {
      const fileName = finalizeExportFileName(customFileName, ext, ver.document_title || '未命名文档');
      const targetPath = materializeCustomExportFile(ver.id, fileName, blob);
      return { ver, filePath: targetPath, fileName, blob };
    }

    const dragDir = path.join(dbStore.dataDir, 'drag-out', ver.id);
    fs.mkdirSync(dragDir, { recursive: true });
    const fallbackName = `${sanitizeFileName(ver.document_title)}_${sanitizeFileName(ver.version_label)}${ext}`;
    const cleanName = ver.file_name ? sanitizeFileName(ver.file_name) : fallbackName;
    const fileName = path.extname(cleanName) ? cleanName : `${cleanName}${ext}`;
    const targetPath = path.join(dragDir, fileName);

    if (!fs.existsSync(targetPath) || fs.statSync(targetPath).size !== blob.length) {
      fs.writeFileSync(targetPath, blob);
    }
    return { ver, filePath: targetPath, fileName, blob };
  };

  const performDragOut = (sender: Electron.WebContents, filePath: string) => {
    const win = BrowserWindow.fromWebContents(sender);
    if (process.platform === 'win32' && win && !win.isDestroyed()) {
      // Yield foreground back to the window behind Moxu (WeChat / Browser / Explorer)
      // so Moxu steps out of the way instead of covering the user's drop target.
      win.blur();
    }
    sender.startDrag({
      file: filePath,
      icon: buildDragIcon(),
    });
  };

  // Synchronous native file Drag-Out (drag any version straight to WeChat / Email / Browser / Desktop!)
  ipcMain.on('desktop:startDrag', (event, verId: string, customFileName?: string) => {
    try {
      const { filePath } = ensureCachedVersionFile(verId, customFileName);
      performDragOut(event.sender, filePath);
    } catch (err) {
      console.error('[DragOut] startDrag error:', err);
    }
  });

  // Synchronous native Drag-Out for a version's attached PDF deliverable
  ipcMain.on('desktop:startDragPdf', (event, verId: string, customFileName?: string) => {
    try {
      const { pdfPath } = ensureCachedVersionPdf(verId, customFileName);
      performDragOut(event.sender, pdfPath);
    } catch (err) {
      console.error('[DragOut] startDragPdf error:', err);
    }
  });

  ipcMain.handle('desktop:downloadVersion', async (_e, verId: string, customFileName?: string) => {
    const ver = dbStore.getVersionById(verId);
    if (!ver) throw new Error('版本不存在');
    const blob = dbStore.readBlob(ver.blob_hash);
    if (!blob) throw new Error('原始快照文件丢失');

    const ext = ver.file_ext || '.md';
    const defaultName =
      customFileName && customFileName.trim()
        ? finalizeExportFileName(customFileName, ext, ver.document_title || '未命名文档')
        : ver.file_name || `${ver.document_title}_${ver.version_label}${ext}`;
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '另存为版本原文件',
      defaultPath: path.join(app.getPath('downloads'), defaultName),
    });
    if (res.canceled || !res.filePath) return { saved: false };
    fs.writeFileSync(res.filePath, blob);
    return { saved: true, path: res.filePath };
  });

  ipcMain.handle('desktop:downloadVersionPdf', async (_e, verId: string, customFileName?: string) => {
    const { pdfFileName, pdfBlob } = ensureCachedVersionPdf(verId, customFileName);
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '另存为 PDF',
      defaultPath: path.join(app.getPath('desktop'), pdfFileName),
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { saved: false };
    fs.writeFileSync(res.filePath, pdfBlob);
    shell.showItemInFolder(res.filePath);
    return { saved: true, path: res.filePath };
  });

  // Silently generate & store PDF inside Moxu attached to this version (zero Desktop clutter!)
  ipcMain.handle('desktop:generateVersionPdf', async (_e, verId: string, renderedHtmlSnapshot?: string) => {
    const ver = dbStore.getVersionById(verId);
    if (!ver) throw new Error('版本不存在');
    const blob = dbStore.readBlob(ver.blob_hash);
    if (!blob) throw new Error('原始快照文件丢失');

    let cssHref = '';
    try {
      const assetsDir = path.join(getAppRoot(), 'dist', 'assets');
      if (fs.existsSync(assetsDir)) {
        const cssFile = fs.readdirSync(assetsDir).find((f) => f.endsWith('.css'));
        if (cssFile) cssHref = pathToFileURL(path.join(assetsDir, cssFile)).href;
      }
    } catch {
      // ignore
    }

    const tmpPdfPath = path.join(os.tmpdir(), `moxu_attached_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.pdf`);
    try {
      const result = await exportDocumentToPdf({
        buffer: blob,
        fileExt: ver.file_ext || '.md',
        fileName: ver.file_name || buildVersionPdfFileName(ver),
        renderedHtml: renderedHtmlSnapshot || ver.rendered_html || '',
        contentText: ver.content_text || '',
        outputPdfPath: tmpPdfPath,
        cssHref,
      });

      const pdfBuffer = fs.readFileSync(tmpPdfPath);
      const updated = dbStore.attachPdfToVersion(verId, pdfBuffer);
      if (!updated) throw new Error('保存 PDF 到当前版本失败');

      broadcastEvent({
        type: 'version_updated',
        documentId: updated.document_id,
        versionId: updated.id,
        source: 'pdf_generated',
      });
      return { version: updated, engineLabel: result.engineLabel };
    } finally {
      try {
        if (fs.existsSync(tmpPdfPath)) fs.unlinkSync(tmpPdfPath);
      } catch {
        // ignore
      }
    }
  });

  ipcMain.handle('desktop:removeVersionPdf', async (_e, verId: string) => {
    const updated = dbStore.removePdfFromVersion(verId);
    if (!updated) throw new Error('版本不存在');
    broadcastEvent({
      type: 'version_updated',
      documentId: updated.document_id,
      versionId: updated.id,
      source: 'pdf_removed',
    });
    return updated;
  });

  ipcMain.handle('desktop:copyVersionFile', async (_e, verId: string, customFileName?: string) => {
    const { filePath, fileName } = ensureCachedVersionFile(verId, customFileName);
    await copyFileToSystemClipboard(filePath);
    return { ok: true, fileName };
  });

  ipcMain.handle('desktop:copyVersionPdf', async (_e, verId: string, customFileName?: string) => {
    const { pdfPath, pdfFileName } = ensureCachedVersionPdf(verId, customFileName);
    await copyFileToSystemClipboard(pdfPath);
    return { ok: true, fileName: pdfFileName };
  });

  ipcMain.handle('desktop:openVersionPdfExternally', async (_e, verId: string) => {
    const { pdfPath } = ensureCachedVersionPdf(verId);
    const errMsg = await shell.openPath(pdfPath);
    if (errMsg) throw new Error(`打开 PDF 失败：${errMsg}`);
    return { ok: true, path: pdfPath };
  });

  ipcMain.handle('settings:get', () => ({
    ...settingsStore.get(),
    shortcutStatus: lastShortcutStatus,
  }));
  ipcMain.handle('settings:update', (_e, patch) => {
    const updated = settingsStore.update(patch || {});
    const shortcutStatus = registerShortcuts();
    refreshTrayMenu();
    applyLoginItemSetting();
    return {
      ...updated,
      shortcutStatus,
    };
  });

  ipcMain.handle('desktop:openDataDir', async () => {
    await shell.openPath(dbStore.dataDir);
  });

  ipcMain.handle('desktop:openInboxDir', async () => {
    fs.mkdirSync(watcherService.inboxDir, { recursive: true });
    await shell.openPath(watcherService.inboxDir);
  });

  ipcMain.handle('desktop:getIntegrationInfo', () => {
    const unpackedDir = __dirname.replace('app.asar', 'app.asar.unpacked');
    const mcpServerPath = path.join(unpackedDir, 'mcp-server.cjs');
    const cliPath = path.join(unpackedDir, 'cli.cjs');
    const dataDir = dbStore.dataDir;
    const inboxDir = watcherService.inboxDir;
    const mcpConfigJson = JSON.stringify(
      {
        mcpServers: {
          moxu: {
            command: 'node',
            args: [mcpServerPath],
            env: {
              MOXU_DATA_DIR: dataDir,
            },
          },
        },
      },
      null,
      2
    );
    return { mcpServerPath, cliPath, dataDir, inboxDir, mcpConfigJson };
  });

  ipcMain.handle('desktop:exportAllArchive', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory', 'createDirectory'],
      title: '选择导出归档的目标目录',
    });
    if (res.canceled || res.filePaths.length === 0) return { exported: false };
    const stamp = new Date().toISOString().slice(0, 10);
    const outDir = path.join(res.filePaths[0], `Moxu_Export_${stamp}`);
    const summary = dbStore.exportAllToFolderDetailed(outDir);
    shell.openPath(outDir);
    return {
      exported: true,
      path: outDir,
      count: summary.documents,
      pdfs: summary.pdfs,
      projects: summary.projects,
      collections: summary.collections,
      tasks: summary.tasks,
      sources: summary.sources,
      missingFiles: summary.missingFiles,
    };
  });

  ipcMain.handle('desktop:createFullBackup', async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog(mainWindow!, {
      title: '保存墨序完整备份包',
      defaultPath: `Moxu_Backup_${stamp}.moxu-backup.zip`,
      filters: [{ name: '墨序完整备份包', extensions: ['zip'] }],
    });
    if (res.canceled || !res.filePath) return { saved: false };
    const out = await writeFullBackupToFile(dbStore, res.filePath, {
      appVersion: app.getVersion(),
    });
    shell.showItemInFolder(out.path);
    return { saved: true, path: out.path, size: out.size, manifest: out.manifest };
  });

  ipcMain.handle('desktop:restoreFullBackup', async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: '选择要恢复的墨序完整备份包',
      properties: ['openFile'],
      filters: [{ name: '墨序完整备份包', extensions: ['zip'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return { restored: false };
    const dataDir = dbStore.dataDir;
    const result = await restoreFullBackupFromFile(dataDir, res.filePaths[0], {
      getLiveStore: () => dbStore,
      beforeSwap: () => {
        watcherService.closeAll();
        if (dbStore.db.isOpen) dbStore.close();
      },
      reopen: () => {
        const nextDb = new WorkbenchDatabase(dataDir);
        let nextWatcher: FolderWatcherService | null = null;
        try {
          const nextSettings = new SettingsStore(dataDir);
          nextWatcher = new FolderWatcherService(nextDb, broadcastEvent);
          nextWatcher.initAll();
          dbStore = nextDb;
          settingsStore = nextSettings;
          watcherService = nextWatcher;
          registerShortcuts();
          refreshTrayMenu();
          return dbStore;
        } catch (err) {
          try {
            nextWatcher?.closeAll();
          } catch {
            // ignore
          }
          if (nextDb.db.isOpen) {
            try {
              nextDb.close();
            } catch {
              // ignore
            }
          }
          throw err;
        }
      },
    });
    broadcastEvent({ type: 'backup_restored' });
    return result;
  });

  ipcMain.handle('desktop:readClipboardText', () => clipboard.readText() || '');

  ipcMain.handle('suite:get-peer', () => {
    if (!suiteRegistryDir) return null;
    currentPeerInfo = discoverPeer(suiteRegistryDir, PEER_APP_ID);
    return currentPeerInfo;
  });

  const getMainBounds = (): SuiteWindowBounds | undefined => {
    if (!mainWindow || mainWindow.isDestroyed()) return undefined;
    const maximized = mainWindow.isMaximized();
    const rect = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, maximized };
  };

  const handoffToPeer = async (
    action: 'flip' | 'discuss-version',
    opts?: { versionId?: string; theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }
  ) => {
    if (suiteFlipping) return { ok: false };
    if (!suiteRegistryDir) throw new Error('协同服务尚未就绪');
    currentPeerInfo = discoverPeer(suiteRegistryDir, PEER_APP_ID);
    if (!currentPeerInfo) {
      throw new Error('未检测到已安装的墨议');
    }

    let payload:
      | {
          docId: string;
          versionId: string;
          docTitle: string;
          versionLabel: string;
          blobHash: string;
          contentText: string;
        }
      | undefined;

    if (action === 'discuss-version') {
      const verId = typeof opts?.versionId === 'string' ? opts.versionId : '';
      const ver = verId ? dbStore.getVersionById(verId) : null;
      const doc = ver ? dbStore.getDocumentWithVersions(ver.document_id) : null;
      if (!ver || !doc || !doc.versions.some((x) => x.id === ver.id)) {
        throw new Error('原文档或版本已移入回收站');
      }
      const rawText = ver.content_text || '';
      payload = {
        docId: doc.id,
        versionId: ver.id,
        docTitle: doc.title,
        versionLabel: ver.version_label,
        blobHash: ver.blob_hash,
        // Cap astronomically huge plain-text files safely below 16 MB UTF-8 bridge ceiling
        contentText: rawText.length > 2_000_000 ? rawText.slice(0, 2_000_000) : rawText,
      };
    }

    suiteFlipping = true;
    try {
      let runtime = await pingPeerRuntime(suiteRegistryDir, PEER_APP_ID);
      if (!runtime) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('suite:flip-anim', 'waking');
        }
        runtime = await ensurePeerRunning(suiteRegistryDir, PEER_APP_ID);
      }

      // First half-beat (0deg -> +90deg) while peer is already warm & ready
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('suite:flip-anim', 'depart');
      }
      await new Promise((r) => setTimeout(r, 115));

      const theme = opts?.theme || currentThemeMode;
      const stylePreset = opts?.stylePreset || currentStylePreset;
      await requestPeerEndpoint(
        runtime,
        'POST',
        '/activate',
        {
          from: 'moxu',
          bounds: getMainBounds(),
          theme,
          stylePreset,
          action,
          payload,
        },
        8000
      );

      // Peer is now 100% opaque at identical bounds -> hide Moxu silently with zero flash
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide();
        mainWindow.webContents.send('suite:flip-anim', 'reset');
      }
      return { ok: true };
    } catch (err) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('suite:flip-anim', 'reset');
      }
      throw err;
    } finally {
      suiteFlipping = false;
    }
  };

  ipcMain.handle(
    'suite:flip-to-peer',
    async (event, opts?: { theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }) => {
      if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('无效请求');
      return handoffToPeer('flip', opts);
    }
  );

  ipcMain.handle(
    'suite:discuss-version',
    async (event, opts?: { versionId?: string; theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }) => {
      if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('无效请求');
      return handoffToPeer('discuss-version', opts);
    }
  );

  ipcMain.on('desktop:setThemeColor', (_e, theme: 'light' | 'dark', stylePreset?: 'swiss' | 'craft') => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const preset = stylePreset || settingsStore.get().stylePreset || 'swiss';
    const nextTheme: 'light' | 'dark' = theme === 'dark' ? 'dark' : 'light';
    const nextPreset: 'swiss' | 'craft' = preset === 'craft' ? 'craft' : 'swiss';
    const changed =
      themeColorInitialized && (nextTheme !== currentThemeMode || nextPreset !== currentStylePreset);
    const shouldEcho = changed && !suppressPeerThemeEcho;
    themeColorInitialized = true;
    suppressPeerThemeEcho = false;
    currentThemeMode = nextTheme;
    currentStylePreset = nextPreset;
    const colors = getTitleBarColors(currentThemeMode, currentStylePreset);
    mainWindow.setBackgroundColor(colors.bg);
    if (process.platform === 'win32') {
      mainWindow.setTitleBarOverlay({
        color: colors.bg,
        symbolColor: colors.symbol,
        height: 36,
      });
    }
    suiteBridge?.updateRuntimeMeta({ theme: currentThemeMode, stylePreset: currentStylePreset });
    if (shouldEcho && suiteRegistryDir) {
      void notifyPeerIfRunning(suiteRegistryDir, PEER_APP_ID, {
        from: 'moxu',
        type: 'theme-sync',
        theme: currentThemeMode,
        stylePreset: currentStylePreset,
      });
    }
  });
}

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showAndFocusWindow());

  app.whenReady().then(() => {
    const dataDir = resolveDataDir();
    dbStore = new WorkbenchDatabase(dataDir);
    dbStore.seedInitialSamplesIfNeeded();
    settingsStore = new SettingsStore(dataDir);
    watcherService = new FolderWatcherService(dbStore, broadcastEvent);

    // Custom zero-port folio://raw/:versionId handler
    protocol.handle('folio', (request) => {
      try {
        const url = new URL(request.url);
        if (url.hostname === 'raw') {
          const verId = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
          const ver = dbStore.getVersionById(verId);
          if (!ver) return new Response('Not found', { status: 404 });
          const buf = dbStore.readBlob(ver.blob_hash);
          if (!buf) return new Response('Blob missing', { status: 404 });
          return new Response(new Uint8Array(buf), {
            status: 200,
            headers: {
              'Content-Type': ver.mime_type || 'application/octet-stream',
              'Cache-Control': 'private, max-age=3600',
            },
          });
        }
        if (url.hostname === 'pdf') {
          const verId = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
          const ver = dbStore.getVersionById(verId);
          if (!ver || !ver.pdf_blob_hash) return new Response('Not found', { status: 404 });
          const buf = dbStore.readBlob(ver.pdf_blob_hash);
          if (!buf) return new Response('PDF blob missing', { status: 404 });
          return new Response(new Uint8Array(buf), {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Cache-Control': 'private, max-age=3600',
            },
          });
        }
      } catch (err) {
        console.error('[Protocol] folio:// error:', err);
      }
      return new Response('Bad Request', { status: 400 });
    });

    registerIpcHandlers();
    createWindow();
    createTray();
    watcherService.initAll();
    registerShortcuts();
    applyLoginItemSetting();

    // Register Moxu in InkSuite mutual companion registry & start authenticated loopback bridge
    suiteRegistryDir = resolveRegistryDir();
    try {
      const launchTarget = resolveAppLaunchTarget({
        isPackaged: app.isPackaged,
        executablePath: process.execPath,
        appRoot: getAppRoot(),
        appId: 'moxu',
        appName: '墨序',
      });
      writeInstallRecord(suiteRegistryDir, {
        id: 'moxu',
        name: '墨序',
        nameEn: 'Moxu',
        version: app.getVersion() || '0.7.5',
        executablePath: launchTarget.executablePath,
        launchArgs: launchTarget.launchArgs,
        cwd: launchTarget.cwd,
        iconPath: getPngIconPath(),
        capabilities: ['workspace-flip', 'save-version', 'archive-chat', 'theme-sync'],
      });
      currentPeerInfo = discoverPeer(suiteRegistryDir, PEER_APP_ID);
      unwatchSuitePeer = watchPeerInstall(suiteRegistryDir, PEER_APP_ID, (nextPeer) => {
        currentPeerInfo = nextPeer;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('suite:peer-changed', currentPeerInfo);
        }
      });

      const clampIncomingBounds = (bounds?: SuiteWindowBounds) => {
        if (!bounds || typeof bounds.width !== 'number' || typeof bounds.height !== 'number') return null;
        const width = Math.max(940, Math.round(bounds.width));
        const height = Math.max(600, Math.round(bounds.height));
        const rect = {
          x: typeof bounds.x === 'number' ? Math.round(bounds.x) : 100,
          y: typeof bounds.y === 'number' ? Math.round(bounds.y) : 80,
          width,
          height,
        };
        try {
          const wa = screen.getDisplayMatching(rect).workArea;
          const cw = Math.min(width, wa.width);
          const ch = Math.min(height, wa.height);
          const cx = Math.max(wa.x, Math.min(rect.x, wa.x + wa.width - cw));
          const cy = Math.max(wa.y, Math.min(rect.y, wa.y + wa.height - ch));
          return { x: cx, y: cy, width: cw, height: ch, maximized: Boolean(bounds.maximized) };
        } catch {
          return { ...rect, maximized: Boolean(bounds.maximized) };
        }
      };

      const inboxDir = path.join(dbStore.dataDir, 'inbox');
      void startSuiteBridgeServer(
        suiteRegistryDir,
        'moxu',
        { theme: currentThemeMode, stylePreset: currentStylePreset, inboxDir },
        {
          getHealth: () => ({
            visible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
            theme: currentThemeMode,
            stylePreset: currentStylePreset,
            inboxDir,
          }),
          onActivate: async (req) => {
            activatedBySuiteHandoff = true;
            currentPeerInfo = discoverPeer(suiteRegistryDir, PEER_APP_ID);
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('suite:peer-changed', currentPeerInfo);
              if (req.theme || req.stylePreset) {
                const incomingTheme = req.theme === 'dark' ? 'dark' : req.theme === 'light' ? 'light' : currentThemeMode;
                const incomingPreset = req.stylePreset === 'craft' ? 'craft' : req.stylePreset === 'swiss' ? 'swiss' : currentStylePreset;
                if (incomingTheme !== currentThemeMode || incomingPreset !== currentStylePreset) {
                  suppressPeerThemeEcho = true;
                }
                mainWindow.webContents.send('suite:theme-sync', {
                  theme: req.theme,
                  stylePreset: req.stylePreset,
                });
              }
              const clamped = clampIncomingBounds(req.bounds);
              try {
                // Zero opacity BEFORE bounds/maximize/restore so Windows never flashes an opaque frame before fading in
                safeSetOpacity(mainWindow, 0);
                if (clamped) {
                  if (mainWindow.isMaximized() && !clamped.maximized) mainWindow.unmaximize();
                  mainWindow.setBounds({
                    x: clamped.x,
                    y: clamped.y,
                    width: clamped.width,
                    height: clamped.height,
                  });
                  if (clamped.maximized && !mainWindow.isMaximized()) mainWindow.maximize();
                }
                mainWindow.webContents.send('suite:flip-anim', 'arrive');
                await fadeInWindow(mainWindow);
              } finally {
                safeSetOpacity(mainWindow, 1);
              }
            }
            return { visible: true };
          },
          onNotify: (req) => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            if (req.type === 'theme-sync' && (req.theme || req.stylePreset)) {
              const incomingTheme = req.theme === 'dark' ? 'dark' : req.theme === 'light' ? 'light' : currentThemeMode;
              const incomingPreset = req.stylePreset === 'craft' ? 'craft' : req.stylePreset === 'swiss' ? 'swiss' : currentStylePreset;
              if (incomingTheme !== currentThemeMode || incomingPreset !== currentStylePreset) {
                suppressPeerThemeEcho = true;
              }
              mainWindow.webContents.send('suite:theme-sync', {
                theme: req.theme,
                stylePreset: req.stylePreset,
              });
            } else if (req.type === 'task-status') {
              mainWindow.webContents.send('suite:peer-status', {
                busy: Boolean(req.busy),
                completedWhileHidden: Boolean(req.completedWhileHidden),
                title: typeof req.title === 'string' ? req.title : '',
                phase: typeof req.phase === 'string' ? req.phase : '',
              });
            }
          },
          onSaveVersion: (req) => {
            if (
              typeof req.docId !== 'string' ||
              typeof req.parentVersionId !== 'string' ||
              typeof req.contentText !== 'string' ||
              !req.contentText.trim()
            ) {
              throw Object.assign(new Error('无效的新版本请求'), { statusCode: 400 });
            }
            const ver = dbStore.getVersionById(req.parentVersionId);
            const doc = ver ? dbStore.getDocumentWithVersions(ver.document_id) : null;
            if (!ver || !doc || doc.id !== req.docId || !doc.versions.some((x) => x.id === ver.id)) {
              throw Object.assign(new Error('原文档或版本已移入回收站'), { statusCode: 404 });
            }
            if (typeof req.expectedBlobHash === 'string' && req.expectedBlobHash && ver.blob_hash !== req.expectedBlobHash) {
              throw Object.assign(new Error('源版本发生变化，请从墨序重新发起讨论'), { statusCode: 409 });
            }
            const note = typeof req.note === 'string' ? req.note.slice(0, 300) : '墨议保存';
            const aiModel = typeof req.aiModel === 'string' && req.aiModel.trim() ? req.aiModel.trim().slice(0, 64) : '墨议';
            const existing = doc.versions.find(
              (x) => x.parent_version_id === ver.id && x.note === note && x.content_text === req.contentText
            );
            if (existing) {
              return { label: existing.version_label, versionId: existing.id, duplicate: true };
            }
            const entry = dbStore.addVersionToDocument({
              documentId: doc.id,
              parentVersionId: ver.id,
              aiModel,
              note,
              contentText: req.contentText,
              fileExt: '.md',
              setAsCurrent: false,
            });
            broadcastEvent({ type: 'version_created', documentId: doc.id, versionId: entry.id });
            return { label: entry.version_label, versionId: entry.id, duplicate: false };
          },
          onArchiveChat: (req) => {
            if (
              typeof req.chatId !== 'string' ||
              !/^[0-9a-f-]{36}$/.test(req.chatId) ||
              typeof req.markdown !== 'string' ||
              !req.markdown.trim()
            ) {
              throw Object.assign(new Error('会话内容无效'), { statusCode: 400 });
            }
            fs.mkdirSync(inboxDir, { recursive: true });
            const dest = path.join(inboxDir, `墨议 · ${req.chatId.slice(0, 8)}x.md`);
            const tmp = path.join(inboxDir, `.${crypto.randomUUID()}.tmp`);
            if (fs.existsSync(dest) && fs.readFileSync(dest, 'utf8') === req.markdown) {
              fs.utimesSync(dest, new Date(), new Date());
            } else {
              fs.writeFileSync(tmp, req.markdown, { encoding: 'utf8', flag: 'wx' });
              fs.renameSync(tmp, dest);
            }
            return { filePath: dest };
          },
        }
      )
        .then((handle) => {
          suiteBridge = handle;
        })
        .catch((err) => console.warn('[InkSuite] bridge start failed:', err));

      if (isSuiteHandoffLaunch) {
        setTimeout(() => {
          if (!activatedBySuiteHandoff && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
            showAndFocusWindow();
          }
        }, 6000);
      }
    } catch (err) {
      console.warn('[InkSuite] registration failed:', err);
    }

    // Idle startup GC: prune unreferenced orphan blobs / stale .tmp older than 60s without blocking UI
    setImmediate(() => {
      dbStore.cleanupUnreferencedBlobs({ minAgeMs: 60_000 });
    });

    // Seamlessly upgrade already-archived Word/Excel/PPT previews (e.g. OMML equations)
    dbStore
      .reparseStoredOfficeVersionsIfNeeded(parseFileBuffer)
      .then((updated) => {
        if (updated > 0) {
          broadcastEvent({ type: 'version_updated', source: 'parser_upgrade' });
        }
      })
      .catch((err) => console.warn('[ParserUpgrade] failed:', err));

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showAndFocusWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    globalShortcut.unregisterAll();
    unwatchSuitePeer?.();
    if (suiteBridge) void suiteBridge.close();
    watcherService?.closeAll();
    dbStore?.close();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (!tray || isQuitting)) {
      app.quit();
    }
  });
}
