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

function showAndFocusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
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

let currentThemeMode: 'light' | 'dark' = 'light';
let currentStylePreset: 'swiss' | 'craft' = 'swiss';
let moyiFaceActive = false;
// Both desktop entries share this process and database. An explicit open must
// never toggle the workspace off if the user double-clicks a shortcut twice.
let requestMoyi = process.argv.includes('--moyi');
let workspaceReady = false;
function deliverMoyiRequest(): void {
  if (!requestMoyi || !workspaceReady || !mainWindow || mainWindow.isDestroyed()) return;
  requestMoyi = false;
  mainWindow.webContents.send('moyi:open-workspace');
}

function getMoyiRuntime() {
  return require(path.join(getAppRoot(), 'moyi', 'runtime.cjs'));
}

function getTitleBarColors(theme: 'light' | 'dark', stylePreset: 'swiss' | 'craft', forMoyi = false) {
  if (stylePreset === 'craft') {
    if (forMoyi) {
      return theme === 'dark'
        ? { bg: '#191816', symbol: '#f2efe9' }
        : { bg: '#edeae4', symbol: '#22201d' };
    }
    return theme === 'dark'
      ? { bg: '#141312', symbol: '#f2efe9' }
      : { bg: '#edeae4', symbol: '#22201d' };
  }
  if (forMoyi) {
    return theme === 'dark'
      ? { bg: '#0e0e11', symbol: '#fafafa' }
      : { bg: '#f6f6f6', symbol: '#09090b' };
  }
  return theme === 'dark'
    ? { bg: '#09090b', symbol: '#fafafa' }
    : { bg: '#ffffff', symbol: '#09090b' };
}

function applyMainWindowChrome(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const colors = getTitleBarColors(currentThemeMode, currentStylePreset, moyiFaceActive);
  mainWindow.setBackgroundColor(colors.bg);
  if (process.platform === 'win32') {
    mainWindow.setTitleBarOverlay({
      color: colors.bg,
      symbolColor: colors.symbol,
      height: moyiFaceActive ? 49 : 36,
    });
  }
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
  moyiFaceActive = false;
  const initialColors = getTitleBarColors(initialTheme, initialStyle, false);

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

  workspaceReady = false;
  mainWindow.webContents.on('did-start-loading', () => {
    workspaceReady = false;
  });
  mainWindow.once('ready-to-show', () => {
    showAndFocusWindow();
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
  ipcMain.on('moyi:ready', (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    workspaceReady = true;
    deliverMoyiRequest();
  });
  const forwardMoyiStatus = (status: unknown) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('moyi:host-status', status);
    }
  };
  const forwardMoyiShortcutFlip = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('moyi:shortcut-flip');
    }
  };

  ipcMain.handle(
    'moyi:show',
    async (
      event,
      opts?: { versionId?: string; theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }
    ) => {
      if (!mainWindow || event.sender !== mainWindow.webContents) {
        throw new Error('无效的墨议请求');
      }
      const panel = getMoyiRuntime();
      if (opts?.theme) currentThemeMode = opts.theme;
      if (opts?.stylePreset) currentStylePreset = opts.stylePreset;
      const status = await panel.showWorkspace(mainWindow, dbStore, broadcastEvent, {
        versionId: typeof opts?.versionId === 'string' ? opts.versionId : undefined,
        theme: currentThemeMode,
        stylePreset: currentStylePreset,
        onHostStatus: forwardMoyiStatus,
        onShortcutFlip: forwardMoyiShortcutFlip,
      });
      moyiFaceActive = true;
      applyMainWindowChrome();
      return status;
    }
  );
  ipcMain.handle('moyi:hide', async (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) {
      throw new Error('无效的墨议请求');
    }
    const panel = getMoyiRuntime();
    moyiFaceActive = false;
    applyMainWindowChrome();
    return panel.hideWorkspace();
  });
  ipcMain.handle('moyi:toggle-pane', async (event, which: 'nav' | 'aside') => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    const panel = getMoyiRuntime();
    panel.togglePane(which);
  });
  ipcMain.on('moyi:sync-theme', (event, theme: 'light' | 'dark', stylePreset?: 'swiss' | 'craft') => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    currentThemeMode = theme === 'dark' ? 'dark' : 'light';
    currentStylePreset = stylePreset === 'craft' ? 'craft' : 'swiss';
    const panel = getMoyiRuntime();
    panel.syncTheme(currentThemeMode, currentStylePreset);
    applyMainWindowChrome();
  });
  ipcMain.handle('moyi:open-version', async (event, versionId: string) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || typeof versionId !== 'string') {
      throw new Error('无效的墨议请求');
    }
    const panel = getMoyiRuntime();
    const status = await panel.showWorkspace(mainWindow, dbStore, broadcastEvent, {
      versionId,
      theme: currentThemeMode,
      stylePreset: currentStylePreset,
      onHostStatus: forwardMoyiStatus,
      onShortcutFlip: forwardMoyiShortcutFlip,
    });
    moyiFaceActive = true;
    applyMainWindowChrome();
    return Boolean(status);
  });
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

  ipcMain.on('desktop:setThemeColor', (_e, theme: 'light' | 'dark', stylePreset?: 'swiss' | 'craft') => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const preset = stylePreset || settingsStore.get().stylePreset || 'swiss';
    currentThemeMode = theme === 'dark' ? 'dark' : 'light';
    currentStylePreset = preset === 'craft' ? 'craft' : 'swiss';
    applyMainWindowChrome();
    try {
      const panel = getMoyiRuntime();
      panel.syncTheme(currentThemeMode, currentStylePreset);
    } catch {
      // Ignore if Moyi runtime is not present
    }
  });
}

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    showAndFocusWindow();
    if (argv.includes('--moyi')) {
      requestMoyi = true;
      deliverMoyiRequest();
    }
  });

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
    watcherService?.closeAll();
    dbStore?.close();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (!tray || isQuitting)) {
      app.quit();
    }
  });
}
