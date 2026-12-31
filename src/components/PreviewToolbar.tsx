import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileDown,
  Files,
  GitBranch,
  GitFork,
  Layers,
  LoaderCircle,
  LockKeyhole,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  PanelRightOpen,
  PencilLine,
  Pin,
  Plus,
  Send,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
} from 'lucide-react';
import { api, isElectronApp } from '../api';
import { formatBytes, isDocxExt, isImageExt, isPdfExt } from '../utils';
import { RenameSendPopover } from './RenameSendPopover';
import type { PreviewPaneProps } from './PreviewPane';

export interface DocumentMenuActions {
  starred: boolean;
  pinned: boolean;
  category: string;
  versionCount: number;
  canCompare: boolean;
  showProjects: boolean;
  showWorkflow: boolean;
  hasActiveWorkflow: boolean;
  hasCollectionMembership: boolean;
  onAddNewVersion: () => void;
  onToggleStar: () => void;
  onTogglePin: () => void;
  onAssignCollections: () => void;
  onFixCollectionVersion: () => void;
  onOpenWorkflow: () => void;
  onEditCategory: () => void;
  onCompare: () => void;
  onToggleGraph: () => void;
  onToggleVersionLock: () => void;
  peerDiscussLabel?: string;
  onDiscussInPeer?: () => void;
  onDeleteDoc: () => void;
}

type ToolbarProps = Pick<
  PreviewPaneProps,
  | 'locale'
  | 'version'
  | 'parentVersion'
  | 'isCurrentVersion'
  | 'isCollectionFixed'
  | 'locked'
  | 'docTitle'
  | 'previewFormat'
  | 'onChangePreviewFormat'
  | 'onToast'
  | 'focused'
  | 'onToggleFocus'
  | 'showRightRail'
  | 'onOpenRightRail'
  | 'docActions'
  | 'sendTemplates'
  | 'onUpdateSendTemplates'
  | 'onDragOutVersion'
  | 'onDragOutVersionPdf'
  | 'onVersionPdfChanged'
  | 'onDeleteVersion'
  | 'onBranchFrom'
> & {
  renderedHtml: string;
  rawMode: boolean;
  editing: boolean;
  onRenameDoc?: () => void;
  onToggleRaw: () => void;
  onEditText: () => void;
  onEditMeta: () => void;
  onTrack: () => void;
};

type Menu = 'send' | 'more' | 'rename';

