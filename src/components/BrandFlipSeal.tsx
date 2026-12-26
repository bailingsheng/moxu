import React from 'react';
import { ArrowLeftRight, MessageSquare, PanelLeft, PanelRight } from 'lucide-react';
import moxuIcon from '../assets/moxu-icon.png';
import moyiIcon from '../assets/moyi-icon.png';
import type { AppLocale, MoyiHostStatus } from '../types';

export type WorkspaceFace = 'moxu' | 'moyi';

interface BrandFlipSealProps {
  face: WorkspaceFace;
  locale: AppLocale;
  moyiBusy?: boolean;
  moyiUnread?: boolean;
  pulseKey?: number;
  onFlip: () => void;
}

export const BrandFlipSeal: React.FC<BrandFlipSealProps> = ({
  face,
  locale,
  moyiBusy = false,
  moyiUnread = false,
  pulseKey = 0,
  onFlip,
}) => {
  const isEn = locale === 'en';
  const isMoyi = face === 'moyi';

  const tooltip = isMoyi
    ? isEn
      ? 'Flip back to Moxu (Ctrl + `)'
      : '翻面返回墨序 (Ctrl + `)'
    : moyiUnread
      ? isEn
        ? 'New reply in Moyi · Click to flip (Ctrl + `)'
        : '墨议有新回复 · 点击翻面查看 (Ctrl + `)'
      : moyiBusy
        ? isEn
          ? 'Moyi task running in background · Click to flip (Ctrl + `)'
          : '墨议正在后台运行 · 点击翻面查看 (Ctrl + `)'
        : isEn
          ? 'Flip to Moyi AI Desk (Ctrl + `)'
          : '翻面进入墨议 (Ctrl + `)';

  return (
    <button
      type="button"
      className={`brand-flip-btn app-no-drag ${isMoyi ? 'is-moyi' : 'is-moxu'}`}
      onClick={onFlip}
      title={tooltip}
      aria-label={tooltip}
      aria-pressed={isMoyi}
    >
      <span className={`brand-flip-card ${isMoyi ? 'is-flipped' : ''}`}>
        <span className="brand-flip-face is-front" aria-hidden={isMoyi}>
          <span className="brand-seal-icon-wrap">
            <img src={moxuIcon} alt="" className="brand-icon-img" draggable={false} />
            {!isMoyi && (moyiUnread || moyiBusy) && (
              <span
                key={moyiUnread ? `unread-${pulseKey}` : 'busy'}
                className={`brand-seal-indicator ${moyiUnread ? 'is-unread' : 'is-busy'}`}
              />
            )}
          </span>
          <span className="brand-seal-name">{isEn ? 'Moxu' : '墨序'}</span>
          <ArrowLeftRight size={12} className="brand-flip-cue" />
        </span>

        <span className="brand-flip-face is-back" aria-hidden={!isMoyi}>
          <span className="brand-seal-icon-wrap">
            <img src={moyiIcon} alt="" className="brand-icon-img" draggable={false} />
          </span>
          <span className="brand-seal-name">{isEn ? 'Moyi' : '墨议'}</span>
          <ArrowLeftRight size={12} className="brand-flip-cue" />
        </span>
      </span>
    </button>
  );
};

interface MoyiHostShellProps {
  visible: boolean;
  locale: AppLocale;
  status: MoyiHostStatus;
  onTogglePane: (pane: 'nav' | 'aside') => void;
}

export const MoyiHostShell: React.FC<MoyiHostShellProps> = ({
  visible,
  locale,
  status,
  onTogglePane,
}) => {
  if (!visible) return null;
  const isEn = locale === 'en';

  return (
    <div className="moyi-host-shell" aria-label={isEn ? 'Moyi workspace' : '墨议工作台'}>
      <header className="moyi-host-topbar app-drag">
        <div className="moyi-host-left-spacer" aria-hidden="true" />

        <div className="moyi-host-center" title={status.title || (isEn ? 'New Session' : '新会话')}>
          <MessageSquare size={14} className="moyi-host-center-icon" />
          <span className="moyi-host-session-title">
            {status.title || (isEn ? 'New Session' : '新会话')}
          </span>
          {status.busy && (
            <span className="moyi-host-busy-pill">
              <span className="moyi-host-busy-dot" />
              <span>{status.phase || (isEn ? 'Running…' : '运行中…')}</span>
            </span>
          )}
        </div>

        <div className="moyi-host-right app-no-drag">
          <button
            type="button"
            className={`btn-icon moyi-host-pane-btn ${status.hideNav ? 'is-collapsed' : ''}`}
            aria-expanded={!status.hideNav}
            title={
              status.hideNav
                ? isEn
                  ? 'Show sessions sidebar'
                  : '展开会话栏'
                : isEn
                  ? 'Hide sessions sidebar'
                  : '收起会话栏'
            }
            onClick={() => onTogglePane('nav')}
          >
            <PanelLeft size={15} />
          </button>
          <button
            type="button"
            className={`btn-icon moyi-host-pane-btn ${status.hideAside ? 'is-collapsed' : ''}`}
            aria-expanded={!status.hideAside}
            title={
              status.hideAside
                ? isEn
                  ? 'Show members sidebar'
                  : '展开成员栏'
                : isEn
                  ? 'Hide members sidebar'
                  : '收起成员栏'
            }
            onClick={() => onTogglePane('aside')}
          >
            <PanelRight size={15} />
          </button>
        </div>
      </header>
      <div className="moyi-host-body" />
    </div>
  );
};
