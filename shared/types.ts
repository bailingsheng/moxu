import type { WorkIndex, Task, WorkRequest } from './workflow.js';
export type DocStatus = 'iterating' | 'final';
export type AppLocale = 'zh-CN' | 'en';
export type AppStylePreset = 'swiss' | 'craft';
export type AppThemePreference = 'light' | 'dark' | 'system';

export interface DocumentSummary {
  id: string;
  title: string;
  category: string;
  status: DocStatus;
  current_version_id: string | null;
  version_locked: number;
  starred: number;
  pinned: number;
  source_path: string | null;
  is_sample: number;
  created_at: string;
  updated_at: string;
  version_count: number;
  current_version_label: string | null;
  current_ai_model: string | null;
  current_file_ext: string | null;
  current_has_pdf: number;
  current_note: string | null;
  current_version_created_at: string | null;
  current_excerpt: string | null;
  latest_version_label: string | null;
  latest_ai_model: string | null;
  latest_file_ext?: string | null;
  latest_created_at: string | null;
  ai_models?: string[];
}

export interface VersionItem {
  id: string;
  document_id: string;
  parent_version_id: string | null;
  version_number: number;
  version_label: string;
  ai_model: string;
  prompt: string;
  note: string;
  content_text: string;
  rendered_html: string;
  file_name: string;
  file_ext: string;
  mime_type: string;
  file_size: number;
  blob_hash: string;
  pdf_blob_hash?: string | null;
  pdf_size?: number;
  is_binary: number;
  created_at: string;
}

export interface DocumentDetail {
  id: string;
  title: string;
  category: string;
  status: DocStatus;
  current_version_id: string | null;
  version_locked: number;
  starred: number;
  pinned: number;
  source_path: string | null;
  is_sample: number;
  created_at: string;
  updated_at: string;
  versions: VersionItem[];
}

export interface TimelineItem {
  id: string;
  document_id: string;
  parent_version_id: string | null;
  version_number: number;
  version_label: string;
  ai_model: string;
  prompt: string;
  note: string;
  file_name: string;
  file_ext: string;
  mime_type: string;
  file_size: number;
  is_binary: number;
  created_at: string;
  excerpt: string;
  document_title: string;
  document_status: DocStatus;
  document_category: string;
  document_current_version_id: string | null;
  document_starred?: number;
  document_pinned: number;
  document_version_count: number;
}

export interface Facets {
  models: { name: string; count: number }[];
  categories: { name: string; count: number }[];
  stats: {
    total_documents: number;
    total_versions: number;
    final_documents: number;
    starred_documents: number;
    pinned_documents: number;
    sample_documents: number;
    trash_count?: number;
  };
}

export interface TrashItem {
  kind: 'document' | 'version';
  id: string;
  document_id: string;
  title: string;
  version_label?: string | null;
  version_count?: number;
  ai_model: string;
  note: string;
  file_ext: string;
  deleted_at: string;
}

export interface WatcherFolder {
  id: string;
  folder_path: string;
  ai_model_default: string;
  category_default: string;
  enabled: number;
  created_at: string;
  last_event_at: string | null;
  exists: boolean;
  active: boolean;
  starting?: boolean;
  needs_sync?: boolean;
}

export interface WatcherScanResult {
  scanned: number;
  processed: number;
  imported: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
}

export interface SendNameTemplate {
  id: string;
  label: string;
  pattern: string;
}

export type ShortcutRegistrationState = 'registered' | 'conflict' | 'invalid' | 'disabled';

export interface ShortcutRegistrationInfo {
  accelerator: string;
  status: ShortcutRegistrationState;
  reason?: 'occupied' | 'duplicate' | 'invalid_format';
}

export interface ShortcutStatusMap {
  toggleWindowShortcut: ShortcutRegistrationInfo;
  quickCaptureShortcut: ShortcutRegistrationInfo;
}

export interface AppSettings {
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  toggleWindowShortcut: string;
  quickCaptureShortcut: string;
  locale: AppLocale;
  stylePreset: AppStylePreset;
  themePreference?: AppThemePreference;
  showProjects?: boolean;
  showWorkflow?: boolean;
  sendNameTemplates?: SendNameTemplate[];
  shortcutStatus?: ShortcutStatusMap;
  dataDir: string;
}

export interface ExportArchiveResult {
  exported: boolean;
  path?: string;
  count?: number;
  pdfs?: number;
  projects?: number;
  collections?: number;
  tasks?: number;
  sources?: number;
  missingFiles?: number;
}

