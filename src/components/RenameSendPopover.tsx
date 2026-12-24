import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, GripVertical, Plus, Send, X } from 'lucide-react';
import type { SendNameTemplate, VersionItem } from '../types';
import { api, isElectronApp } from '../api';
import {
  applySendNameTemplate,
  buildDefaultSendBaseName,
  finalizeExportFileName,
  normalizeExtension,
  SEND_TEMPLATE_PLACEHOLDERS,
} from '../../shared/sendName';

interface RenameSendPopoverProps {
  open: boolean;
  version: VersionItem;
  docTitle: string;
  initialFormat: 'source' | 'pdf';
  templates: SendNameTemplate[];
  onUpdateTemplates: (next: SendNameTemplate[]) => Promise<void> | void;
  onDragOutVersion?: (verId: string, customFileName?: string) => void;
  onDragOutVersionPdf?: (verId: string, customFileName?: string) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const RenameSendPopover: React.FC<RenameSendPopoverProps> = ({
  open,
  version,
  docTitle,
  initialFormat,
  templates,
  onUpdateTemplates,
  onDragOutVersion,
  onDragOutVersionPdf,
  onClose,
  onToast,
}) => {
  const hasPdf = Boolean(version.pdf_blob_hash);
  const [format, setFormat] = useState<'source' | 'pdf'>(initialFormat === 'pdf' && hasPdf ? 'pdf' : 'source');
  const [baseName, setBaseName] = useState('');
  const [creatingTpl, setCreatingTpl] = useState(false);
  const [newTplLabel, setNewTplLabel] = useState('');
  const [newTplPattern, setNewTplPattern] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const patternInputRef = useRef<HTMLInputElement | null>(null);
  const desktop = isElectronApp();

  const ctx = useMemo(
    () => ({
      title: docTitle || '未命名文档',
      fileName: version.file_name,
      versionLabel: version.version_label || 'v1',
      aiModel: version.ai_model || 'AI',
    }),
    [docTitle, version.file_name, version.version_label, version.ai_model]
  );

  const lockedExt = format === 'pdf' ? '.pdf' : normalizeExtension(version.file_ext, '.md');

  useEffect(() => {
    if (!open) return;
    const nextFmt: 'source' | 'pdf' = initialFormat === 'pdf' && hasPdf ? 'pdf' : 'source';
    setFormat(nextFmt);
    setBaseName(buildDefaultSendBaseName(ctx, nextFmt));
    setCreatingTpl(false);
    setNewTplLabel('');
    setNewTplPattern('');
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [open, initialFormat, hasPdf, ctx]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const finalFileName = finalizeExportFileName(baseName, lockedExt, ctx.title);

  const handleApplyTemplate = (tpl: SendNameTemplate) => {
    const nextBase = applySendNameTemplate(tpl.pattern, ctx);
    setBaseName(nextBase);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(nextBase.length, nextBase.length);
    });
  };

  const handleDeleteTemplate = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const next = templates.filter((t) => t.id !== id);
    await onUpdateTemplates(next);
  };

  const handleSaveNewTemplate = async () => {
    const label = newTplLabel.trim();
    const pattern = newTplPattern.trim();
    if (!label || !pattern) {
      onToast('请填写模板名称和命名规则');
      return;
    }
    const created: SendNameTemplate = {
      id: `tpl_${Date.now().toString(36)}`,
      label: label.slice(0, 24),
      pattern: pattern.slice(0, 120),
    };
    await onUpdateTemplates([...templates, created]);
    setBaseName(applySendNameTemplate(created.pattern, ctx));
    setCreatingTpl(false);
    setNewTplLabel('');
    setNewTplPattern('');
    onToast(`已保存快捷模板「${created.label}」`);
  };

