import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, X, Save, ExternalLink, ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';
import { PreviewToolbar } from './PreviewToolbar';
import { ReadingFooter } from './ReadingFooter';
import type { AppLocale, SendNameTemplate, VersionItem } from '../types';
import { api, getRawVersionUrl, getVersionPdfUrl, isElectronApp } from '../api';
import { renderMarkdownWithMath, renderRichHtmlWithMath } from '../mathRender';
import {
  formatBytes,
  getModelColor,
  isImageExt,
  isMarkdownExt,
  isPdfExt,
  PRESET_MODELS,
} from '../utils';

export interface PreviewPaneProps {
  locale?: AppLocale;
  focused: boolean;
  onToggleFocus: () => void;
  version: VersionItem;
  docTitle?: string;
  parentVersion: VersionItem | null;
  showVersionLabel: boolean;
  locked: boolean;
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

export function PreviewPane(props: PreviewPaneProps) {
  const { version, previewFormat, onSaveNewVersionFromEdit, onUpdateMeta, onToast } = props;
  const viewport = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  const [dimensions, setDimensions] = useState('');
  const [rawMode, setRawMode] = useState(false);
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
  const extLower = (version.file_ext || '').toLowerCase();
  const isImg = isImageExt(version.file_ext);
  const isPdf = isPdfExt(version.file_ext);
  const isMd = isMarkdownExt(version.file_ext) || (!version.is_binary && !version.file_ext);
  const hasRichHtml = Boolean(version.rendered_html);
  const hasAttachedPdf = Boolean(version.pdf_blob_hash) && !isPdf;
  const viewingAttachedPdf = hasAttachedPdf && previewFormat === 'pdf';
  const readingPdf = viewingAttachedPdf || isPdf;
  const readingText = !readingPdf && !isImg && !editingContent &&
    Boolean(version.content_text || version.rendered_html);

  const renderedHtml = useMemo(() => {
    if (hasRichHtml && version.rendered_html) {
      return renderRichHtmlWithMath(version.rendered_html);
    }
    if (isMd && version.content_text) {
      return renderMarkdownWithMath(version.content_text);
    }
    return '';
  }, [hasRichHtml, isMd, version.rendered_html, version.content_text]);

  useLayoutEffect(() => {
    const pane = viewport.current;
    if (!pane || !readingText || editingMeta) return;
    const key = `moxu:reading:${version.id}:${rawMode ? 'raw' : 'rendered'}`;
    pane.scrollTop = Number(sessionStorage.getItem(key)) || 0;
    return () => {
      sessionStorage.setItem(key, String(pane.scrollTop));
    };
  }, [version.id, readingText, rawMode, editingMeta]);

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
    } catch (error) {
      onToast(error instanceof Error ? error.message : '保存失败');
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
    try {
      await onUpdateMeta({
        ai_model: metaModel, version_label: metaLabel, note: metaNote, prompt: metaPrompt,
      });
      setEditingMeta(false);
    } catch (error) {
      onToast(error instanceof Error ? error.message : '保存失败');
    }
  };

  const editAtTop = (start: () => void) => {
    start();
    requestAnimationFrame(() => viewport.current?.scrollTo(0, 0));
  };

  return (
    <div className="preview-stage">
      <PreviewToolbar {...props} renderedHtml={renderedHtml} rawMode={rawMode}
        editing={editingContent || editingMeta}
        onToggleRaw={() => setRawMode(!rawMode)}
        onEditText={() => editAtTop(startInlineEdit)} onEditMeta={() => editAtTop(startEditMeta)}
        onTrack={() => setLiveTracking(true)} />

      <div className={`preview-scroll ${readingPdf ? 'reading-pdf' : ''}`} ref={viewport}>
        <div className="preview-inner">
          {liveTracking && !readingPdf && (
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

          {!editingMeta && !readingPdf && !props.focused && (version.note || version.prompt) && (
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
              <img src={getRawVersionUrl(version.id)} alt={version.file_name}
                style={{ width: `${zoom}%` }}
                onLoad={({ currentTarget: img }) => setDimensions(`${img.naturalWidth} × ${img.naturalHeight} px`)} />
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
      {readingText && (
        <ReadingFooter locale={props.locale} viewport={viewport} ext={extLower} raw={rawMode} text={version.content_text} html={renderedHtml} />
      )}
      {isImg && !readingPdf && (
        <footer className="reading-footer">
          <div className="image-controls">
            <button className="btn-icon" title="缩小" disabled={zoom <= 25} onClick={() => setZoom(Math.max(25, zoom - 25))}><Minus size={13}/></button>
            <button className="btn-ghost" title="适应宽度" onClick={() => setZoom(100)}>{zoom}%</button>
            <button className="btn-icon" title="放大" disabled={zoom >= 400} onClick={() => setZoom(Math.min(400, zoom + 25))}><Plus size={13}/></button>
          </div>
          <span>{dimensions}</span>
        </footer>
      )}
    </div>
  );
}