export interface BackupManifest {
  format: string;
  formatVersion: number;
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  blobCount: number;
  missingBlobCount: number;
  hasSettings: boolean;
  counts: {
    documents: number;
    versions: number;
    pdfs: number;
    projects: number;
    collections: number;
    tasks: number;
    sources: number;
  };
}

export interface BackupResult {
  saved: boolean;
  path?: string;
  size?: number;
  manifest?: BackupManifest;
}

export interface RestoreResult {
  restored: boolean;
  manifest?: BackupManifest;
  safetyBackupDir?: string;
  warnings?: string[];
}

export interface IntegrationInfo {
  mcpServerPath: string;
  cliPath: string;
  dataDir: string;
  inboxDir: string;
  mcpConfigJson: string;
}

export type LibraryKind = 'project' | 'collection';
export type CollectionSort = 'manual' | 'updated' | 'added' | 'name';
export type Cover = 'auto' | 'heat' | 'gauge' | 'atom' | 'checklist' | 'book';

export interface SpaceItem {
  id: string;
  name: string;
  description: string;
  color: string;
  sort_order: number;
  updated_at: string;
}

export interface Collection extends SpaceItem {
  project_id: string | null;
  cover: Cover;
  sort_mode: CollectionSort;
}

export interface Membership {
  collection_id: string;
  document_id: string;
  added_at: string;
  sort_order: number;
  fixed_version_id: string | null;
  fixed_label: string | null;
  file_ext: string;
  has_pdf: number;
  ai_model: string;
  title: string;
  status: DocStatus;
  updated_at: string;
}

export interface ProjectMembership {
  project_id: string;
  document_id: string;
  added_at: string;
  file_ext: string;
  has_pdf: number;
  ai_model: string;
  title: string;
  status: DocStatus;
  updated_at: string;
}

export interface Library {
  projects: SpaceItem[];
  collections: Collection[];
  members: Membership[];
  projectMembers: ProjectMembership[];
}

export type LibraryCommand =
  | { type: 'save'; kind: LibraryKind; id?: string; name: string; description: string; color: string;
      projectId?: string | null; cover?: Cover }
  | { type: 'delete'; kind: LibraryKind; id: string }
  | { type: 'reorder'; kind: LibraryKind; id: string; targetId: string; after: boolean }
  | { type: 'sort'; collectionId: string; mode: CollectionSort }
  | { type: 'link'; collectionId: string; documentIds: string[]; moveFrom?: string }
  | { type: 'unlink'; collectionId: string; documentIds: string[] }
  | { type: 'linkProject'; projectId: string; documentIds: string[] }
  | { type: 'unlinkProject'; projectId: string; documentIds: string[] }
  | { type: 'position'; collectionId: string; documentIds: string[]; targetId: string; after: boolean }
  | { type: 'fix'; collectionId: string; documentId: string; versionId: string | null };

export interface LibraryResult { id: string; changed: number }

export interface ListFilterParams {
  q?: string;
  aiModel?: string;
  status?: string;
  category?: string;
  starredOnly?: boolean;
  pinnedOnly?: boolean;
  limit?: number;
}

export interface WorkbenchEvent {
  type:
    | 'version_created'
    | 'document_created'
    | 'document_updated'
    | 'document_deleted'
    | 'version_updated'
    | 'version_deleted'
    | 'work_updated'
    | 'library_updated'
    | 'watcher_updated'
    | 'samples_cleared'
    | 'backup_restored'
    | 'quick_capture_clipboard'
    | 'live_edit_saved';
  documentId?: string;
  versionId?: string;
  title?: string;
  versionLabel?: string;
  source?: string;
  clipboardText?: string;
}

/** Backwards-compatible alias for desktop bridge callers */
export type DesktopEvent = WorkbenchEvent;

export interface SerializedUploadFile {
  name: string;
  lastModified?: number;
  data: ArrayBuffer | Uint8Array;
}

