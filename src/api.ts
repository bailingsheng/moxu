import type { Task, WorkIndex, WorkRequest } from '../shared/workflow';
import type {
  AppSettings,
  AppStylePreset,
  BackupResult,
  DesktopEvent,
  DocumentDetail,
  DocumentSummary,
  ExportArchiveResult,
  Facets,
  IntegrationInfo,
  Library, LibraryCommand, LibraryResult,
  ListFilterParams,
  RestoreResult,
  TimelineItem,
  TrashItem,
  VersionItem,
  WatcherFolder,
  WatcherScanResult,
} from './types';

export const isElectronApp = (): boolean => Boolean(window.folioDesktop?.isElectron);

export function getRawVersionUrl(verId: string): string {
  if (isElectronApp()) {
    return `folio://raw/${encodeURIComponent(verId)}`;
  }
  return `/api/versions/${encodeURIComponent(verId)}/raw`;
}

export function getVersionPdfUrl(verId: string): string {
  if (isElectronApp()) {
    return `folio://pdf/${encodeURIComponent(verId)}`;
  }
  return `/api/versions/${encodeURIComponent(verId)}/pdf`;
}

let unauthorizedListener: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedListener = fn;
}

async function httpRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...options });
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      unauthorizedListener?.();
    }
    let msg = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

