import React, { useEffect, useRef, useState } from 'react';
import {
  Check, ChevronDown, Code2, Copy, Download, Edit3, ExternalLink, Eye, FileDown,
  Files, GitBranch, LoaderCircle, Maximize2, Minimize2, MoreHorizontal, Send, SlidersHorizontal, Trash2,
} from 'lucide-react';
import { api, isElectronApp } from '../api';
import { formatBytes, isDocxExt, isImageExt, isPdfExt } from '../utils';
import { RenameSendPopover } from './RenameSendPopover';
import type { PreviewPaneProps } from './PreviewPane';

type ToolbarProps = Pick<PreviewPaneProps,
  'version' | 'parentVersion' | 'showVersionLabel' | 'locked' | 'docTitle' | 'previewFormat' | 'onChangePreviewFormat' | 'onToast' |
  'focused' | 'onToggleFocus' | 'sendTemplates' | 'onUpdateSendTemplates' |
  'onDragOutVersion' | 'onDragOutVersionPdf' | 'onVersionPdfChanged' | 'onDeleteVersion' | 'onBranchFrom'
> & {
  renderedHtml: string;
  rawMode: boolean;
  editing: boolean;
  onToggleRaw: () => void;
  onEditText: () => void;
  onEditMeta: () => void;
  onTrack: () => void;
};

type Menu = 'send' | 'more' | 'rename';