export interface FolioDesktopBridge {
  isElectron: true;
  platform: string;
  getFacets: () => Promise<Facets>;
  getWorkIndex: () => Promise<WorkIndex>;
  getWorkTask: (id: string) => Promise<Task>;
  changeWork: (request: WorkRequest, files: SerializedUploadFile[]) => Promise<Task | null>;
  readSource: (id: string) => Promise<Uint8Array>;
  readWorkVersion: (id: string) => Promise<Uint8Array>;
  getLibrary: () => Promise<Library>;
  changeLibrary: (command: LibraryCommand) => Promise<LibraryResult>;
  getDocuments: (params?: ListFilterParams) => Promise<DocumentSummary[]>;
  getTimeline: (params?: ListFilterParams) => Promise<TimelineItem[]>;
  getDocument: (id: string) => Promise<DocumentDetail>;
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
  }) => Promise<DocumentDetail>;
  createDocumentFile: (payload: {
    file: SerializedUploadFile;
    collectionId?: string;
    title?: string;
    category?: string;
    status?: string;
    aiModel?: string;
    prompt?: string;
    note?: string;
    createdAt?: string;
  }) => Promise<DocumentDetail>;
  updateDocument: (
    id: string,
    patch: Partial<{ title: string; category: string; status: string; starred: boolean; pinned: boolean; current_version_id: string; version_locked: boolean }>
  ) => Promise<DocumentDetail>;
  deleteDocument: (id: string) => Promise<{ deleted: boolean }>;
  listTrash: () => Promise<TrashItem[]>;
  restoreDocument: (id: string) => Promise<DocumentDetail | null>;
  restoreVersion: (verId: string) => Promise<VersionItem | null>;
  permanentlyDeleteDocument: (id: string) => Promise<{ deleted: boolean }>;
  permanentlyDeleteVersion: (verId: string) => Promise<{ deleted: boolean }>;
  emptyTrash: () => Promise<{ removed: number }>;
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
  ) => Promise<VersionItem>;
  addVersionFile: (
    docId: string,
    payload: {
      file: SerializedUploadFile;
      parentVersionId?: string | null;
      aiModel?: string;
      prompt?: string;
      note?: string;
      collectionId?: string;
      setAsCurrent?: boolean;
      createdAt?: string;
    }
  ) => Promise<VersionItem>;
  updateVersion: (
    verId: string,
    patch: Partial<{ ai_model: string; prompt: string; note: string; version_label: string }>
  ) => Promise<VersionItem>;
  deleteVersion: (
    verId: string
  ) => Promise<{ deleted: boolean; documentDeleted?: boolean; documentId?: string; fallbackVersionId?: string }>;
  clearSamples: () => Promise<{ removed: number }>;
  getWatchers: () => Promise<WatcherFolder[]>;
  addWatcher: (payload: {
    folderPath: string;
    aiModelDefault?: string;
    categoryDefault?: string;
  }) => Promise<WatcherFolder>;
  toggleWatcher: (id: string, enabled: boolean) => Promise<WatcherFolder>;
  deleteWatcher: (id: string) => Promise<{ deleted: boolean }>;
  scanWatcher: (id: string) => Promise<WatcherScanResult>;
  pickFolder: () => Promise<string | null>;
  openVersionExternally: (verId: string, trackEdits: boolean) => Promise<{ ok: boolean; editPath: string; tracking: boolean }>;
  startDragVersion: (verId: string, customFileName?: string) => void;
  startDragVersionPdf: (verId: string, customFileName?: string) => void;
  downloadVersion: (verId: string, customFileName?: string) => Promise<{ saved: boolean; path?: string }>;
  downloadVersionPdf: (verId: string, customFileName?: string) => Promise<{ saved: boolean; path?: string }>;
  generateVersionPdf: (
    verId: string,
    renderedHtmlSnapshot?: string
  ) => Promise<{ version: VersionItem; engineLabel: string }>;
  removeVersionPdf: (verId: string) => Promise<VersionItem>;
  copyVersionFileToClipboard: (
    verId: string,
    customFileName?: string
  ) => Promise<{ ok: boolean; fileName: string }>;
  copyVersionPdfToClipboard: (
    verId: string,
    customFileName?: string
  ) => Promise<{ ok: boolean; fileName: string }>;
  openVersionPdfExternally: (verId: string) => Promise<{ ok: boolean; path: string }>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: Partial<Omit<AppSettings, 'dataDir'>>) => Promise<AppSettings>;
  openDataDir: () => Promise<void>;
  openInboxDir: () => Promise<void>;
  getIntegrationInfo: () => Promise<IntegrationInfo>;
  exportAllArchive: () => Promise<ExportArchiveResult>;
  createFullBackup: () => Promise<BackupResult>;
  restoreFullBackup: () => Promise<RestoreResult>;
  readClipboardText: () => Promise<string>;
  setThemeColor: (theme: 'light' | 'dark', stylePreset?: AppStylePreset) => void;
  onEvent: (cb: (event: DesktopEvent) => void) => () => void;
}
