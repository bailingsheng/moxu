import React, { useEffect, useRef, useState } from 'react';
import { CollectionField, useLibrary } from '../library';
import { X, Upload, FileText, GitBranch } from 'lucide-react';
import type { DocumentSummary, VersionItem } from '../types';
import { getModelColor, PRESET_MODELS } from '../utils';

export interface CaptureContext {
  targetDocId?: string | null;
  parentVersion?: VersionItem | null;
  initialFile?: File | null;
  initialText?: string | null;
  sourceHint?: string | null;
}

interface CaptureModalProps {
  open: boolean;
  context: CaptureContext;
  documents: Pick<DocumentSummary,
    'id' | 'title' | 'current_version_label' | 'version_count' | 'version_locked'
  >[];
  existingModels: string[];
  onClose: () => void;
  onHandOffBatchFiles: (files: File[], collectionId: string) => void;
  onSubmitNewDocText: (payload: {
    collectionId?: string;
    title: string;
    category: string;
    aiModel: string;
    prompt: string;
    note: string;
    contentText: string;
  }) => Promise<void>;
  onSubmitNewDocFile: (payload: {
    collectionId?: string;
    file: File;
    title?: string;
    category?: string;
    aiModel?: string;
    prompt?: string;
    note?: string;
  }) => Promise<void>;
  onSubmitAddVersionText: (
    docId: string,
    payload: {
      collectionId?: string;
      parentVersionId: string | null;
      aiModel: string;
      prompt: string;
      note: string;
      contentText: string;
      setAsCurrent: boolean;
    }
  ) => Promise<void>;
  onSubmitAddVersionFile: (
    docId: string,
    payload: {
      collectionId?: string;
      file: File;
      parentVersionId?: string | null;
      aiModel?: string;
      prompt?: string;
      note?: string;
      setAsCurrent?: boolean;
    }
  ) => Promise<void>;
}