  const insertToken = (token: string) => {
    const el = patternInputRef.current;
    const start = el?.selectionStart ?? newTplPattern.length;
    const end = el?.selectionEnd ?? newTplPattern.length;
    const next = `${newTplPattern.slice(0, start)}${token}${newTplPattern.slice(end)}`;
    if (next.length > 120) {
      onToast('文件名模板最多 120 个字符');
      return;
    }
    setNewTplPattern(next);
    if (el) {
      window.requestAnimationFrame(() => {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
    }
  };

  const handlePrimarySend = async () => {
    setSubmitting(true);
    try {
      if (desktop) {
        const res =
          format === 'pdf'
            ? await api.copyVersionPdfToClipboard(version.id, finalFileName)
            : await api.copyVersionFileToClipboard(version.id, finalFileName);
        onToast(`已复制「${res.fileName}」，切到微信按 Ctrl+V 直接发送`);
        onClose();
      } else {
        const ok =
          format === 'pdf'
            ? await api.downloadVersionPdf(version.id, finalFileName)
            : await api.downloadVersion(version.id, finalFileName);
        if (ok) {
          onToast(`已按「${finalFileName}」下载副本（原文件未改动）`);
          onClose();
        }
      }
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveAs = async () => {
    try {
      const ok =
        format === 'pdf'
          ? await api.downloadVersionPdf(version.id, finalFileName)
          : await api.downloadVersion(version.id, finalFileName);
      if (ok) {
        onToast(`已按「${finalFileName}」另存副本`);
        onClose();
      }
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : '另存失败');
    }
  };

  const effectiveNewPattern = newTplPattern.trim().slice(0, 120);
  const newTplPreview = effectiveNewPattern
    ? finalizeExportFileName(applySendNameTemplate(effectiveNewPattern, ctx), lockedExt, ctx.title)
    : '';

  return (
    <div
      className="rename-send-popover"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="rename-send-head">
        <div className="rename-send-title-group">
          <span className="rename-send-title">改名发送</span>
          <span className="rename-send-sub">不改本地原文件</span>
        </div>
        {hasPdf ? (
          <div className="segmented-mini">
            <button
              type="button"
              className={format === 'source' ? 'active' : ''}
              onClick={() => {
                setFormat('source');
                setBaseName(buildDefaultSendBaseName(ctx, 'source'));
              }}
            >
              {version.file_ext || '.md'}
            </button>
            <button
              type="button"
              className={format === 'pdf' ? 'active' : ''}
              onClick={() => {
                setFormat('pdf');
                setBaseName(buildDefaultSendBaseName(ctx, 'pdf'));
              }}
            >
              PDF
            </button>
          </div>
        ) : (
          <button type="button" className="tiny-icon-btn" onClick={onClose} title="关闭">
            <X size={13} />
          </button>
        )}
      </div>

      <div className="rename-input-box">
        <input
          ref={inputRef}
          className="rename-input"
          value={baseName}
          onChange={(e) => setBaseName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !creatingTpl) {
              e.preventDefault();
              handlePrimarySend();
            }
          }}
          placeholder="输入发送时的文件名..."
        />
        <span className="rename-ext-lock" title="扩展名已锁定，防止误删">
          {lockedExt}
        </span>
      </div>

      <div className="rename-template-section">
        <div className="rename-template-head">
          <span>快捷模板</span>
          <button
            type="button"
            className="rename-add-tpl-btn"
            onClick={() => {
              setCreatingTpl((v) => !v);
              window.requestAnimationFrame(() => {
                if (!creatingTpl) patternInputRef.current?.focus();
              });
            }}
          >
            <Plus size={11.5} />
            <span>{creatingTpl ? '收起' : '新建模板'}</span>
          </button>
        </div>

        {templates.length > 0 && (
          <div className="rename-template-chips">
            {templates.map((tpl) => {
              const sample = finalizeExportFileName(
                applySendNameTemplate(tpl.pattern, ctx),
                lockedExt,
                ctx.title
              );
              return (
                <div
                  key={tpl.id}
                  className="rename-tpl-chip"
                  role="button"
                  tabIndex={0}
                  title={`点击套用：${sample}`}
                  onClick={() => handleApplyTemplate(tpl)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleApplyTemplate(tpl);
                    }
                  }}
                >
                  <span>{tpl.label}</span>
                  <button
                    type="button"
                    className="rename-tpl-del"
                    title="移除此模板"
                    onClick={(e) => handleDeleteTemplate(e, tpl.id)}
                  >
                    <X size={10.5} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {creatingTpl && (
          <div className="rename-tpl-creator">
            <div className="rename-tpl-creator-row">
              <input
                className="input rename-tpl-name-input"
                maxLength={24}
                placeholder="如：交作业"
                value={newTplLabel}
                onChange={(e) => setNewTplLabel(e.target.value.slice(0, 24))}
              />
              <input
                ref={patternInputRef}
                className="input rename-tpl-pattern-input"
                maxLength={120}
                placeholder="如：学号_姓名_{标题}"
                value={newTplPattern}
                onChange={(e) => setNewTplPattern(e.target.value.slice(0, 120))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveNewTemplate();
                  }
                }}
              />
            </div>
            <div className="rename-tpl-tokens">
              {SEND_TEMPLATE_PLACEHOLDERS.map((p) => (
                <button
                  key={p.token}
                  type="button"
                  className="rename-token-btn"
                  title={p.hint}
                  onClick={() => insertToken(p.token)}
                >
                  {p.token}
                </button>
              ))}
              <button
                type="button"
                className="btn-solid rename-tpl-save-btn"
                onClick={handleSaveNewTemplate}
              >
                保存
              </button>
            </div>
            {newTplPreview && (
              <div className="rename-tpl-preview" title={newTplPreview}>
                预览：{newTplPreview}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="rename-send-actions">
        <button
          type="button"
          className="btn-solid rename-primary-btn"
          disabled={submitting}
          onClick={handlePrimarySend}
        >
          {desktop ? <Copy size={13} /> : <Send size={13} />}
          <span>{desktop ? '改名并复制 (Ctrl+V)' : '按新文件名下载'}</span>
        </button>

        {desktop && (
          <div
            className="rename-drag-btn"
            draggable
            onDragStart={(e) => {
              e.preventDefault();
              if (format === 'pdf') {
                onDragOutVersionPdf?.(version.id, finalFileName);
              } else {
                onDragOutVersion?.(version.id, finalFileName);
              }
            }}
            title={`按住拖出「${finalFileName}」到微信 / 网页作业框`}
          >
            <GripVertical size={12} style={{ opacity: 0.6 }} />
            <span>拖出</span>
          </div>
        )}

        {desktop && (
          <button
            type="button"
            className="btn-icon"
            style={{ width: 30, height: 30, flexShrink: 0 }}
            onClick={handleSaveAs}
            title={`以「${finalFileName}」另存副本`}
          >
            <Download size={14} />
          </button>
        )}
      </div>
    </div>
  );
};
