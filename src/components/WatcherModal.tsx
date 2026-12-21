import React, { useState } from 'react';
import { X, FolderSync, RefreshCw, Trash2, Plus, FolderOpen } from 'lucide-react';
import type { WatcherFolder } from '../types';
import { api, isElectronApp } from '../api';
import { formatRelativeTime } from '../utils';

interface WatcherModalProps {
  open: boolean;
  watchers: WatcherFolder[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const WatcherModal: React.FC<WatcherModalProps> = ({
  open,
  watchers,
  onClose,
  onRefresh,
  onToast,
}) => {
  const [folderPath, setFolderPath] = useState('');
  const [aiModelDefault, setAiModelDefault] = useState('本地自动捕获');
  const [categoryDefault, setCategoryDefault] = useState('自动收录');
  const [adding, setAdding] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!folderPath.trim()) {
      setError('请输入本地文件夹的完整路径');
      return;
    }
    setAdding(true);
    try {
      await api.addWatcher({
        folderPath: folderPath.trim(),
        aiModelDefault,
        categoryDefault,
      });
      setFolderPath('');
      await onRefresh();
      onToast('已开启目录自动监听');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '添加失败');
    } finally {
      setAdding(false);
    }
  };

  const handleScan = async (id: string) => {
    setScanningId(id);
    try {
      const res = await api.scanWatcher(id);
      await onRefresh();
      const parts = [`发现 ${res.scanned} 个`];
      if (res.processed > 0) {
        parts.push(`本次处理 ${res.processed} 个（新收录 ${res.imported} 篇，更新 ${res.updated} 版）`);
      } else if (res.unchanged > 0) {
        parts.push('全部已是最新');
      }
      if (res.failed > 0) {
        parts.push(`失败 ${res.failed} 个`);
      }
      if (res.skipped > 0) {
        parts.push(`剩余 ${res.skipped} 个待同步，可再次点击「同步已有」继续`);
      }
      onToast(`扫描完成：${parts.join('，')}`);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : '扫描失败');
    } finally {
      setScanningId(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FolderSync size={16} />
            <span className="modal-title">本地目录自动监听（防覆盖快照）</span>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div
            style={{
              fontSize: 12.5,
              lineHeight: 1.6,
              color: 'var(--text-secondary)',
              background: 'var(--bg-subtle)',
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            绑定任意本地工作目录后，每当 AI 工具或你在该目录新建或覆盖保存 <code>.md</code>、<code>.docx</code>、<code>.pdf</code>、代码或图片时，墨序会在后台自动留存一份不可覆盖的历史版本快照（<code>v1 → v2 → v3</code>）。
          </div>

          <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field">
              <label className="field-label">本地目录路径</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="例如：C:\Users\YourName\Documents\AI草稿"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, flex: 1 }}
                />
                {isElectronApp() && (
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ height: 35 }}
                    onClick={async () => {
                      const picked = await api.pickFolder();
                      if (picked) setFolderPath(picked);
                    }}
                  >
                    <FolderOpen size={13} />
                    浏览选择
                  </button>
                )}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
              <div className="field">
                <label className="field-label">默认来源标识</label>
                <input
                  className="input"
                  value={aiModelDefault}
                  onChange={(e) => setAiModelDefault(e.target.value)}
                  placeholder="本地自动捕获"
                />
              </div>
              <div className="field">
                <label className="field-label">默认标签</label>
                <input
                  className="input"
                  value={categoryDefault}
                  onChange={(e) => setCategoryDefault(e.target.value)}
                  placeholder="自动收录"
                />
              </div>
              <button type="submit" className="btn-solid" style={{ height: 35 }} disabled={adding}>
                <Plus size={14} />
                添加监听
              </button>
            </div>

            {error && <div style={{ fontSize: 12.5, color: 'var(--danger)' }}>{error}</div>}
          </form>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
            <div className="field-label" style={{ marginBottom: 8 }}>
              已配置目录 ({watchers.length})
            </div>

            {watchers.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '16px 0', textAlign: 'center' }}>
                暂未绑定本地目录。添加后，文件修改会自动实时出现在时间轴中。
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {watchers.map((w) => (
                  <div
                    key={w.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-rail)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <span className={`pulse-dot ${w.enabled && w.active ? 'on' : ''}`} />
                        <span
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 12.5,
                            fontWeight: 500,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={w.folder_path}
                        >
                          {w.folder_path}
                        </span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                        {w.ai_model_default} · #{w.category_default}
                        {!w.exists ? ' · 路径不存在' : w.last_event_at ? ` · 最近捕获 ${formatRelativeTime(w.last_event_at)}` : ' · 等待变动'}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        className="btn-outline"
                        style={{ height: 27, fontSize: 11.5, padding: '0 9px' }}
                        disabled={scanningId === w.id || !w.exists}
                        onClick={() => handleScan(w.id)}
                        title="立刻把该目录下已有文件同步入台"
                      >
                        <RefreshCw size={12} />
                        {scanningId === w.id ? '扫描中' : '同步已有'}
                      </button>

                      <button
                        className="btn-ghost"
                        style={{ height: 27, fontSize: 11.5, padding: '0 8px' }}
                        onClick={async () => {
                          await api.toggleWatcher(w.id, !w.enabled);
                          await onRefresh();
                        }}
                      >
                        {w.enabled ? '暂停' : '启用'}
                      </button>

                      <button
                        className="btn-icon danger"
                        style={{ width: 27, height: 27 }}
                        onClick={async () => {
                          await api.deleteWatcher(w.id);
                          await onRefresh();
                          onToast('已移除监听目录');
                        }}
                        title="移除监听"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
