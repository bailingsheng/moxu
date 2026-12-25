import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Trash2, RotateCcw } from 'lucide-react';
import type { AppLocale, TrashItem } from '../types';
import { api } from '../api';
import { formatDateTime, formatRelativeTime, getModelColor } from '../utils';

interface TrashPanelProps {
  active?: boolean;
  embedded?: boolean;
  locale: AppLocale;
  onTrashChanged?: (restored?: { docId?: string; versionId?: string }) => Promise<void> | void;
  onOpenRestored?: (target: { docId: string; versionId?: string }) => void;
  onToast: (msg: string, action?: { label: string; onClick: () => void }) => void;
}

export const TrashPanel: React.FC<TrashPanelProps> = ({
  active = true,
  embedded = false,
  locale,
  onTrashChanged,
  onOpenRestored,
  onToast,
}) => {
  const isEn = locale === 'en';
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadTrash = useCallback(async () => {
    setLoading(true);
    try {
      const items = await api.listTrash();
      setTrashItems(items);
    } catch {
      setTrashItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    loadTrash();
  }, [active, loadTrash]);

  const handleRestoreItem = async (item: TrashItem) => {
    const key = `${item.kind}:${item.id}`;
    setBusyKey(key);
    try {
      if (item.kind === 'document') {
        await api.restoreDocument(item.id);
        await loadTrash();
        await onTrashChanged?.({ docId: item.id });
        onToast(
          isEn ? `Restored "${item.title}"` : `已恢复文档「${item.title}」`,
          onOpenRestored
            ? { label: isEn ? 'View' : '查看', onClick: () => onOpenRestored({ docId: item.id }) }
            : undefined
        );
      } else {
        await api.restoreVersion(item.id);
        await loadTrash();
        await onTrashChanged?.({ docId: item.document_id, versionId: item.id });
        onToast(
          isEn
            ? `Restored ${item.version_label || 'version'}`
            : `已恢复版本 ${item.version_label || ''}`,
          onOpenRestored
            ? {
                label: isEn ? 'View' : '查看',
                onClick: () => onOpenRestored({ docId: item.document_id, versionId: item.id }),
              }
            : undefined
        );
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handlePurgeItem = async (item: TrashItem) => {
    const confirmMsg =
      item.kind === 'document'
        ? isEn
          ? `Permanently delete "${item.title}" and all its versions? This cannot be undone.`
          : `确定彻底删除文档「${item.title}」及其全部版本？此操作不可撤销。`
        : isEn
          ? `Permanently delete ${item.version_label || 'this version'} of "${item.title}"? This cannot be undone.`
          : `确定彻底删除「${item.title}」的版本 ${item.version_label || ''}？此操作不可撤销。`;
    if (!window.confirm(confirmMsg)) return;

    const key = `${item.kind}:${item.id}`;
    setBusyKey(key);
    try {
      if (item.kind === 'document') {
        await api.permanentlyDeleteDocument(item.id);
      } else {
        await api.permanentlyDeleteVersion(item.id);
      }
      await loadTrash();
      await onTrashChanged?.();
      onToast(isEn ? 'Permanently deleted' : '已彻底删除');
    } finally {
      setBusyKey(null);
    }
  };

  const handleEmptyTrash = async () => {
    if (trashItems.length === 0) return;
    const confirmMsg = isEn
      ? `Permanently delete all ${trashItems.length} item(s) in Trash? This cannot be undone.`
      : `确定清空回收站中的全部 ${trashItems.length} 项记录？此操作不可撤销。`;
    if (!window.confirm(confirmMsg)) return;

    setBusyKey('__empty__');
    try {
      const res = await api.emptyTrash();
      await loadTrash();
      await onTrashChanged?.();
      onToast(
        isEn
          ? `Emptied Trash (${res.removed} removed)`
          : `已清空回收站（彻底清理 ${res.removed} 项）`
      );
    } finally {
      setBusyKey(null);
    }
  };

  const panelBody = (
    <div className="trash-panel">
      <div className="trash-toolbar">
        <span className="trash-summary">
          {trashItems.length > 0
            ? isEn
              ? `${trashItems.length} item(s) · Restore anytime`
              : `共 ${trashItems.length} 项 · 可随时恢复至原列表`
            : isEn
              ? 'Deleted documents and versions are kept here until permanently removed.'
              : '删除的文档与历史版本会暂存在此，可随时恢复。'}
        </span>
        {trashItems.length > 0 && (
          <button
            type="button"
            className="btn-outline trash-empty-btn"
            disabled={busyKey !== null}
            onClick={handleEmptyTrash}
          >
            <Trash2 size={13} />
            <span>{isEn ? 'Empty Trash' : '清空回收站'}</span>
          </button>
        )}
      </div>

      {loading && trashItems.length === 0 ? (
        <div className="trash-empty">
          <div className="trash-empty-desc">{isEn ? 'Loading...' : '正在加载...'}</div>
        </div>
      ) : trashItems.length === 0 ? (
        <div className="trash-empty">
          <div className="empty-icon" style={{ width: 40, height: 40 }}>
            <Trash2 size={17} />
          </div>
          <div className="empty-title" style={{ fontSize: 13.5 }}>
            {isEn ? 'Trash is empty' : '回收站为空'}
          </div>
          <div className="trash-empty-desc">
            {isEn
              ? 'When you delete a document or version, it moves here first so nothing is lost by accident.'
              : '误删的文档或历史版本会先移入这里，不会立即彻底清除。'}
          </div>
        </div>
      ) : (
        <div className="trash-list">
          {trashItems.map((item) => {
            const key = `${item.kind}:${item.id}`;
            const isBusy = busyKey === key || busyKey === '__empty__';
            const kindLabel =
              item.kind === 'document'
                ? (item.version_count || 1) > 1
                  ? isEn
                    ? `Doc · ${item.version_count}v`
                    : `整篇 · ${item.version_count}版`
                  : isEn
                    ? 'Document'
                    : '整篇文档'
                : item.version_label || 'v1';

            return (
              <div key={key} className="trash-item">
                <div className="trash-item-main">
                  <div className="trash-item-head">
                    <span className="trash-item-title" title={item.title}>
                      {item.title}
                    </span>
                    <span className={`trash-kind-badge ${item.kind === 'version' ? 'is-version' : ''}`}>
                      {kindLabel}
                    </span>
                  </div>
                  <div className="trash-item-meta">
                    <span className="trash-meta-ai">
                      <span className="model-dot" style={{ background: getModelColor(item.ai_model) }} />
                      <span>{item.ai_model}</span>
                    </span>
                    {item.file_ext && <span className="trash-meta-ext">{item.file_ext}</span>}
                    <span className="trash-meta-time" title={formatDateTime(item.deleted_at)}>
                      {isEn
                        ? `Deleted ${formatRelativeTime(item.deleted_at)}`
                        : `删除于 ${formatRelativeTime(item.deleted_at)}`}
                    </span>
                  </div>
                  {item.note && (
                    <div className="trash-item-note" title={item.note}>
                      {item.note}
                    </div>
                  )}
                </div>

                <div className="trash-item-actions">
                  <button
                    type="button"
                    className="btn-outline trash-restore-btn"
                    disabled={isBusy}
                    onClick={() => handleRestoreItem(item)}
                  >
                    <RotateCcw size={12} />
                    <span>{isEn ? 'Restore' : '恢复'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-icon trash-purge-btn"
                    disabled={isBusy}
                    title={isEn ? 'Delete permanently' : '彻底删除'}
                    onClick={() => handlePurgeItem(item)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div className="settings-pane-content">
        <div className="settings-pane-head">
          <h3>{isEn ? 'Trash' : '回收站'}</h3>
          <p className="settings-pane-subtitle">
            {isEn
              ? 'Deleted documents and historical versions stay here until you restore or permanently remove them.'
              : '误删的文档与历史版本会先暂存在这里，支持随时恢复或彻底清理。'}
          </p>
        </div>
        {panelBody}
      </div>
    );
  }

  return panelBody;
};

interface TrashModalProps {
  open: boolean;
  locale: AppLocale;
  onTrashChanged?: (restored?: { docId?: string; versionId?: string }) => Promise<void> | void;
  onOpenRestored?: (target: { docId: string; versionId?: string }) => void;
  onClose: () => void;
  onToast: (msg: string, action?: { label: string; onClick: () => void }) => void;
}

export const TrashModal: React.FC<TrashModalProps> = ({
  open,
  locale,
  onTrashChanged,
  onOpenRestored,
  onClose,
  onToast,
}) => {
  const isEn = locale === 'en';
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? 'Trash' : '回收站'}
        style={{ maxWidth: 620 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Trash2 size={16} />
            <span className="modal-title">{isEn ? 'Trash' : '回收站'}</span>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label={isEn ? 'Close' : '关闭'}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <TrashPanel
            active={open}
            locale={locale}
            onTrashChanged={onTrashChanged}
            onOpenRestored={onOpenRestored}
            onToast={onToast}
          />
        </div>
      </div>
    </div>
  );
};