export function PreviewToolbar({
  version, parentVersion, showVersionLabel, locked, docTitle, previewFormat, onChangePreviewFormat, onToast, focused, onToggleFocus,
  sendTemplates = [], onUpdateSendTemplates, onDragOutVersion, onDragOutVersionPdf,
  onVersionPdfChanged, onDeleteVersion, onBranchFrom, renderedHtml, rawMode, editing,
  onToggleRaw, onEditText, onEditMeta, onTrack,
}: ToolbarProps) {
  const desktop = isElectronApp();
  const ext = version.file_ext?.toLowerCase() || '.md';
  const nativePdf = isPdfExt(ext);
  const hasPdf = Boolean(version.pdf_blob_hash) && !nativePdf;
  const attached = hasPdf && previewFormat === 'pdf';
  const pdf = nativePdf || attached;
  const name = version.file_name || docTitle;
  const versionInfo = [version.version_label, parentVersion && `源自 ${parentVersion.version_label}`,
    version.ai_model, locked && '已锁定'].filter(Boolean).join(' · ');
  const openLabel = pdf ? '打开打印' : ['.docx', '.doc'].includes(ext) ? '用 Word 打开'
    : ['.xlsx', '.xls'].includes(ext) ? '用表格打开' : ['.pptx', '.ppt'].includes(ext) ? '用演示打开' : '直接打开';
  const canEdit = !isImageExt(ext) && !nativePdf && !isDocxExt(ext) && !version.is_binary;
  const [menu, setMenu] = useState<Menu | null>(null);
  const [copied, setCopied] = useState(false);
  const [generating, setGenerating] = useState(false);
  const tools = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; window.clearTimeout(timer.current); };
  }, []);
  useEffect(() => {
    setMenu(null);
    setCopied(false);
  }, [attached]);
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
    const file = attached ? await api.copyVersionPdfToClipboard(version.id)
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
      <div className={hasPdf ? 'format-switch-group' : 'source-only'}>
        <button className={`format-switch-btn ${attached ? '' : 'active'}`}
          aria-pressed={!attached} disabled={editing} draggable={desktop}
          onDragStart={(e) => drag(e, false)}
          onClick={() => onChangePreviewFormat?.('source')}
          title={`${name} · ${versionInfo} · ${formatBytes(version.file_size)}${desktop ? ' · 按住拖出' : ''}`}>
          {hasPdf ? '原文件' : ext.slice(1).toUpperCase()}
        </button>
        {hasPdf && (
          <button className={`format-switch-btn ${attached ? 'active' : ''}`}
            aria-pressed={attached} disabled={editing} draggable={desktop}
            onDragStart={(e) => drag(e, true)}
            onClick={() => onChangePreviewFormat?.('pdf')}
            title={`PDF · ${formatBytes(version.pdf_size || 0)}${desktop ? ' · 按住拖出' : ''}`}>PDF</button>
        )}
      </div>
      {showVersionLabel && (
        <span className="preview-version" title={versionInfo}>
          {version.version_label}{locked && ' · 已锁定'}
        </span>
      )}
      <div ref={tools} className="version-meta-right">
        <button className="btn-icon focus-button" title={focused ? '退出专注阅读 (Esc)' : '专注阅读'}
          aria-pressed={focused} onClick={() => { setMenu(null); onToggleFocus(); }}>
          {focused ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
        {desktop && (
          <button className="btn-outline external-open" title={openLabel} onClick={() => run(open)}>
            <ExternalLink size={14} /><span>{openLabel}</span>
          </button>
        )}
        <div className="popover-wrap split-copy">
          <button className="btn-outline split-primary" draggable={desktop} onDragStart={(e) => drag(e, attached)}
            title={desktop ? '复制当前文件，也可直接拖出' : '下载当前文件'}
            onClick={() => run(desktop ? copy : save)}>
            {generating ? <LoaderCircle className="generating" size={14} /> : copied ? <Check className="copy-ok" size={15} /> :
              desktop ? <Files size={14} /> : <Download size={14} />}
            {desktop ? (copied ? '已复制' : pdf ? '复制 PDF' : '复制文件') : pdf ? '下载 PDF' : '下载文件'}
          </button>
          <button className="btn-outline split-toggle" title="发送与导出" aria-label="发送与导出" aria-expanded={menu === 'send' || menu === 'rename'}
            onClick={() => setMenu(menu === 'send' || menu === 'rename' ? null : 'send')}><ChevronDown size={13} /></button>
          {menu === 'send' && (
            <div className="popover-menu">
              <button className="popover-item" onClick={() => setMenu('rename')}><Send size={14} />改名发送</button>
              {!attached && version.content_text && (
                <button className="popover-item" onClick={() => run(async () => {
                  await navigator.clipboard.writeText(version.content_text);
                  onToast('已复制正文');
                })}><Copy size={14} />复制正文</button>
              )}
              {desktop && <button className="popover-item" onClick={() => run(save)}><Download size={14} />另存为…</button>}
              {desktop && !pdf && !hasPdf && !isImageExt(ext) && (
                <button className="popover-item" disabled={generating || editing} onClick={() => run(generate)}>
                  <FileDown size={14} />{generating ? '正在生成…' : '生成 PDF'}
                </button>
              )}
            </div>
          )}
          <RenameSendPopover open={menu === 'rename'} version={version} docTitle={docTitle || ''}
            initialFormat={attached ? 'pdf' : 'source'} templates={sendTemplates}
            onUpdateTemplates={(next) => onUpdateSendTemplates?.(next)} onDragOutVersion={onDragOutVersion}
            onDragOutVersionPdf={onDragOutVersionPdf} onClose={() => setMenu(null)} onToast={onToast} />
        </div>
        <div className="popover-wrap">
          <button className="btn-icon version-more" title="版本操作" aria-expanded={menu === 'more'}
            onClick={() => setMenu(menu === 'more' ? null : 'more')}><MoreHorizontal size={17} /></button>
          {menu === 'more' && (
            <div className="popover-menu">
              {!attached && renderedHtml && !editing && (
                <button className="popover-item" onClick={() => run(onToggleRaw)}>
                  {rawMode ? <Eye size={14} /> : <Code2 size={14} />}{rawMode ? '渲染预览' : '查看纯文本'}
                </button>
              )}
              {!attached && canEdit && !editing &&
                <button className="popover-item" onClick={() => run(onEditText)}><Edit3 size={14} />编辑为新版本</button>}
              <button className="popover-item" disabled={editing} onClick={() => run(onBranchFrom)}><GitBranch size={14} />从此版本分叉</button>
              <button className="popover-item" disabled={editing} onClick={() => run(onEditMeta)}>
                <SlidersHorizontal size={14} />编辑版本信息</button>
              <div className="popover-divider" />
              {attached ? desktop && (
                <button className="popover-item danger" onClick={() => run(removePdf)}><Trash2 size={14} />移除附属 PDF</button>
              ) : (
                <button className="popover-item danger" disabled={editing} onClick={() => run(onDeleteVersion)}><Trash2 size={14} />删除此版本</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