export const CaptureModal: React.FC<CaptureModalProps> = ({
  open,
  context,
  documents,
  existingModels,
  onClose,
  onHandOffBatchFiles,
  onSubmitNewDocText,
  onSubmitNewDocFile,
  onSubmitAddVersionText,
  onSubmitAddVersionFile,
}) => {
  const { collection } = useLibrary();
  const [collectionId,setCollectionId] = useState('');
  const [inputMode, setInputMode] = useState<'text' | 'file'>('text');
  const [targetMode, setTargetMode] = useState<'new' | 'append'>('new');
  const [targetDocId, setTargetDocId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('默认');
  const [aiModel, setAiModel] = useState('Gemini');
  const [customModel, setCustomModel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [note, setNote] = useState('');
  const [contentText, setContentText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [setAsCurrent, setSetAsCurrent] = useState(true);
  const [showPrompt, setShowPrompt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const targetLocked = documents.some((d) => d.id === targetDocId && d.version_locked);
  const modelChoices = Array.from(new Set([...PRESET_MODELS, ...existingModels])).slice(0, 8);

  useEffect(() => {
    if (!open) return;
    setCollectionId(collection?.id || '');
    setError('');
    setSubmitting(false);
    setPrompt('');
    setNote(context.sourceHint || '');
    setCustomModel('');
    setSetAsCurrent(true);
    setShowPrompt(false);

    if (context.initialFile) {
      setInputMode('file');
      setFile(context.initialFile);
      setContentText('');
      const base = context.initialFile.name.replace(/\.[^.]+$/, '');
      setTitle(base);
    } else {
      setInputMode('text');
      setFile(null);
      setContentText(context.initialText || '');
      setTitle('');
    }

    if (context.targetDocId) {
      setTargetMode('append');
      setTargetDocId(context.targetDocId);
    } else {
      setTargetMode('new');
      setTargetDocId(documents[0]?.id || '');
    }

    if (context.parentVersion) {
      setNote(`基于 ${context.parentVersion.version_label} 分叉生成`);
    }
  // Refreshes from incoming files must not reset a draft while this dialog is open.
  }, [open, context, collection?.id]);

  if (!open) return null;

  const resolvedModel = customModel.trim() || aiModel || '未指定';

  const handlePickedFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const arr = Array.from(fileList);
    if (arr.length > 1) {
      onClose();
      onHandOffBatchFiles(arr, collectionId);
      return;
    }
    const picked = arr[0];
    setFile(picked);
    if (!title) setTitle(picked.name.replace(/\.[^.]+$/, ''));
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    if (inputMode === 'text' && !contentText.trim()) {
      setError('请粘贴或输入文档内容');
      return;
    }
    if (inputMode === 'file' && !file) {
      setError('请选择或拖入一个文件');
      return;
    }
    if (targetMode === 'append' && !targetDocId) {
      setError('请选择要追加版本的目标文档');
      return;
    }

    setSubmitting(true);
    try {
      if (targetMode === 'new') {
        if (inputMode === 'file' && file) {
          await onSubmitNewDocFile({
            collectionId: collectionId || undefined,
            file,
            title: title.trim() || undefined,
            category: category.trim() || '默认',
            aiModel: resolvedModel,
            prompt,
            note,
          });
        } else {
          await onSubmitNewDocText({
            collectionId: collectionId || undefined,
            title: title.trim(),
            category: category.trim() || '默认',
            aiModel: resolvedModel,
            prompt,
            note,
            contentText,
          });
        }
      } else {
        const parentId = context.parentVersion?.id || null;
        if (inputMode === 'file' && file) {
          await onSubmitAddVersionFile(targetDocId, {
            collectionId: collectionId || undefined,
            file,
            parentVersionId: parentId,
            aiModel: resolvedModel,
            prompt,
            note,
            setAsCurrent: setAsCurrent && !targetLocked,
          });
        } else {
          await onSubmitAddVersionText(targetDocId, {
            collectionId: collectionId || undefined,
            parentVersionId: parentId,
            aiModel: resolvedModel,
            prompt,
            note,
            contentText,
            setAsCurrent: setAsCurrent && !targetLocked,
          });
        }
      }
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="modal-title">
              {context.parentVersion
                ? `从 ${context.parentVersion.version_label} 分叉新版本`
                : context.initialText
                  ? '剪贴板快捷收录'
                  : targetMode === 'append'
                    ? '追加新版本'
                    : '收录文档 / 文件'}
            </span>
            {context.parentVersion && (
              <span className="ver-pill">
                <GitBranch size={10} style={{ marginRight: 3, verticalAlign: 'middle' }} />
                分叉
              </span>
            )}
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form
          className="modal-body"
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              handleSubmit();
            }
          }}
        >
          {!context.parentVersion && documents.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div className="segmented-mini">
                <button
                  type="button"
                  className={targetMode === 'new' ? 'active' : ''}
                  onClick={() => setTargetMode('new')}
                >
                  新建文档主题
                </button>
                <button
                  type="button"
                  className={targetMode === 'append' ? 'active' : ''}
                  onClick={() => setTargetMode('append')}
                >
                  归入已有文档（新版本）
                </button>
              </div>

              <div className="segmented-mini">
                <button
                  type="button"
                  className={inputMode === 'text' ? 'active' : ''}
                  onClick={() => setInputMode('text')}
                >
                  粘贴文本
                </button>
                <button
                  type="button"
                  className={inputMode === 'file' ? 'active' : ''}
                  onClick={() => setInputMode('file')}
                >
                  导入文件
                </button>
              </div>
            </div>
          )}

          {(context.parentVersion || documents.length === 0) && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <div className="segmented-mini">
                <button
                  type="button"
                  className={inputMode === 'text' ? 'active' : ''}
                  onClick={() => setInputMode('text')}
                >
                  粘贴文本
                </button>
                <button
                  type="button"
                  className={inputMode === 'file' ? 'active' : ''}
                  onClick={() => setInputMode('file')}
                >
                  导入文件
                </button>
              </div>
            </div>
          )}

          {targetMode === 'new' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10 }}>
              <div className="field">
                <label className="field-label">文档标题（留空则自动取首行或文件名）</label>
                <input
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：Q4 市场调研方案"
                  autoFocus={inputMode === 'text'}
                />
              </div>
              <div className="field">
                <label className="field-label">轻量标签</label>
                <input
                  className="input"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="默认"
                />
              </div>
            </div>
          ) : (
            <div className="field">
              <label className="field-label">目标文档主题（自动递增版本号）</label>
              <select
                className="select"
                value={targetDocId}
                onChange={(e) => setTargetDocId(e.target.value)}
                disabled={Boolean(context.parentVersion)}
              >
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}（当前 {d.current_version_label || 'v1'} · 共 {d.version_count} 版）
                  </option>
                ))}
              </select>
            </div>
          )}

          <CollectionField value={collectionId} onChange={setCollectionId} />

          <div className="field">
            <label className="field-label">来源 AI</label>
            <div className="chip-group">
              {modelChoices.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`chip-btn ${!customModel && aiModel === m ? 'active' : ''}`}
                  onClick={() => {
                    setAiModel(m);
                    setCustomModel('');
                  }}
                >
                  <span className="model-dot" style={{ background: getModelColor(m) }} />
                  {m}
                </button>
              ))}
              <input
                className="input"
                style={{ width: 120, height: 28, padding: '0 8px', fontSize: 12 }}
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                placeholder="自定义模型..."
              />
            </div>
          </div>

          {inputMode === 'text' ? (
            <div className="field">
              <label className="field-label">文档内容（支持 Markdown）</label>
              <textarea
                className="textarea"
                rows={8}
                value={contentText}
                onChange={(e) => setContentText(e.target.value)}
                placeholder="直接粘贴 AI 的回复或文档内容..."
                style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
            </div>
          ) : (
            <div className="field">
              <label className="field-label">选择单个或多个文件（多选将自动进入智能批量归并）</label>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => handlePickedFiles(e.target.files)}
              />
              <div
                className="dropzone"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handlePickedFiles(e.dataTransfer.files);
                }}
              >
                {file ? (
                  <>
                    <FileText size={20} style={{ color: 'var(--text-primary)' }} />
                    <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>{file.name}</strong>
                    <span style={{ fontSize: 11.5 }}>
                      {(file.size / 1024).toFixed(1)} KB · 点击重新选择（支持多选归并）
                    </span>
                  </>
                ) : (
                  <>
                    <Upload size={20} />
                    <span style={{ fontSize: 13, color: 'var(--text-primary)' }}>
                      点击选择文件，或拖放到此处（支持多选批量归并）
                    </span>
                    <span style={{ fontSize: 11.5 }}>
                      支持 Markdown、Word、Excel、PPT、PDF、图片及代码/文本文件，自动解析预览与 Diff
                    </span>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label className="field-label">版本备注（可选）</label>
              <button
                type="button"
                className="sample-banner-btn"
                onClick={() => setShowPrompt((v) => !v)}
              >
                {showPrompt ? '收起 Prompt' : '+ 记录当时 Prompt'}
              </button>
            </div>
            <input
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：补充了实验误差分析 / 精简了第二段语气"
            />
          </div>

          {showPrompt && (
            <div className="field">
              <label className="field-label">当时使用的提示词（Prompt）</label>
              <textarea
                className="textarea"
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="记录让 AI 生成此版本的提示词，方便日后溯源..."
              />
            </div>
          )}

          {error && <div style={{ fontSize: 12.5, color: 'var(--danger)' }}>{error}</div>}
        </form>

        <div className="modal-footer">
          <div>
            {targetMode === 'append' && (
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12.5,
                  cursor: 'pointer',
                  color: 'var(--text-secondary)',
                }}
              >
                <input
                  type="checkbox"
                  disabled={targetLocked}
                  checked={setAsCurrent && !targetLocked}
                  onChange={(e) => setSetAsCurrent(e.target.checked)}
                />
                {targetLocked ? '已锁定正式版，仅追加新版本' : '同时设为当前版本'}
              </label>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn-solid"
              disabled={submitting}
              onClick={() => handleSubmit()}
            >
              {submitting ? '收录中...' : '确认收录 (Ctrl+Enter)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
