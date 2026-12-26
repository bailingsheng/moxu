import React, { useLayoutEffect, useRef } from 'react';
import moxuIcon from '../assets/moxu-icon.png';
import type { AppLocale, InkSuitePeerInfo } from '../types';

export type FlipAnimPhase = 'idle' | 'waking' | 'depart' | 'arrive';

interface BrandFlipSealProps {
  peer: InkSuitePeerInfo;
  locale: AppLocale;
  animPhase: FlipAnimPhase;
  peerBusy?: boolean;
  peerUnread?: boolean;
  pulseKey?: number;
  onFlip: () => void;
}

export const BrandFlipSeal: React.FC<BrandFlipSealProps> = ({
  peer,
  locale,
  animPhase,
  peerBusy = false,
  peerUnread = false,
  pulseKey = 0,
  onFlip,
}) => {
  const isEn = locale === 'en';
  const cardRef = useRef<HTMLSpanElement>(null);
  const peerLabel = isEn ? peer.nameEn : peer.name;

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    el.classList.remove('is-departing', 'is-arriving-start', 'is-arriving', 'no-transition');

    if (animPhase === 'depart') {
      // First half-flip: 0deg -> +90deg (accelerates smoothly to knife-edge)
      el.classList.add('is-departing');
      return;
    }

    if (animPhase === 'arrive') {
      // Second half-flip back from Moyi: snap to +90deg edge-on, then settle smoothly -> 0deg
      el.classList.add('no-transition', 'is-arriving-start');
      void el.offsetWidth;
      el.classList.remove('no-transition');
      const raf = requestAnimationFrame(() => {
        el.classList.remove('is-arriving-start');
        el.classList.add('is-arriving');
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [animPhase]);

  const tooltip = peerUnread
    ? isEn
      ? `New reply in ${peerLabel} · Click to switch (Ctrl + \`)`
      : `${peerLabel}有新回复 · 点击切换 (Ctrl + \`)`
    : peerBusy
      ? isEn
        ? `${peerLabel} running in background · Click to switch (Ctrl + \`)`
        : `${peerLabel}正在后台运行 · 点击切换 (Ctrl + \`)`
      : isEn
        ? `Switch to ${peerLabel} (Ctrl + \`)`
        : `切换至${peerLabel} (Ctrl + \`)`;

  return (
    <button
      type="button"
      className={`brand-flip-btn app-no-drag ${animPhase === 'waking' ? 'is-waking' : ''}`}
      onClick={onFlip}
      title={tooltip}
      aria-label={tooltip}
    >
      <span ref={cardRef} className="brand-flip-card">
        <span className="brand-seal-icon-wrap">
          <img src={moxuIcon} alt="" className="brand-icon-img" draggable={false} />
          {(peerUnread || peerBusy) && (
            <span
              key={peerUnread ? `unread-${pulseKey}` : 'busy'}
              className={`brand-seal-indicator ${peerUnread ? 'is-unread' : 'is-busy'}`}
            />
          )}
        </span>
        <span className="brand-seal-name">{isEn ? 'Moxu' : '墨序'}</span>
      </span>
    </button>
  );
};
