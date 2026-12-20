import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Check,
  Download,
  FileDown,
  Files,
  GitBranch,
  Edit3,
  Trash2,
  Code2,
  Eye,
  SlidersHorizontal,
  X,
  Save,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Send,
} from 'lucide-react';
import type { SendNameTemplate, VersionItem } from '../types';
import { api, getRawVersionUrl, getVersionPdfUrl, isElectronApp } from '../api';
import { renderMarkdownWithMath, renderRichHtmlWithMath } from '../mathRender';
import { RenameSendPopover } from './RenameSendPopover';
import {
  formatBytes,
  getModelColor,
  isDocxExt,
  isImageExt,
  isMarkdownExt,
  isPdfExt,
  PRESET_MODELS,
} from '../utils';

interface PreviewPaneProps {
  version: VersionItem;
  docTitle?: string;
  parentVersion: VersionItem | null;
  previewFormat?: 'source' | 'pdf';
  onChangePreviewFormat?: (fmt: 'source' | 'pdf') => void;
  sendTemplates?: SendNameTemplate[];
  onUpdateSendTemplates?: (next: SendNameTemplate[]) => Promise<void> | void;
  onBranchFrom: () => void;
  onDragOutVersion?: (verId: string, customFileName?: string) => void;
  onDragOutVersionPdf?: (verId: string, customFileName?: string) => void;
  onVersionPdfChanged?: (updated: VersionItem) => void;
  onSaveNewVersionFromEdit: (payload: {
    contentText: string;
    aiModel: string;
    note: string;
    setAsCurrent: boolean;
  }) => Promise<void>;
  onUpdateMeta: (patch: { ai_model: string; prompt: string; note: string; version_label: string }) => Promise<void>;
  onDeleteVersion: () => void;
  onToast: (msg: string) => void;
}

