import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { TimelineItem } from '../types';
import { api } from '../api';
import { formatDateTime, getModelColor, stripMarkdownPreview } from '../utils';

interface SearchModalProps {
  open: boolean;
  onClose: () => void;
  onPickResult: (item: TimelineItem) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({ open, onClose, onPickResult }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TimelineItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    setLoading(true);
    api
      .getTimeline({ limit: 24 })
      .then(setResults)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .getTimeline({ q: query, limit: 30 })
        .then((items) => {
          setResults(items);
          setSelectedIndex(0);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [query, open]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && results[selectedIndex]) {
      e.preventDefault();
      onPickResult(results[selectedIndex]);
      onClose();
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ alignItems: 'flex-start' }}>
      <div className="palette-card" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="palette-input-row">
          <Search size={16} style={{ color: 'var(--text-muted)' }} />
          <input
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="全文检索所有历史草稿、文档标题、Prompt 或 AI 来源..."
            autoFocus
          />
          {query && (
            <button className="btn-icon" style={{ width: 24, height: 24 }} onClick={() => setQuery('')}>
              <X size={14} />
            </button>
          )}
          <span className="kbd">ESC</span>
        </div>

        <div className="palette-results">
          {loading && results.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)' }}>
              正在检索...
            </div>
          ) : results.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)' }}>
              没有找到匹配的历史版本
            </div>
          ) : (
            results.map((item, idx) => {
              const isCurrent = item.document_current_version_id === item.id;
              return (
                <button
                  key={item.id}
                  className={`palette-item ${idx === selectedIndex ? 'selected' : ''}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    onPickResult(item);
                    onClose();
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      <span style={{ fontWeight: 500, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.document_title}
                      </span>
                      <span className={`ver-pill ${isCurrent ? 'current' : ''}`}>
                        {item.version_label}
                        {isCurrent ? ' ★' : ''}
                      </span>
                      <span className="meta-pill">
                        <span className="model-dot" style={{ background: getModelColor(item.ai_model) }} />
                        {item.ai_model}
                      </span>
                    </div>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                      {formatDateTime(item.created_at)}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.note || stripMarkdownPreview(item.excerpt) || item.file_name}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