function toQuery(params: ListFilterParams): string {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.aiModel) sp.set('aiModel', params.aiModel);
  if (params.status) sp.set('status', params.status);
  if (params.category) sp.set('category', params.category);
  if (params.starredOnly) sp.set('starredOnly', '1');
  if (params.pinnedOnly) sp.set('pinnedOnly', '1');
  if (params.limit) sp.set('limit', String(params.limit));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const api = {
  getAuthStatus: async (): Promise<{ enabled: boolean; authenticated: boolean }> => {
    if (window.folioDesktop) return { enabled: false, authenticated: true };
    return httpRequest<{ enabled: boolean; authenticated: boolean }>('/api/auth/status');
  },

  loginWithToken: async (token: string): Promise<{ ok: boolean }> => {
    return httpRequest<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
  },

  logout: async (): Promise<{ ok: boolean }> => {
    if (window.folioDesktop) return { ok: true };
    return httpRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  workIndex: () => window.folioDesktop ? window.folioDesktop.getWorkIndex() : httpRequest<WorkIndex>('/api/work'),
  getTask: (id: string) => window.folioDesktop ? window.folioDesktop.getWorkTask(id) :
    httpRequest<Task>('/api/work/task/' + encodeURIComponent(id)),
  changeWork: async (request: WorkRequest, files: File[] = []) => {
    const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
    if (files.length > 32 || files.some(f => !f.size || f.size > 35 * 1024 * 1024)) {
      throw Error('每次最多 32 个文件，每个文件须非空且不超过 35 MB');
    }
    if (totalBytes > 128 * 1024 * 1024) {
      throw Error('单次上传附件总大小不能超过 128 MB');
    }
    if (window.folioDesktop) return window.folioDesktop.changeWork(request, await Promise.all(
      files.map(async f => ({ name:f.name, data:await f.arrayBuffer() }))));
    if (!files.length) return httpRequest<Task|null>('/api/work',{ method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify(request) });
    const form = new FormData();
    form.append('request',JSON.stringify(request));
    files.forEach(f => form.append('sources',f));
    return httpRequest<Task|null>('/api/work',{ method:'POST',body:form });
  },
  readWorkVersion: async (id:string) => {
    if (window.folioDesktop) return new Uint8Array(await window.folioDesktop.readWorkVersion(id));
    const res = await fetch('/api/work/version/'+encodeURIComponent(id), { credentials: 'same-origin' });
    if (res.status === 401) {
      unauthorizedListener?.();
      throw Error('登录已失效，请重新验证');
    }
    if (!res.ok) throw Error('无法读取版本原件，请检查回收站');
    return new Uint8Array(await res.arrayBuffer());
  },
  readSource: async (id: string) => {
    if (window.folioDesktop) return new Uint8Array(await window.folioDesktop.readSource(id));
    const res = await fetch('/api/work/source/' + encodeURIComponent(id), { credentials: 'same-origin' });
    if (res.status === 401) {
      unauthorizedListener?.();
      throw Error('登录已失效，请重新验证');
    }
    if (!res.ok) throw Error('无法读取原始资料');
    return new Uint8Array(await res.arrayBuffer());
  },
  getLibrary: (): Promise<Library> => window.folioDesktop
    ? window.folioDesktop.getLibrary() : httpRequest<Library>('/api/library'),

  changeLibrary: (command: LibraryCommand): Promise<LibraryResult> => window.folioDesktop
    ? window.folioDesktop.changeLibrary(command)
    : httpRequest<LibraryResult>('/api/library', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
      }),

  getFacets: (): Promise<Facets> => {
    if (window.folioDesktop) return window.folioDesktop.getFacets();
    return httpRequest<Facets>('/api/facets');
  },

  getDocuments: (params: ListFilterParams = {}): Promise<DocumentSummary[]> => {
    if (window.folioDesktop) return window.folioDesktop.getDocuments(params);
    return httpRequest<{ documents: DocumentSummary[] }>(`/api/documents${toQuery(params)}`).then(
      (r) => r.documents
    );
  },

  getTimeline: (params: ListFilterParams = {}): Promise<TimelineItem[]> => {
    if (window.folioDesktop) return window.folioDesktop.getTimeline(params);
    return httpRequest<{ items: TimelineItem[] }>(`/api/timeline${toQuery(params)}`).then((r) => r.items);
  },

  getDocument: (id: string): Promise<DocumentDetail> => {
    if (window.folioDesktop) return window.folioDesktop.getDocument(id);
    return httpRequest<DocumentDetail>(`/api/documents/${encodeURIComponent(id)}`);
  },

  createDocumentText: (payload: {
    collectionId?: string;
    title?: string;
    category?: string;
    status?: string;
    aiModel?: string;
    prompt?: string;
    note?: string;
    contentText: string;
    fileExt?: string;
    createdAt?: string;
  }): Promise<DocumentDetail> => {
    if (window.folioDesktop) return window.folioDesktop.createDocumentText(payload);
    return httpRequest<DocumentDetail>('/api/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  createDocumentFile: async (payload: {
    file: File;
    collectionId?: string;
    title?: string;
    category?: string;
    status?: string;
    aiModel?: string;
    prompt?: string;
    note?: string;
    createdAt?: string;
  }): Promise<DocumentDetail> => {
    if (window.folioDesktop) {
      const data = await payload.file.arrayBuffer();
      return window.folioDesktop.createDocumentFile({
        collectionId: payload.collectionId,
        file: { name: payload.file.name, lastModified: payload.file.lastModified, data },
        title: payload.title,
        category: payload.category,
        status: payload.status,
        aiModel: payload.aiModel,
        prompt: payload.prompt,
        note: payload.note,
        createdAt: payload.createdAt,
      });
    }
    const fd = new FormData();
    fd.append('file', payload.file);
    if (payload.collectionId) fd.append('collectionId', payload.collectionId);
    if (payload.title) fd.append('title', payload.title);
    if (payload.category) fd.append('category', payload.category);
    if (payload.status) fd.append('status', payload.status);
    if (payload.aiModel) fd.append('aiModel', payload.aiModel);
    if (payload.prompt) fd.append('prompt', payload.prompt);
    if (payload.note) fd.append('note', payload.note);
    return httpRequest<DocumentDetail>('/api/documents', { method: 'POST', body: fd });
  },

  updateDocument: (
    id: string,
    patch: Partial<{ title: string; category: string; status: string; starred: boolean; pinned: boolean; current_version_id: string; version_locked: boolean }>
  ): Promise<DocumentDetail> => {
    if (window.folioDesktop) return window.folioDesktop.updateDocument(id, patch);
    return httpRequest<DocumentDetail>(`/api/documents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  deleteDocument: (id: string): Promise<{ deleted: boolean }> => {
    if (window.folioDesktop) return window.folioDesktop.deleteDocument(id);
    return httpRequest<{ deleted: boolean }>(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  listTrash: (): Promise<TrashItem[]> => {
    if (window.folioDesktop) return window.folioDesktop.listTrash();
    return httpRequest<{ items: TrashItem[] }>('/api/trash').then((r) => r.items);
  },

  restoreDocument: (id: string): Promise<DocumentDetail | null> => {
    if (window.folioDesktop) return window.folioDesktop.restoreDocument(id);
    return httpRequest<DocumentDetail>(`/api/trash/documents/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    });
  },

  restoreVersion: (verId: string): Promise<VersionItem | null> => {
    if (window.folioDesktop) return window.folioDesktop.restoreVersion(verId);
    return httpRequest<VersionItem>(`/api/trash/versions/${encodeURIComponent(verId)}/restore`, {
      method: 'POST',
    });
  },

  permanentlyDeleteDocument: (id: string): Promise<{ deleted: boolean }> => {
    if (window.folioDesktop) return window.folioDesktop.permanentlyDeleteDocument(id);
    return httpRequest<{ deleted: boolean }>(`/api/trash/documents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  permanentlyDeleteVersion: (verId: string): Promise<{ deleted: boolean }> => {
    if (window.folioDesktop) return window.folioDesktop.permanentlyDeleteVersion(verId);
    return httpRequest<{ deleted: boolean }>(`/api/trash/versions/${encodeURIComponent(verId)}`, {
      method: 'DELETE',
    });
  },

  emptyTrash: (): Promise<{ removed: number }> => {
    if (window.folioDesktop) return window.folioDesktop.emptyTrash();
    return httpRequest<{ removed: number }>('/api/trash', { method: 'DELETE' });
  },

  addVersionText: (
    docId: string,
    payload: {
      parentVersionId?: string | null;
      aiModel?: string;
      prompt?: string;
      note?: string;
      contentText: string;
      fileExt?: string;
      collectionId?: string;
      setAsCurrent?: boolean;
      createdAt?: string;
    }
  ): Promise<VersionItem> => {
    if (window.folioDesktop) return window.folioDesktop.addVersionText(docId, payload);
    return httpRequest<VersionItem>(`/api/documents/${encodeURIComponent(docId)}/versions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  addVersionFile: async (
    docId: string,
    payload: {
      file: File;
      parentVersionId?: string | null;
      aiModel?: string;
      prompt?: string;
      note?: string;
      collectionId?: string;
      setAsCurrent?: boolean;
      createdAt?: string;
    }
  ): Promise<VersionItem> => {
    if (window.folioDesktop) {
      const data = await payload.file.arrayBuffer();
      return window.folioDesktop.addVersionFile(docId, {
        collectionId: payload.collectionId,
        file: { name: payload.file.name, lastModified: payload.file.lastModified, data },
        parentVersionId: payload.parentVersionId,
        aiModel: payload.aiModel,
        prompt: payload.prompt,
        note: payload.note,
        setAsCurrent: payload.setAsCurrent,
        createdAt: payload.createdAt,
      });
    }
    const fd = new FormData();
    fd.append('file', payload.file);
    if (payload.collectionId) fd.append('collectionId', payload.collectionId);
    if (payload.parentVersionId) fd.append('parentVersionId', payload.parentVersionId);
    if (payload.aiModel) fd.append('aiModel', payload.aiModel);
    if (payload.prompt) fd.append('prompt', payload.prompt);
    if (payload.note) fd.append('note', payload.note);
    if (payload.setAsCurrent !== undefined) fd.append('setAsCurrent', String(payload.setAsCurrent));
    return httpRequest<VersionItem>(`/api/documents/${encodeURIComponent(docId)}/versions`, {
      method: 'POST',
      body: fd,
    });
  },

  updateVersion: (
    verId: string,
    patch: Partial<{ ai_model: string; prompt: string; note: string; version_label: string }>
  ): Promise<VersionItem> => {
    if (window.folioDesktop) return window.folioDesktop.updateVersion(verId, patch);
    return httpRequest<VersionItem>(`/api/versions/${encodeURIComponent(verId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  deleteVersion: (
    verId: string
  ): Promise<{ deleted: boolean; documentDeleted?: boolean; documentId?: string; fallbackVersionId?: string }> => {
    if (window.folioDesktop) return window.folioDesktop.deleteVersion(verId);
    return httpRequest(`/api/versions/${encodeURIComponent(verId)}`, { method: 'DELETE' });
  },

  clearSamples: (): Promise<{ removed: number }> => {
    if (window.folioDesktop) return window.folioDesktop.clearSamples();
    return httpRequest<{ removed: number }>('/api/samples/clear', { method: 'POST' });
  },

  getWatchers: (): Promise<WatcherFolder[]> => {
    if (window.folioDesktop) return window.folioDesktop.getWatchers();
    return httpRequest<{ watchers: WatcherFolder[] }>('/api/watchers').then((r) => r.watchers);
  },

  addWatcher: (payload: {
    folderPath: string;
    aiModelDefault?: string;
    categoryDefault?: string;
  }): Promise<WatcherFolder> => {
    if (window.folioDesktop) return window.folioDesktop.addWatcher(payload);
    return httpRequest<WatcherFolder>('/api/watchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  toggleWatcher: (id: string, enabled: boolean): Promise<WatcherFolder> => {
    if (window.folioDesktop) return window.folioDesktop.toggleWatcher(id, enabled);
    return httpRequest<WatcherFolder>(`/api/watchers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
  },

  deleteWatcher: (id: string): Promise<{ deleted: boolean }> => {
    if (window.folioDesktop) return window.folioDesktop.deleteWatcher(id);
    return httpRequest<{ deleted: boolean }>(`/api/watchers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  scanWatcher: (id: string): Promise<WatcherScanResult> => {
    if (window.folioDesktop) return window.folioDesktop.scanWatcher(id);
    return httpRequest<WatcherScanResult>(`/api/watchers/${encodeURIComponent(id)}/scan`, { method: 'POST' });
  },

  // Desktop-native helpers
  pickFolder: async (): Promise<string | null> => {
    if (window.folioDesktop) return window.folioDesktop.pickFolder();
    return null;
  },

  openVersionExternally: async (verId: string, trackEdits = true) => {
    if (!window.folioDesktop) throw new Error('仅独立桌面端支持调用本地程序直开');
    return window.folioDesktop.openVersionExternally(verId, trackEdits);
  },

  startDragVersion: (verId: string, customFileName?: string): boolean => {
    if (!window.folioDesktop) return false;
    window.folioDesktop.startDragVersion(verId, customFileName);
    return true;
  },

  startDragVersionPdf: (verId: string, customFileName?: string): boolean => {
    if (!window.folioDesktop) return false;
    window.folioDesktop.startDragVersionPdf(verId, customFileName);
    return true;
  },

  downloadVersion: async (verId: string, customFileName?: string): Promise<boolean> => {
    if (window.folioDesktop) {
      const res = await window.folioDesktop.downloadVersion(verId, customFileName);
      return res.saved;
    }
    const qs = customFileName ? `&filename=${encodeURIComponent(customFileName)}` : '';
    const a = document.createElement('a');
    a.href = `/api/versions/${encodeURIComponent(verId)}/raw?download=1${qs}`;
    a.click();
    return true;
  },

  downloadVersionPdf: async (verId: string, customFileName?: string): Promise<boolean> => {
    if (window.folioDesktop) {
      const res = await window.folioDesktop.downloadVersionPdf(verId, customFileName);
      return res.saved;
    }
    const qs = customFileName ? `&filename=${encodeURIComponent(customFileName)}` : '';
    const a = document.createElement('a');
    a.href = `/api/versions/${encodeURIComponent(verId)}/pdf?download=1${qs}`;
    a.click();
    return true;
  },

  generateVersionPdf: async (
    verId: string,
    renderedHtmlSnapshot?: string
  ): Promise<{ version: VersionItem; engineLabel: string }> => {
    if (!window.folioDesktop) throw new Error('仅独立桌面端支持生成 PDF');
    return window.folioDesktop.generateVersionPdf(verId, renderedHtmlSnapshot);
  },

  removeVersionPdf: async (verId: string): Promise<VersionItem> => {
    if (!window.folioDesktop) throw new Error('仅独立桌面端支持移除 PDF');
    return window.folioDesktop.removeVersionPdf(verId);
  },

  copyVersionFileToClipboard: async (
    verId: string,
    customFileName?: string
  ): Promise<{ ok: boolean; fileName: string }> => {
    if (!window.folioDesktop) throw new Error('仅独立桌面端支持复制文件到剪贴板');
    return window.folioDesktop.copyVersionFileToClipboard(verId, customFileName);
  },

  copyVersionPdfToClipboard: async (
    verId: string,
    customFileName?: string
  ): Promise<{ ok: boolean; fileName: string }> => {
    if (!window.folioDesktop) throw new Error('仅独立桌面端支持复制 PDF 文件');
    return window.folioDesktop.copyVersionPdfToClipboard(verId, customFileName);
  },

  openVersionPdfExternally: async (verId: string): Promise<{ ok: boolean; path: string }> => {
    if (!window.folioDesktop) throw new Error('仅独立桌面端支持用本地软件打开 PDF');
    return window.folioDesktop.openVersionPdfExternally(verId);
  },

  getSettings: async (): Promise<AppSettings | null> => {
    if (window.folioDesktop) return window.folioDesktop.getSettings();
    return null;
  },

  updateSettings: async (patch: Partial<Omit<AppSettings, 'dataDir'>>): Promise<AppSettings | null> => {
    if (window.folioDesktop) return window.folioDesktop.updateSettings(patch);
    return null;
  },

  openDataDir: async (): Promise<void> => {
    if (window.folioDesktop) await window.folioDesktop.openDataDir();
  },

  openInboxDir: async (): Promise<void> => {
    if (window.folioDesktop) await window.folioDesktop.openInboxDir();
  },

  getIntegrationInfo: async (): Promise<IntegrationInfo | null> => {
    if (window.folioDesktop) return window.folioDesktop.getIntegrationInfo();
    return null;
  },

  exportAllArchive: async (): Promise<ExportArchiveResult> => {
    if (!window.folioDesktop) return { exported: false };
    return window.folioDesktop.exportAllArchive();
  },

  createFullBackup: async (): Promise<BackupResult> => {
    if (window.folioDesktop) return window.folioDesktop.createFullBackup();
    const res = await fetch('/api/backup', { credentials: 'same-origin' });
    if (res.status === 401) {
      unauthorizedListener?.();
      throw new Error('登录已失效，请重新验证');
    }
    if (!res.ok) {
      let msg = `备份失败 (${res.status})`;
      try {
        const data = await res.json();
        if (data?.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const stamp = new Date().toISOString().slice(0, 10);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Moxu_Backup_${stamp}.moxu-backup.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { saved: true, size: blob.size };
  },

  restoreFullBackup: async (file?: File): Promise<RestoreResult> => {
    if (window.folioDesktop) return window.folioDesktop.restoreFullBackup();
    if (!file) throw new Error('请选择要恢复的备份文件');
    const fd = new FormData();
    fd.append('backup', file);
    return httpRequest<RestoreResult>('/api/backup/restore', { method: 'POST', body: fd });
  },

  setThemeColor: (theme: 'light' | 'dark', stylePreset?: AppStylePreset): void => {
    window.folioDesktop?.setThemeColor(theme, stylePreset);
  },

  subscribeEvents: (cb: (evt: DesktopEvent) => void): (() => void) => {
    if (window.folioDesktop) {
      return window.folioDesktop.onEvent(cb);
    }
    const es = new EventSource('/api/events');
    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data.type && data.type !== 'connected') cb(data);
      } catch {
        // ignore
      }
    };
    return () => es.close();
  },
};