export const PreviewPane: React.FC<PreviewPaneProps> = ({
  version,
  docTitle,
  parentVersion,
  previewFormat = 'source',
  onChangePreviewFormat,
  sendTemplates = [],
  onUpdateSendTemplates,
  onBranchFrom,
  onDragOutVersion,
  onDragOutVersionPdf,
  onVersionPdfChanged,
  onSaveNewVersionFromEdit,
  onUpdateMeta,
  onDeleteVersion,
  onToast,
}) => {
  const [rawMode, setRawMode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedFile, setCopiedFile] = useState(false);
  const [renameSendOpen, setRenameSendOpen] = useState(false);
  const [editingContent, setEditingContent] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [draftModel, setDraftModel] = useState('本地/手动');
  const [draftNote, setDraftNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [editingMeta, setEditingMeta] = useState(false);
  const [metaModel, setMetaModel] = useState('');
  const [metaLabel, setMetaLabel] = useState('');
  const [metaNote, setMetaNote] = useState('');
  const [metaPrompt, setMetaPrompt] = useState('');
  const [liveTracking, setLiveTracking] = useState(false);
  const [contextExpanded, setContextExpanded] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    setEditingContent(false);
    setEditingMeta(false);
    setRawMode(false);
    setLiveTracking(false);
    setContextExpanded(false);
    setExportingPdf(false);
    setRenameSendOpen(false);
  }, [version.id]);

  useEffect(() => {
    if (!renameSendOpen) return;
    const handleOutside = () => setRenameSendOpen(false);
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [renameSendOpen]);

  const extLower = (version.file_ext || '').toLowerCase();
  const openBtnLabel =
    extLower === '.docx' || extLower === '.doc'
      ? '用 Word 打开'
      : extLower === '.xlsx' || extLower === '.xls'
        ? '用表格打开'
        : extLower === '.pptx' || extLower === '.ppt'
          ? '用演示打开'
          : extLower === '.pdf'
            ? '用 PDF 打开'
            : '直接打开';

  const isImg = isImageExt(version.file_ext);
  const isPdf = isPdfExt(version.file_ext);
  const isDocx = isDocxExt(version.file_ext);
  const isMd = isMarkdownExt(version.file_ext) || (!version.is_binary && !version.file_ext);
  const hasRichHtml = Boolean(version.rendered_html);
  const hasAttachedPdf = Boolean(version.pdf_blob_hash) && !isPdf;
  const viewingAttachedPdf = hasAttachedPdf && previewFormat === 'pdf';
  const canEditText = !isImg && !isPdf && !isDocx && !version.is_binary;

  const renderedHtml = useMemo(() => {
    if (hasRichHtml && version.rendered_html) {
      return renderRichHtmlWithMath(version.rendered_html);
    }
    if (isMd && version.content_text) {
      return renderMarkdownWithMath(version.content_text);
    }
    return '';
  }, [hasRichHtml, isMd, version.rendered_html, version.content_text]);

  const handleCopy = async () => {
    if (!version.content_text) return;
    try {
      await navigator.clipboard.writeText(version.content_text);
      setCopied(true);
      onToast('已复制正文内容');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      onToast('复制失败，请手动选择文本');
    }
  };

  const handleCopyFile = async () => {
    try {
      const res = await api.copyVersionFileToClipboard(version.id);
      setCopiedFile(true);
      onToast(`已复制文件 ${res.fileName}，切到微信 / 桌面 / 文件夹按 Ctrl+V 即可直接发送`);
      setTimeout(() => setCopiedFile(false), 1600);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : '复制文件失败');
    }
  };

  const startInlineEdit = () => {
    setDraftText(version.content_text || '');
    setDraftModel('本地/手动');
    setDraftNote(`基于 ${version.version_label} 手动修订`);
    setEditingContent(true);
    setEditingMeta(false);
  };

  const submitInlineEdit = async () => {
    setSavingEdit(true);
    try {
      await onSaveNewVersionFromEdit({
        contentText: draftText,
        aiModel: draftModel,
        note: draftNote,
        setAsCurrent: true,
      });
      setEditingContent(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const startEditMeta = () => {
    setMetaModel(version.ai_model || '');
    setMetaLabel(version.version_label || '');
    setMetaNote(version.note || '');
    setMetaPrompt(version.prompt || '');
    setEditingMeta(true);
    setEditingContent(false);
  };

  const submitMeta = async () => {
    await onUpdateMeta({
      ai_model: metaModel,
      version_label: metaLabel,
      note: metaNote,
      prompt: metaPrompt,
    });
    setEditingMeta(false);
  };

  return (
    <div className="preview-stage">
      <div className="version-meta-bar">
        <div className="version-meta-left">
          {parentVersion && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <GitBranch size={11.5} />
              源自 {parentVersion.version_label}
            </span>
          )}

          {hasAttachedPdf ? (
            <div className="format-switch-group">
              <button
                type="button"
                className={`format-switch-btn ${!viewingAttachedPdf ? 'active' : ''}`}
                draggable={isElectronApp()}
                onDragStart={(e) => {
                  if (!isElectronApp() || !onDragOutVersion) return;
                  e.preventDefault();
                  onDragOutVersion(version.id);
                }}
                onClick={() => onChangePreviewFormat?.('source')}
                title={
                  isElectronApp()
                    ? `单击查看原文件 · 按住拖出 ${version.file_name || '原文件'}`
                    : '查看原文件'
                }
              >
                {isElectronApp() && <GripVertical size={10.5} style={{ opacity: 0.5 }} />}
                {version.file_ext || '.md'} · {formatBytes(version.file_size)}
              </button>
              <button
                type="button"
                className={`format-switch-btn ${viewingAttachedPdf ? 'active' : ''}`}
                draggable={isElectronApp()}
                onDragStart={(e) => {
                  if (!isElectronApp() || !onDragOutVersionPdf) return;
                  e.preventDefault();
                  onDragOutVersionPdf(version.id);
                }}
                onClick={() => onChangePreviewFormat?.('pdf')}
                title={
                  isElectronApp()
                    ? '单击核对 PDF 分页 · 按住直接拖进微信/打印店/网页'
                    : '预览已生成的 PDF'
                }
              >
                {isElectronApp() && <GripVertical size={10.5} style={{ opacity: 0.5 }} />}
                PDF · {formatBytes(version.pdf_size || 0)}
              </button>
            </div>
          ) : (
            <span
              className={isElectronApp() ? 'drag-file-chip' : undefined}
              draggable={isElectronApp()}
              onDragStart={(e) => {
                if (!isElectronApp() || !onDragOutVersion) return;
                e.preventDefault();
                onDragOutVersion(version.id);
              }}
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 11.5,
                color: 'var(--text-muted)',
              }}
              title={
                isElectronApp()
                  ? `按住直接将 ${version.file_name || '此文件'} 拖到微信 / 邮箱 / 网页提交框`
                  : version.file_name || undefined
              }
            >
              {isElectronApp() && <GripVertical size={11} style={{ opacity: 0.55 }} />}
              {version.file_ext || '.md'} · {formatBytes(version.file_size)}
            </span>
          )}
        </div>

        <div className="version-meta-right">
          {viewingAttachedPdf ? (
            <>
              {isElectronApp() && (
                <>
                  <button
                    className="btn-outline"
                    style={{ height: 27, padding: '0 9px', fontSize: 12, marginRight: 2 }}
                    onClick={async () => {
                      try {
                        await api.copyVersionPdfToClipboard(version.id);
                        onToast('已复制 PDF 文件，切到微信按 Ctrl+V 即可直接发送');
                      } catch (err: unknown) {
                        onToast(err instanceof Error ? err.message : '复制 PDF 失败');
                      }
                    }}
                    title="复制 PDF 文件到系统剪贴板，切微信按 Ctrl+V 直接发送（零桌面中转）"
                  >
                    <Copy size={12.5} />
                    复制 PDF
                  </button>
                  <div className="popover-wrap" onMouseDown={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`btn-outline ${renameSendOpen ? 'active' : ''}`}
                      style={{ height: 27, padding: '0 9px', fontSize: 12, marginRight: 2 }}
                      onClick={() => setRenameSendOpen((v) => !v)}
                      title="改名发送 PDF（不改本地原文件，支持快捷命名模板）"
                    >
                      <Send size={12} />
                      改名发
                    </button>
                    <RenameSendPopover
                      open={renameSendOpen}
                      version={version}
                      docTitle={docTitle || ''}
                      initialFormat="pdf"
                      templates={sendTemplates}
                      onUpdateTemplates={(next) => onUpdateSendTemplates?.(next)}
                      onDragOutVersion={onDragOutVersion}
                      onDragOutVersionPdf={onDragOutVersionPdf}
                      onClose={() => setRenameSendOpen(false)}
                      onToast={onToast}
                    />
                  </div>
                  <button
                    className="btn-outline"
                    style={{ height: 27, padding: '0 9px', fontSize: 12, marginRight: 2 }}
                    onClick={async () => {
                      try {
                        await api.openVersionPdfExternally(version.id);
                      } catch (err: unknown) {
                        onToast(err instanceof Error ? err.message : '打开 PDF 失败');
                      }
                    }}
                    title="用系统默认 PDF 软件打开（可直接 Ctrl+P 打印）"
                  >
                    <ExternalLink size={12.5} />
                    打开打印
                  </button>
                </>
              )}

              <button
                className="btn-icon"
                onClick={async () => {
                  const ok = await api.downloadVersionPdf(version.id);
                  if (ok) onToast('已另存 PDF 文件');
                }}
                title="另存 PDF 副本到指定文件夹"
              >
                <Download size={14} />
              </button>

              {isElectronApp() && (
                <button
                  className="btn-icon danger"
                  onClick={async () => {
                    if (!window.confirm(`移除 ${version.version_label} 附属的 PDF 文件？（原文件不受影响）`)) {
                      return;
                    }
                    try {
                      const updated = await api.removeVersionPdf(version.id);
                      onChangePreviewFormat?.('source');
                      onVersionPdfChanged?.(updated);
                      onToast('已移除该版本的 PDF 附属件');
                    } catch (err: unknown) {
                      onToast(err instanceof Error ? err.message : '移除 PDF 失败');
                    }
                  }}
                  title="仅移除此版本的 PDF 附属件（保留原文件）"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </>
          ) : (
            <>
              {(isMd || hasRichHtml) && !editingContent && (
                <button
                  className={`btn-icon ${rawMode ? 'active' : ''}`}
                  onClick={() => setRawMode((v) => !v)}
                  title={rawMode ? '切换渲染预览' : '查看源码 / 纯文本'}
                >
                  {rawMode ? <Eye size={14} /> : <Code2 size={14} />}
                </button>
              )}

              {canEditText && !editingContent && (
                <button className="btn-icon" onClick={startInlineEdit} title="基于此版本直接编辑并存为新版">
                  <Edit3 size={14} />
                </button>
              )}

              <button className="btn-icon" onClick={onBranchFrom} title={`从 ${version.version_label} 分叉新建版本`}>
                <GitBranch size={14} />
              </button>

              <button
                className={`btn-icon ${editingMeta ? 'active' : ''}`}
                onClick={() => (editingMeta ? setEditingMeta(false) : startEditMeta())}
                title="编辑该版本的模型/备注/提示词"
              >
                <SlidersHorizontal size={14} />
              </button>

              {isElectronApp() && !isPdf && !isImg && !hasAttachedPdf && (
                <button
                  className="btn-outline"
                  style={{ height: 27, padding: '0 9px', fontSize: 12, marginRight: 2 }}
                  disabled={exportingPdf}
                  onClick={async () => {
                    setExportingPdf(true);
                    try {
                      const res = await api.generateVersionPdf(version.id, renderedHtml || undefined);
                      onVersionPdfChanged?.(res.version);
                      onChangePreviewFormat?.('pdf');
                      onToast(`已生成 PDF（${res.engineLabel}），可直接拖出或复制发微信`);
                    } catch (err: unknown) {
                      onToast(err instanceof Error ? err.message : '生成 PDF 失败');
                    } finally {
                      setExportingPdf(false);
                    }
                  }}
                  title="静默转为原排版 PDF 并保存在当前版本（不落桌面，可直接拖出或复制发送）"
                >
                  <FileDown size={12.5} />
                  {exportingPdf ? '生成中...' : '生成 PDF'}
                </button>
              )}

              {isElectronApp() && (
                <button
                  className="btn-outline"
                  style={{ height: 27, padding: '0 9px', fontSize: 12, marginRight: 2 }}
                  onClick={async () => {
                    try {
                      await api.openVersionExternally(version.id, true);
                      setLiveTracking(true);
                      onToast('已用本地程序打开，保存 (Ctrl+S) 后将自动存为新版本');
                    } catch (err: unknown) {
                      onToast(err instanceof Error ? err.message : '打开失败');
                    }
                  }}
                  title="直接用电脑默认软件打开原文件，改完 Ctrl+S 保存自动沉淀为新版本"
                >
                  <ExternalLink size={12.5} />
                  {openBtnLabel}
                </button>
              )}

              {isElectronApp() && (
                <button
                  className="btn-icon"
                  onClick={handleCopyFile}
                  title="复制原文件（切到微信 / 桌面 / 文件夹按 Ctrl+V 直接发送，无需拖拽）"
                >
                  {copiedFile ? <Check size={14} style={{ color: '#10b981' }} /> : <Files size={14} />}
                </button>
              )}

              <div className="popover-wrap" onMouseDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`btn-icon ${renameSendOpen ? 'active' : ''}`}
                  onClick={() => setRenameSendOpen((v) => !v)}
                  title="改名发送（不改本地原文件，支持快捷命名模板与 Ctrl+V / 拖出）"
                >
                  <Send size={13.5} />
                </button>
                <RenameSendPopover
                  open={renameSendOpen}
                  version={version}
                  docTitle={docTitle || ''}
                  initialFormat="source"
                  templates={sendTemplates}
                  onUpdateTemplates={(next) => onUpdateSendTemplates?.(next)}
                  onDragOutVersion={onDragOutVersion}
                  onDragOutVersionPdf={onDragOutVersionPdf}
                  onClose={() => setRenameSendOpen(false)}
                  onToast={onToast}
                />
              </div>

              {version.content_text && (
                <button className="btn-icon" onClick={handleCopy} title="复制正文">
                  {copied ? <Check size={14} style={{ color: '#10b981' }} /> : <Copy size={14} />}
                </button>
              )}

              <button
                className="btn-icon"
                onClick={async () => {
                  const ok = await api.downloadVersion(version.id);
                  if (ok) onToast('已保存原文件');
                }}
                title="另存为该版本原文件"
              >
                <Download size={14} />
              </button>

              <button className="btn-icon danger" onClick={onDeleteVersion} title="删除此版本">
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="preview-scroll">
        <div className="preview-inner">
          {liveTracking && (
            <div
              className="context-card"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 12px',
                marginBottom: 14,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
                <span className="pulse-dot on" />
                已在本地程序打开此版本，按 <code>Ctrl + S</code> 保存后墨序将自动生成下一版本
              </span>
            </div>
          )}
          {editingMeta && (
            <div className="context-card" style={{ marginBottom: 20, gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>编辑版本记录信息</strong>
                <button className="btn-icon" style={{ width: 24, height: 24 }} onClick={() => setEditingMeta(false)}>
                  <X size={13} />
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 8 }}>
                <input
                  className="input"
                  value={metaModel}
                  onChange={(e) => setMetaModel(e.target.value)}
                  placeholder="来源 AI（如 Claude / Gemini / ChatGPT）"
                />
                <input
                  className="input"
                  value={metaLabel}
                  onChange={(e) => setMetaLabel(e.target.value)}
                  placeholder="版本号 (v2)"
                />
              </div>
              <input
                className="input"
                value={metaNote}
                onChange={(e) => setMetaNote(e.target.value)}
                placeholder="一句话版本说明"
              />
              <textarea
                className="textarea"
                rows={2}
                value={metaPrompt}
                onChange={(e) => setMetaPrompt(e.target.value)}
                placeholder="生成该版本时使用的 Prompt（可选）"
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button className="btn-ghost" onClick={() => setEditingMeta(false)}>
                  取消
                </button>
                <button className="btn-solid" onClick={submitMeta}>
                  <Save size={13} />
                  保存修改
                </button>
              </div>
            </div>
          )}

          {!editingMeta && !viewingAttachedPdf && (version.note || version.prompt) && (
            <div className="context-strip">
              <button
                type="button"
                className="context-strip-toggle"
                onClick={() => setContextExpanded((v) => !v)}
              >
                <span className="context-strip-summary">
                  {version.note ? (
                    <>
                      <strong style={{ color: 'var(--text-primary)', fontWeight: 500 }}>说明</strong>
                      {' · '}
                      {version.note}
                    </>
                  ) : (
                    <>
                      <strong style={{ color: 'var(--text-primary)', fontWeight: 500 }}>Prompt</strong>
                      {' · '}
                      {version.prompt}
                    </>
                  )}
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    fontSize: 11.5,
                    color: 'var(--text-muted)',
                    flexShrink: 0,
                  }}
                >
                  {contextExpanded ? '收起' : version.prompt && version.note ? '查看 Prompt' : '展开'}
                  {contextExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </span>
              </button>

              {contextExpanded && (
                <div className="context-strip-body">
                  {version.note && (
                    <div className="context-row">
                      <span className="context-label">说明</span>
                      <span style={{ color: 'var(--text-primary)' }}>{version.note}</span>
                    </div>
                  )}
                  {version.prompt && (
                    <div className="context-row">
                      <span className="context-label">Prompt</span>
                      <span style={{ whiteSpace: 'pre-wrap' }}>{version.prompt}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {editingContent ? (
            <div className="inline-editor">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div className="chip-group">
                  {PRESET_MODELS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`chip-btn ${draftModel === m ? 'active' : ''}`}
                      onClick={() => setDraftModel(m)}
                    >
                      <span className="model-dot" style={{ background: getModelColor(m) }} />
                      {m}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn-ghost" onClick={() => setEditingContent(false)}>
                    取消
                  </button>
                  <button className="btn-solid" disabled={savingEdit} onClick={submitInlineEdit}>
                    <Save size={13} />
                    {savingEdit ? '保存中...' : '存为新版本'}
                  </button>
                </div>
              </div>

              <input
                className="input"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="本次修改的一句话说明..."
              />

              <textarea
                className="editor-textarea"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                autoFocus
              />
            </div>
          ) : viewingAttachedPdf ? (
            <iframe
              className="pdf-frame"
              src={getVersionPdfUrl(version.id)}
              title={`${version.file_name || version.version_label} (PDF)`}
            />
          ) : isImg ? (
            <div className="image-stage">
              <img src={getRawVersionUrl(version.id)} alt={version.file_name} />
              <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>
                {version.file_name} · {formatBytes(version.file_size)}
              </div>
            </div>
          ) : isPdf ? (
            <iframe
              className="pdf-frame"
              src={getRawVersionUrl(version.id)}
              title={version.file_name}
            />
          ) : (isMd || hasRichHtml) && !rawMode && renderedHtml ? (
            <article
              className="prose-content"
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          ) : version.content_text ? (
            <pre className="raw-text-box">{version.content_text}</pre>
          ) : (
            <div className="empty-state" style={{ padding: '64px 20px' }}>
              <div className="empty-title">该文件暂不支持直接在线预览正文</div>
              <div className="empty-desc">原始文件已完整归档在本地快照库中，可随时打开或另存为。</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                {isElectronApp() && (
                  <button
                    className="btn-solid"
                    onClick={async () => {
                      await api.openVersionExternally(version.id, true);
                      onToast('已用本地程序打开，保存后自动记录新版本');
                    }}
                  >
                    <ExternalLink size={14} />
                    用本地程序打开
                  </button>
                )}
                <button
                  className="btn-outline"
                  onClick={async () => {
                    const ok = await api.downloadVersion(version.id);
                    if (ok) onToast('已另存原文件');
                  }}
                >
                  <Download size={14} />
                  另存 {version.file_name}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
