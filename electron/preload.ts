import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopEvent, FolioDesktopBridge } from '../shared/types.js';

const bridge: FolioDesktopBridge = {
  isElectron: true,
  platform: process.platform,
  getWorkIndex: () => ipcRenderer.invoke('work:index'),
  getWorkTask: id => ipcRenderer.invoke('work:task',id),
  changeWork: (request,files) => ipcRenderer.invoke('work:change',request,files),
  readSource: id => ipcRenderer.invoke('work:source',id),
  readWorkVersion: id => ipcRenderer.invoke('work:version',id),
  getLibrary: () => ipcRenderer.invoke('db:getLibrary'),
  changeLibrary: (command) => ipcRenderer.invoke('db:changeLibrary', command),
  getFacets: () => ipcRenderer.invoke('db:getFacets'),
  getDocuments: (params) => ipcRenderer.invoke('db:getDocuments', params),
  getTimeline: (params) => ipcRenderer.invoke('db:getTimeline', params),
  getDocument: (id) => ipcRenderer.invoke('db:getDocument', id),
  createDocumentText: (payload) => ipcRenderer.invoke('db:createDocumentText', payload),
  createDocumentFile: (payload) => ipcRenderer.invoke('db:createDocumentFile', payload),
  updateDocument: (id, patch) => ipcRenderer.invoke('db:updateDocument', id, patch),
  deleteDocument: (id) => ipcRenderer.invoke('db:deleteDocument', id),
  listTrash: () => ipcRenderer.invoke('db:listTrash'),
  restoreDocument: (id) => ipcRenderer.invoke('db:restoreDocument', id),
  restoreVersion: (verId) => ipcRenderer.invoke('db:restoreVersion', verId),
  permanentlyDeleteDocument: (id) => ipcRenderer.invoke('db:permanentlyDeleteDocument', id),
  permanentlyDeleteVersion: (verId) => ipcRenderer.invoke('db:permanentlyDeleteVersion', verId),
  emptyTrash: () => ipcRenderer.invoke('db:emptyTrash'),
  addVersionText: (docId, payload) => ipcRenderer.invoke('db:addVersionText', docId, payload),
  addVersionFile: (docId, payload) => ipcRenderer.invoke('db:addVersionFile', docId, payload),
  updateVersion: (verId, patch) => ipcRenderer.invoke('db:updateVersion', verId, patch),
  deleteVersion: (verId) => ipcRenderer.invoke('db:deleteVersion', verId),
  clearSamples: () => ipcRenderer.invoke('db:clearSamples'),
  getWatchers: () => ipcRenderer.invoke('watchers:list'),
  addWatcher: (payload) => ipcRenderer.invoke('watchers:add', payload),
  toggleWatcher: (id, enabled) => ipcRenderer.invoke('watchers:toggle', id, enabled),
  deleteWatcher: (id) => ipcRenderer.invoke('watchers:delete', id),
  scanWatcher: (id) => ipcRenderer.invoke('watchers:scan', id),
  pickFolder: () => ipcRenderer.invoke('desktop:pickFolder'),
  openVersionExternally: (verId, trackEdits) => ipcRenderer.invoke('desktop:openVersionExternally', verId, trackEdits),
  startDragVersion: (verId, customFileName) => ipcRenderer.send('desktop:startDrag', verId, customFileName),
  startDragVersionPdf: (verId, customFileName) => ipcRenderer.send('desktop:startDragPdf', verId, customFileName),
  downloadVersion: (verId, customFileName) => ipcRenderer.invoke('desktop:downloadVersion', verId, customFileName),
  downloadVersionPdf: (verId, customFileName) => ipcRenderer.invoke('desktop:downloadVersionPdf', verId, customFileName),
  generateVersionPdf: (verId, renderedHtmlSnapshot) =>
    ipcRenderer.invoke('desktop:generateVersionPdf', verId, renderedHtmlSnapshot),
  removeVersionPdf: (verId) => ipcRenderer.invoke('desktop:removeVersionPdf', verId),
  copyVersionFileToClipboard: (verId, customFileName) =>
    ipcRenderer.invoke('desktop:copyVersionFile', verId, customFileName),
  copyVersionPdfToClipboard: (verId, customFileName) =>
    ipcRenderer.invoke('desktop:copyVersionPdf', verId, customFileName),
  openVersionPdfExternally: (verId) => ipcRenderer.invoke('desktop:openVersionPdfExternally', verId),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  openDataDir: () => ipcRenderer.invoke('desktop:openDataDir'),
  openInboxDir: () => ipcRenderer.invoke('desktop:openInboxDir'),
  getIntegrationInfo: () => ipcRenderer.invoke('desktop:getIntegrationInfo'),
  exportAllArchive: () => ipcRenderer.invoke('desktop:exportAllArchive'),
  createFullBackup: () => ipcRenderer.invoke('desktop:createFullBackup'),
  restoreFullBackup: () => ipcRenderer.invoke('desktop:restoreFullBackup'),
  readClipboardText: () => ipcRenderer.invoke('desktop:readClipboardText'),
  setThemeColor: (theme, stylePreset) => ipcRenderer.send('desktop:setThemeColor', theme, stylePreset),
  onEvent: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: DesktopEvent) => cb(payload);
    ipcRenderer.on('folio:event', handler);
    return () => {
      ipcRenderer.removeListener('folio:event', handler);
    };
  },
};

contextBridge.exposeInMainWorld('folioDesktop', bridge);
contextBridge.exposeInMainWorld('inkSuite', {
  getPeer: () => ipcRenderer.invoke('suite:get-peer'),
  flipToPeer: (opts?: { theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }) =>
    ipcRenderer.invoke('suite:flip-to-peer', opts || {}),
  discussVersion: (opts: { versionId: string; theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }) =>
    ipcRenderer.invoke('suite:discuss-version', opts),
  onPeerChanged: (cb: (peer: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, peer: unknown) => cb(peer);
    ipcRenderer.on('suite:peer-changed', handler);
    return () => ipcRenderer.removeListener('suite:peer-changed', handler);
  },
  onPeerStatus: (cb: (status: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: unknown) => cb(status);
    ipcRenderer.on('suite:peer-status', handler);
    return () => ipcRenderer.removeListener('suite:peer-status', handler);
  },
  onFlipAnim: (cb: (dir: 'waking' | 'depart' | 'arrive' | 'reset') => void) => {
    const handler = (_event: Electron.IpcRendererEvent, dir: 'waking' | 'depart' | 'arrive' | 'reset') => cb(dir);
    ipcRenderer.on('suite:flip-anim', handler);
    return () => ipcRenderer.removeListener('suite:flip-anim', handler);
  },
  onThemeSync: (cb: (sync: { theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, sync: { theme?: 'light' | 'dark'; stylePreset?: 'swiss' | 'craft' }) => cb(sync);
    ipcRenderer.on('suite:theme-sync', handler);
    return () => ipcRenderer.removeListener('suite:theme-sync', handler);
  },
});
