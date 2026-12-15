import React, { useMemo, useState } from 'react';
import { diffLines } from 'diff';
import { ArrowLeftRight, X } from 'lucide-react';
import type { VersionItem } from '../types';
import { formatDateTime, isImageExt } from '../utils';
import { getRawVersionUrl } from '../api';

interface DiffViewerProps {
  versions: VersionItem[];
  leftVersionId: string;
  rightVersionId: string;
  onChangeLeft: (id: string) => void;
  onChangeRight: (id: string) => void;
  onClose: () => void;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  versions,
  leftVersionId,
  rightVersionId,
  onChangeLeft,
  onChangeRight,
  onClose,
}) => {
  const [layout, setLayout] = useState<'split' | 'unified'>('split');

  const leftVer = versions.find((v) => v.id === leftVersionId) || versions[0];
  const rightVer = versions.find((v) => v.id === rightVersionId) || versions[versions.length - 1];

  const isBothImages = Boolean(
    leftVer && rightVer && isImageExt(leftVer.file_ext) && isImageExt(rightVer.file_ext)
  );

  const { unifiedRows, splitRows, addedCount, removedCount } = useMemo(() => {
    if (!leftVer || !rightVer || isBothImages) {
      return { unifiedRows: [], splitRows: [], addedCount: 0, removedCount: 0 };
    }
    const changes = diffLines(leftVer.content_text || '', rightVer.content_text || '');
    const unified: { type: 'ctx' | 'add' | 'del'; lineNo: string; text: string }[] = [];
    const split: {
      leftNo: string;
      leftText: string;
      leftType: 'ctx' | 'del' | 'empty';
      rightNo: string;
      rightText: string;
      rightType: 'ctx' | 'add' | 'empty';
    }[] = [];

    let lNum = 1;
    let rNum = 1;
    let adds = 0;
    let dels = 0;

    for (let i = 0; i < changes.length; i++) {
      const part = changes[i];
      const rawLines = part.value.split(/\r?\n/);
      if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') {
        rawLines.pop();
      }

      if (part.removed && i + 1 < changes.length && changes[i + 1].added) {
        const nextPart = changes[i + 1];
        const addLines = nextPart.value.split(/\r?\n/);
        if (addLines.length > 1 && addLines[addLines.length - 1] === '') {
          addLines.pop();
        }
        for (const l of rawLines) {
          unified.push({ type: 'del', lineNo: String(lNum), text: l });
          lNum++;
          dels++;
        }
        for (const r of addLines) {
          unified.push({ type: 'add', lineNo: String(rNum), text: r });
          rNum++;
          adds++;
        }
        // Reset local counters for split alignment
        let sl = lNum - rawLines.length;
        let sr = rNum - addLines.length;
        const maxLen = Math.max(rawLines.length, addLines.length);
        for (let k = 0; k < maxLen; k++) {
          const hasL = k < rawLines.length;
          const hasR = k < addLines.length;
          split.push({
            leftNo: hasL ? String(sl++) : '',
            leftText: hasL ? rawLines[k] : '',
            leftType: hasL ? 'del' : 'empty',
            rightNo: hasR ? String(sr++) : '',
            rightText: hasR ? addLines[k] : '',
            rightType: hasR ? 'add' : 'empty',
          });
        }
        i++; // consumed nextPart
      } else if (part.added) {
        for (const r of rawLines) {
          unified.push({ type: 'add', lineNo: String(rNum), text: r });
          split.push({
            leftNo: '',
            leftText: '',
            leftType: 'empty',
            rightNo: String(rNum),
            rightText: r,
            rightType: 'add',
          });
          rNum++;
          adds++;
        }
      } else if (part.removed) {
        for (const l of rawLines) {
          unified.push({ type: 'del', lineNo: String(lNum), text: l });
          split.push({
            leftNo: String(lNum),
            leftText: l,
            leftType: 'del',
            rightNo: '',
            rightText: '',
            rightType: 'empty',
          });
          lNum++;
          dels++;
        }
      } else {
        for (const c of rawLines) {
          unified.push({ type: 'ctx', lineNo: String(rNum), text: c });
          split.push({
            leftNo: String(lNum),
            leftText: c,
            leftType: 'ctx',
            rightNo: String(rNum),
            rightText: c,
            rightType: 'ctx',
          });
          lNum++;
          rNum++;
        }
      }
    }

    return { unifiedRows: unified, splitRows: split, addedCount: adds, removedCount: dels };
  }, [leftVer, rightVer, isBothImages]);

  if (!leftVer || !rightVer) return null;

  return (
    <div className="diff-stage">
      <div className="diff-toolbar">
        <div className="diff-selectors">
          <select
            className="diff-select"
            value={leftVer.id}
            onChange={(e) => onChangeLeft(e.target.value)}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.version_label} · {v.ai_model} ({formatDateTime(v.created_at)})
              </option>
            ))}
          </select>

          <button
            className="btn-icon"
            title="交换左右对比版本"
            onClick={() => {
              onChangeLeft(rightVer.id);
              onChangeRight(leftVer.id);
            }}
          >
            <ArrowLeftRight size={14} />
          </button>

          <select
            className="diff-select"
            value={rightVer.id}
            onChange={(e) => onChangeRight(e.target.value)}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.version_label} · {v.ai_model} ({formatDateTime(v.created_at)})
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {!isBothImages && (
            <div className="diff-stats">
              <span className="stat-add">+{addedCount} 行</span>
              <span className="stat-del">-{removedCount} 行</span>
            </div>
          )}

          {!isBothImages && (
            <div className="segmented-mini">
              <button className={layout === 'split' ? 'active' : ''} onClick={() => setLayout('split')}>
                并排对比
              </button>
              <button className={layout === 'unified' ? 'active' : ''} onClick={() => setLayout('unified')}>
                统一视图
              </button>
            </div>
          )}

          <button className="btn-ghost" onClick={onClose}>
            <X size={14} />
            退出对比
          </button>
        </div>
      </div>

      <div className="diff-scroll">
        {isBothImages ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div className="image-stage">
              <div style={{ marginBottom: 10, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {leftVer.version_label} · {leftVer.ai_model}
              </div>
              <img src={getRawVersionUrl(leftVer.id)} alt={leftVer.file_name} />
            </div>
            <div className="image-stage">
              <div style={{ marginBottom: 10, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {rightVer.version_label} · {rightVer.ai_model}
              </div>
              <img src={getRawVersionUrl(rightVer.id)} alt={rightVer.file_name} />
            </div>
          </div>
        ) : leftVer.content_text === rightVer.content_text ? (
          <div className="empty-state" style={{ padding: '64px 20px' }}>
            <div className="empty-title">这两个版本的正文内容完全一致</div>
            <div className="empty-desc">
              {leftVer.is_binary || rightVer.is_binary
                ? '如果对比的是 PDF 或非文本二进制文件，请切换版本直接预览或下载原文件。'
                : '你可以在上方下拉菜单中选择其他版本进行差异对比。'}
            </div>
          </div>
        ) : layout === 'unified' ? (
          <div className="diff-box">
            {unifiedRows.map((row, idx) => (
              <div key={idx} className={`diff-line ${row.type}`}>
                <span className="diff-gutter">{row.lineNo}</span>
                <span className="diff-sign">
                  {row.type === 'add' ? '+' : row.type === 'del' ? '−' : ''}
                </span>
                <span className="diff-code">{row.text || ' '}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="diff-split-grid">
            <div className="diff-split-header">
              基准版本：{leftVer.version_label} · {leftVer.ai_model}
            </div>
            <div className="diff-split-header">
              对比版本：{rightVer.version_label} · {rightVer.ai_model}
            </div>
            {splitRows.map((row, idx) => (
              <div key={idx} className="diff-split-row">
                <div className={`diff-split-cell left ${row.leftType}`}>
                  <span className="diff-gutter">{row.leftNo}</span>
                  <span className="diff-code">{row.leftText || ' '}</span>
                </div>
                <div className={`diff-split-cell ${row.rightType}`}>
                  <span className="diff-gutter">{row.rightNo}</span>
                  <span className="diff-code">{row.rightText || ' '}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