export function PreviewToolbar({
  locale = 'zh-CN',
  version,
  parentVersion,
  isCurrentVersion = true,
  isCollectionFixed = false,
  locked,
  docTitle,
  previewFormat,
  onChangePreviewFormat,
  onToast,
  focused,
  onToggleFocus,
  showRightRail = true,
  onOpenRightRail,
  docActions,
  sendTemplates = [],
  onUpdateSendTemplates,
  onDragOutVersion,
  onDragOutVersionPdf,
  onVersionPdfChanged,
  onDeleteVersion,
  onBranchFrom,
  renderedHtml,
  rawMode,
  editing,
  onRenameDoc,
  onToggleRaw,
  onEditText,
  onEditMeta,
  onTrack,
}: ToolbarProps) {
  const isEn = locale === 'en';
  const desktop = isElectronApp();
  const ext = version.file_ext?.toLowerCase() || '.md';
  const nativePdf = isPdfExt(ext);
  const hasPdf = Boolean(version.pdf_blob_hash) && !nativePdf;
  const attached = hasPdf && previewFormat === 'pdf';
  const pdf = nativePdf || attached;
  const name = version.file_name || docTitle;
  const versionInfo = [
    version.version_label,
    parentVersion && `${isEn ? 'from ' : '源自 '}${parentVersion.version_label}`,
    version.ai_model,
    locked && (isEn ? 'Locked' : '已锁定'),
  ]
    .filter(Boolean)
    .join(' · ');
  const openLabel = pdf
    ? isEn
      ? 'Print / Open'
      : '打开打印'
    : ['.docx', '.doc'].includes(ext)
      ? isEn
        ? 'Open in Word'
        : '用 Word 打开'
      : ['.xlsx', '.xls'].includes(ext)
        ? isEn
          ? 'Open Sheet'
          : '用表格打开'
        : ['.pptx', '.ppt'].includes(ext)
          ? isEn
            ? 'Open Slides'
            : '用演示打开'
          : isEn
            ? 'Open'
            : '打开';
  const canEdit = !isImageExt(ext) && !nativePdf && !isDocxExt(ext) && !version.is_binary;
  const [menu, setMenu] = useState<Menu | null>(null);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [generating, setGenerating] = useState(false);
  const tools = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    setMenu(null);
    setOrganizeOpen(false);
    setCopied(false);
  }, [attached]);
  useEffect(() => {
    if (menu !== 'more') setOrganizeOpen(false);
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => {
      if (!tools.current?.contains(e.target as Node)) setMenu(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setMenu(null);
      tools.current?.querySelector<HTMLButtonElement>(menu === 'more' ? '.version-more' : '.split-toggle')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);

  const run = async (action: () => Promise<void> | void) => {
    setMenu(null);
    try {
      await action();
    } catch (error) {
      onToast(error instanceof Error ? error.message : '操作失败，请重试');
    }
  };
  const save = async () => {
    const ok = attached ? await api.downloadVersionPdf(version.id) : await api.downloadVersion(version.id);
    if (ok) onToast(desktop ? '已另存文件' : '已开始下载');
  };
  const copy = async () => {
    const file = attached
      ? await api.copyVersionPdfToClipboard(version.id)
      : await api.copyVersionFileToClipboard(version.id);
    if (!mounted.current) return;
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
    onToast(`已复制「${file.fileName}」，按 Ctrl+V 粘贴`);
  };
  const open = async () => {
    if (attached) {
      await api.openVersionPdfExternally(version.id);
    } else {
      await api.openVersionExternally(version.id, !nativePdf);
      if (!nativePdf) onTrack();
    }
  };
  const generate = async () => {
    setGenerating(true);
    try {
      const result = await api.generateVersionPdf(version.id, renderedHtml || undefined);
      onVersionPdfChanged?.(result.version);
      if (mounted.current) onChangePreviewFormat?.('pdf');
      onToast(`已生成 PDF · ${result.engineLabel}`);
    } finally {
      if (mounted.current) setGenerating(false);
    }
  };
  const removePdf = async () => {
    if (!window.confirm(`移除 ${version.version_label} 的附属 PDF？原文件将保留。`)) return;
    const updated = await api.removeVersionPdf(version.id);
    onVersionPdfChanged?.(updated);
    if (mounted.current) onChangePreviewFormat?.('source');
    onToast('已移除附属 PDF');
  };
  const drag = (event: React.DragEvent, usePdf: boolean) => {
    event.preventDefault();
    (usePdf ? onDragOutVersionPdf : onDragOutVersion)?.(version.id);
  };

  return (
    <div className="version-meta-bar">
      <div className="toolbar-left-cluster">
        {hasPdf ? (
          <div className="format-switch-group">
            <button
              className={`format-switch-btn ${attached ? '' : 'active'}`}
              aria-pressed={!attached}
              disabled={editing}
              draggable={desktop}
              onDragStart={(e) => drag(e, false)}
              onClick={() => onChangePreviewFormat?.('source')}
              title={`${name} · ${versionInfo} · ${formatBytes(version.file_size)}${desktop ? ' · 按住拖出' : ''}`}
            >
              {isEn ? 'Source' : '原文件'}
            </button>
            <button
              className={`format-switch-btn ${attached ? 'active' : ''}`}
              aria-pressed={attached}
              disabled={editing}
              draggable={desktop}
              onDragStart={(e) => drag(e, true)}
              onClick={() => onChangePreviewFormat?.('pdf')}
              title={`PDF · ${formatBytes(version.pdf_size || 0)}${desktop ? ' · 按住拖出' : ''}`}
            >
              PDF
            </button>
          </div>
        ) : (
          <span
            className="format-badge-static"
            draggable={desktop}
            onDragStart={(e) => desktop && drag(e, false)}
            title={`${name} · ${versionInfo} · ${formatBytes(version.file_size)}${desktop ? ' · 按住拖出' : ''}`}
          >
            {ext.slice(1).toUpperCase()}
          </span>
        )}
        <span className="preview-version" title={versionInfo}>
          {version.version_label}
        </span>
        {locked && (
          <span className="version-role-chip is-locked">{isEn ? 'Locked' : '已锁定'}</span>
        )}
        {!isCurrentVersion && !locked && (
          <span className="version-role-chip is-history">
            {isCollectionFixed ? (isEn ? 'Pinned in Collection' : '资料集固定版') : isEn ? 'Historical' : '历史版本'}
          </span>
        )}
        {isCurrentVersion && isCollectionFixed && !locked && (
          <span className="version-role-chip is-fixed">{isEn ? 'Collection Fixed' : '资料集固定版'}</span>
        )}
      </div>

      <div ref={tools} className="version-meta-right">
        <button
          className="btn-ghost toolbar-focus-btn"
          title={focused ? (isEn ? 'Exit focus mode (Esc)' : '退出专注阅读 (Esc)') : isEn ? 'Focus reading' : '专注阅读'}
          aria-pressed={focused}
          onClick={() => {
            setMenu(null);
            onToggleFocus();
          }}
        >
          {focused ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          <span className="toolbar-btn-label">{focused ? (isEn ? 'Exit Focus' : '退出专注') : isEn ? 'Focus' : '专注阅读'}</span>
        </button>

        {desktop && (
          <button className="btn-ghost external-open" title={openLabel} onClick={() => run(open)}>
            <ExternalLink size={14} />
            <span className="toolbar-btn-label">{openLabel}</span>
          </button>
        )}

        <div className="popover-wrap split-copy">
          <button
            className="btn-outline split-primary"
            draggable={desktop}
            onDragStart={(e) => drag(e, attached)}
            title={desktop ? (isEn ? 'Copy file or drag out' : '一键复制当前文件，也可直接拖出') : isEn ? 'Download file' : '下载当前文件'}
            onClick={() => run(desktop ? copy : save)}
          >
            {generating ? (
              <LoaderCircle className="generating" size={14} />
            ) : copied ? (
              <Check className="copy-ok" size={14} />
            ) : desktop ? (
              <Files size={14} />
            ) : (
              <Download size={14} />
            )}
            <span>
              {desktop
                ? copied
                  ? isEn
                    ? 'Copied'
                    : '已复制'
                  : pdf
                    ? isEn
                      ? 'Copy PDF'
                      : '复制 PDF'
                    : isEn
                      ? 'Copy File'
                      : '复制文件'
                : pdf
                  ? isEn
                    ? 'Download PDF'
                    : '下载 PDF'
                  : isEn
                    ? 'Download'
                    : '下载文件'}
            </span>
          </button>
          <button
            className="btn-outline split-toggle"
            title={isEn ? 'Send & Export' : '发送与导出'}
            aria-label={isEn ? 'Send & Export' : '发送与导出'}
            aria-expanded={menu === 'send' || menu === 'rename'}
            onClick={() => setMenu(menu === 'send' || menu === 'rename' ? null : 'send')}
          >
            <ChevronDown size={13} />
          </button>
          {menu === 'send' && (
            <div className="popover-menu">
              <button className="popover-item" onClick={() => setMenu('rename')}>
                <Send size={14} />
                {isEn ? 'Rename & Send' : '改名发送'}
              </button>
              {!attached && version.content_text && (
                <button
                  className="popover-item"
                  onClick={() =>
                    run(async () => {
                      await navigator.clipboard.writeText(version.content_text);
                      onToast(isEn ? 'Text copied' : '已复制正文');
                    })
                  }
                >
                  <Copy size={14} />
                  {isEn ? 'Copy Text' : '复制正文'}
                </button>
              )}
              {desktop && (
                <button className="popover-item" onClick={() => run(save)}>
                  <Download size={14} />
                  {isEn ? 'Save As…' : '另存为…'}
                </button>
              )}
              {desktop && !pdf && !hasPdf && !isImageExt(ext) && (
                <button className="popover-item" disabled={generating || editing} onClick={() => run(generate)}>
                  <FileDown size={14} />
                  {generating ? (isEn ? 'Generating…' : '正在生成…') : isEn ? 'Generate PDF' : '生成 PDF'}
                </button>
              )}
            </div>
          )}
          <RenameSendPopover
            open={menu === 'rename'}
            version={version}
            docTitle={docTitle || ''}
            initialFormat={attached ? 'pdf' : 'source'}
            templates={sendTemplates}
            onUpdateTemplates={(next) => onUpdateSendTemplates?.(next)}
            onDragOutVersion={onDragOutVersion}
            onDragOutVersionPdf={onDragOutVersionPdf}
            onClose={() => setMenu(null)}
            onToast={onToast}
          />
        </div>

        {/* Single unified More menu grouping Document actions and active Version actions clearly */}
        <div className="popover-wrap">
          <button
            className={`btn-icon version-more ${menu === 'more' ? 'active' : ''}`}
            title={isEn ? 'Document & version actions' : '更多操作（文档与当前版本）'}
            aria-expanded={menu === 'more'}
            onClick={() => setMenu(menu === 'more' ? null : 'more')}
          >
            <MoreHorizontal size={16} />
          </button>
          {menu === 'more' && (
            <div className="popover-menu unified-more-menu">
              {docActions && (
                <>
                  <div className="popover-section-label">{isEn ? 'Document' : '文档'}</div>
                  <button className="popover-item" onClick={() => run(docActions.onAddNewVersion)}>
                    <Plus size={14} />
                    {isEn ? 'Add New Version' : '添加新版本'}
                  </button>
                  {onRenameDoc && (
                    <button className="popover-item" disabled={editing} onClick={() => run(onRenameDoc)}>
                      <PencilLine size={14} />
                      {isEn ? 'Rename Document' : '重命名文档'}
                    </button>
                  )}
                  <button className="popover-item" onClick={() => run(docActions.onToggleStar)}>
                    <Star size={14} />
                    {docActions.starred ? (isEn ? 'Remove Favorite' : '取消收藏') : isEn ? 'Favorite' : '收藏'}
                  </button>
                  {docActions.starred && (
                    <button className="popover-item" onClick={() => run(docActions.onTogglePin)}>
                      <Pin size={14} />
                      {docActions.pinned ? (isEn ? 'Unpin Favorite' : '取消置顶') : isEn ? 'Pin Favorite' : '置顶收藏'}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`popover-item popover-group-toggle ${organizeOpen ? 'open' : ''}`}
                    aria-expanded={organizeOpen}
                    onClick={() => setOrganizeOpen((v) => !v)}
                  >
                    <Layers size={14} />
                    <span style={{ flex: 1 }}>{isEn ? 'Organize & Collab' : '整理与协作'}</span>
                    <ChevronRight size={13} className="popover-group-chevron" />
                  </button>
                  {organizeOpen && (
                    <div className="popover-submenu-body">
                      {docActions.showProjects && (
                        <button className="popover-item" onClick={() => run(docActions.onAssignCollections)}>
                          <Layers size={13} />
                          {isEn ? 'Add to Collection' : '添加到资料集'}
                        </button>
                      )}
                      {docActions.hasCollectionMembership && (
                        <button className="popover-item" onClick={() => run(docActions.onFixCollectionVersion)}>
                          <Pin size={13} />
                          {isEn ? 'Collection Pinned Version' : '资料集使用的版本'}
                        </button>
                      )}
                      <button className="popover-item" onClick={() => run(docActions.onEditCategory)}>
                        <Tag size={13} />
                        {isEn ? `Tag: ${docActions.category}` : `标签：${docActions.category}`}
                      </button>
                      {docActions.showWorkflow && (
                        <button className="popover-item" onClick={() => run(docActions.onOpenWorkflow)}>
                          <GitFork size={13} />
                          {docActions.hasActiveWorkflow
                            ? isEn
                              ? 'View Workflow'
                              : '查看工作流'
                            : isEn
                              ? 'Start Workflow from Version'
                              : '从此版创建工作流'}
                        </button>
                      )}
                      {docActions.canCompare && (
                        <button className="popover-item" onClick={() => run(docActions.onCompare)}>
                          <ArrowLeftRight size={13} />
                          {isEn ? 'Compare Versions' : '版本对比'}
                        </button>
                      )}
                      <button className="popover-item" onClick={() => run(docActions.onToggleGraph)}>
                        <GitFork size={13} />
                        {isEn ? 'Evolution Graph' : '演进脉络图'}
                      </button>
                    </div>
                  )}
                  <button className="popover-item danger" onClick={() => run(docActions.onDeleteDoc)}>
                    <Trash2 size={14} />
                    {isEn ? 'Delete Entire Document' : '删除整篇文档'}
                  </button>
                  <div className="popover-divider" />
                </>
              )}

              <div className="popover-section-label">
                {isEn ? `Viewing Version ${version.version_label}` : `正在查看的版本 ${version.version_label}`}
              </div>
              {docActions?.onDiscussInPeer && docActions.peerDiscussLabel && (
                <button className="popover-item" onClick={() => run(docActions.onDiscussInPeer!)}>
                  <MessageSquare size={14} />
                  {docActions.peerDiscussLabel}
                </button>
              )}
              {!attached && renderedHtml && !editing && (
                <button className="popover-item" onClick={() => run(onToggleRaw)}>
                  {rawMode ? <Eye size={14} /> : <Code2 size={14} />}
                  {rawMode ? (isEn ? 'Rendered View' : '渲染预览') : isEn ? 'Plain Text' : '查看纯文本'}
                </button>
              )}
              {!attached && canEdit && !editing && (
                <button className="popover-item" onClick={() => run(onEditText)}>
                  <Edit3 size={14} />
                  {isEn ? 'Edit as New Version' : '编辑为新版本'}
                </button>
              )}
              <button className="popover-item" disabled={editing} onClick={() => run(onBranchFrom)}>
                <GitBranch size={14} />
                {isEn ? 'Branch from Version' : '从此版本分叉'}
              </button>
              <button className="popover-item" disabled={editing} onClick={() => run(onEditMeta)}>
                <SlidersHorizontal size={14} />
                {isEn ? 'Edit Version Info' : '编辑版本信息'}
              </button>
              {docActions && (
                <button className="popover-item" onClick={() => run(docActions.onToggleVersionLock)}>
                  <LockKeyhole size={14} />
                  {locked
                    ? isEn
                      ? 'Unlock Official Version'
                      : '解除版本锁定'
                    : isEn
                      ? `Lock ${version.version_label} as Official`
                      : `锁定 ${version.version_label} 为正式版`}
                </button>
              )}
              {attached
                ? desktop && (
                    <button className="popover-item danger" onClick={() => run(removePdf)}>
                      <Trash2 size={14} />
                      {isEn ? `Remove Attached PDF (${version.version_label})` : `移除 ${version.version_label} 附属 PDF`}
                    </button>
                  )
                : (
                    <button className="popover-item danger" disabled={editing} onClick={() => run(onDeleteVersion)}>
                      <Trash2 size={14} />
                      {isEn ? `Delete Version ${version.version_label}` : `删除版本 ${version.version_label}`}
                    </button>
                  )}
            </div>
          )}
        </div>

        {!showRightRail && onOpenRightRail && (
          <button
            className="btn-icon"
            title={isEn ? 'Show versions & outline' : '展开版本与目录栏'}
            onClick={onOpenRightRail}
          >
            <PanelRightOpen size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
