import React, { useEffect, useState } from 'react';
import { X, Layers, FileText, Sparkles, CheckSquare, Square } from 'lucide-react';
import { groupFilesIntoDocuments, type BatchImportGroup } from '../../shared/grouping';
import { CollectionField } from '../library';
import { api } from '../api';
import { formatDateTime, getModelColor, PRESET_MODELS } from '../utils';

interface BatchImportModalProps {
  open: boolean;
  files: File[];
  target?: string;
  onClose: () => void;
  onImported: (firstDocId: string | null, summary: { docs: number; versions: number }, target?: string) => Promise<void>;
}

interface EditableGroup extends BatchImportGroup<File> {
  selected: Record<number, boolean>;
}

export const BatchImportModal: React.FC<BatchImportModalProps> = ({
  open,
  files,
  target,
  onClose,
  onImported,
}) => {
  const [collectionId,setCollectionId] = useState('');
  const [groups, setGroups] = useState<EditableGroup[]>([]);
  const [aiModel, setAiModel] = useState('本地/手动');
  const [category, setCategory] = useState('批量归并');
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setCollectionId(target || '');
    setError('');
    setImporting(false);
    const grouped = groupFilesIntoDocuments(files);
    setGroups(
      grouped.map((g) => ({
        ...g,
        selected: Object.fromEntries(g.items.map((_, idx) => [idx, true])),
      }))
    );
  }, [open, files, target]);

  if (!open) return null;

  const totalSelected = groups.reduce(
    (sum, g) => sum + g.items.filter((_, idx) => g.selected[idx]).length,
    0
  );

  const handleConfirm = async () => {
    if (totalSelected === 0) {
      setError('请至少勾选一个要导入的文件');
      return;
    }
    setImporting(true);
    setError('');
    try {
      let createdDocs = 0;
      let createdVersions = 0;
      let firstDocId: string | null = null;

      for (const group of groups) {
        const chosen = group.items.filter((_, idx) => group.selected[idx]);
        if (chosen.length === 0) continue;

        const first = chosen[0];
        const doc = await api.createDocumentFile({
          file: first.file,
          collectionId: collectionId || undefined,
          title: group.title.trim() || first.name,
          category: category.trim() || '批量归并',
          aiModel,
          note: first.noteHint ? `导入：${first.noteHint}` : `导入自 ${first.name}`,
          createdAt: new Date(first.lastModified).toISOString(),
        });
        if (!firstDocId) firstDocId = doc.id;
        createdDocs++;
        createdVersions++;

        let lastVerId = doc.current_version_id;
        for (let i = 1; i < chosen.length; i++) {
          const item = chosen[i];
          const ver = await api.addVersionFile(doc.id, {
            file: item.file,
            parentVersionId: lastVerId,
            aiModel,
            note: item.noteHint ? `导入：${item.noteHint}` : `导入自 ${item.name}`,
            setAsCurrent: true,
            createdAt: new Date(item.lastModified).toISOString(),
          });
          lastVerId = ver.id;
          createdVersions++;
        }
      }

      await onImported(firstDocId, { docs: createdDocs, versions: createdVersions }, collectionId || undefined);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '批量导入失败');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} style={{ color: 'var(--gold)' }} />
            <span className="modal-title">智能批量归并导入</span>
            <span className="ver-pill">
              {files.length} 个文件 → {groups.length} 篇文档
            </span>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <CollectionField value={collectionId} onChange={setCollectionId} />
          <div
            style={{
              fontSize: 12.5,
              lineHeight: 1.6,
              color: 'var(--text-secondary)',
              background: 'var(--bg-subtle)',
              padding: '9px 12px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            已自动剥离 <code>_初稿</code>、<code>_最终版</code>、<code>_修订版</code>、<code>v1/v2</code> 等后缀，将同一主题的散乱草稿按修改时间串联为清晰的版本链（最旧为 <code>v1</code>，最新自动设为当前版）。
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px', gap: 10 }}>
            <div className="field">
              <label className="field-label">默认来源标识</label>
              <div className="chip-group">
                {PRESET_MODELS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`chip-btn ${aiModel === m ? 'active' : ''}`}
                    onClick={() => setAiModel(m)}
                  >
                    <span className="model-dot" style={{ background: getModelColor(m) }} />
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label className="field-label">轻量标签</label>
              <input
                className="input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="批量归并"
              />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {groups.map((group, gIdx) => (
              <div
                key={group.key + gIdx}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-rail)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '8px 12px',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'var(--bg-subtle)',
                  }}
                >
                  <Layers size={14} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                  <input
                    className="input"
                    style={{ height: 28, fontSize: 13, fontWeight: 500, padding: '0 8px' }}
                    value={group.title}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGroups((prev) =>
                        prev.map((g, i) => (i === gIdx ? { ...g, title: val } : g))
                      );
                    }}
                  />
                  <span className="ver-pill" style={{ flexShrink: 0 }}>
                    {group.items.filter((_, idx) => group.selected[idx]).length} 版
                  </span>
                </div>

                <div style={{ padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {group.items.map((item, iIdx) => {
                    const checked = Boolean(group.selected[iIdx]);
                    const verNum =
                      group.items
                        .slice(0, iIdx + 1)
                        .filter((_, idx) => group.selected[idx]).length;
                    return (
                      <div
                        key={item.name + iIdx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '5px 6px',
                          borderRadius: 6,
                          opacity: checked ? 1 : 0.45,
                          cursor: 'pointer',
                        }}
                        onClick={() => {
                          setGroups((prev) =>
                            prev.map((g, i) =>
                              i === gIdx
                                ? { ...g, selected: { ...g.selected, [iIdx]: !g.selected[iIdx] } }
                                : g
                            )
                          );
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                          {checked ? <CheckSquare size={14} /> : <Square size={14} />}
                          <span className="ver-pill" style={{ minWidth: 28, textAlign: 'center' }}>
                            {checked ? `v${verNum}` : '--'}
                          </span>
                          <FileText size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                          <span
                            style={{
                              fontSize: 12.5,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={item.name}
                          >
                            {item.name}
                          </span>
                        </div>
                        <span
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 11,
                            color: 'var(--text-muted)',
                            flexShrink: 0,
                          }}
                        >
                          {formatDateTime(new Date(item.lastModified).toISOString())}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {error && <div style={{ fontSize: 12.5, color: 'var(--danger)' }}>{error}</div>}
        </div>

        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            已选 {totalSelected} 个文件，按文件修改时间自动排序
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn-solid"
              disabled={importing || totalSelected === 0}
              onClick={handleConfirm}
            >
              {importing ? '正在归并导入...' : `一键归并导入 (${totalSelected})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
