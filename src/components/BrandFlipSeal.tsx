import React, { useLayoutEffect, useRef } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import moxuIcon from '../assets/moxu-icon.png';
import type { AppLocale, InkSuitePeerInfo } from '../types';

export type FlipAnimPhase = 'idle' | 'to-peer' | 'arrive';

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
    if (animPhase === 'arrive') {
      el.classList.add('no-transition', 'is-flipped');
      void el.offsetWidth;
      el.classList.remove('no-transition');
      const raf = requestAnimationFrame(() => {
        el.classList.remove('is-flipped');
      });
      return () => cancelAnimationFrame(raf);
    }
    el.classList.remove('no-transition');
    if (animPhase === 'to-peer') {
      el.classList.add('is-flipped');
    } else {
      el.classList.remove('is-flipped');
    }
  }, [animPhase]);

  const tooltip = peerUnread
    ? isEn
      ? `New reply in ${peerLabel} · Click to flip (Ctrl + \`)`
      : `${peerLabel}有新回复 · 点击翻面查看 (Ctrl + \`)`
    : peerBusy
      ? isEn
        ? `${peerLabel} running in background · Click to flip (Ctrl + \`)`
        : `${peerLabel}正在后台运行 · 点击翻面查看 (Ctrl + \`)`
      : isEn
        ? `Flip to ${peerLabel} (Ctrl + \`)`
        : `翻面切换至${peerLabel} (Ctrl + \`)`;

  return (
    <button
      type="button"
      className="brand-flip-btn app-no-drag"
      onClick={onFlip}
      title={tooltip}
      aria-label={tooltip}
    >
      <span ref={cardRef} className="brand-flip-card">
        <span className="brand-flip-face is-front">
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
          <ArrowLeftRight size={12} className="brand-flip-cue" />
        </span>

        <span className="brand-flip-face is-back" aria-hidden="true">
          <span className="brand-seal-icon-wrap">
            {peer.iconDataUrl && (
              <img src={peer.iconDataUrl} alt="" className="brand-icon-img" draggable={false} />
            )}
          </span>
          <span className="brand-seal-name">{peerLabel}</span>
          <ArrowLeftRight size={12} className="brand-flip-cue" />
        </span>
      </span>
    </button>
  );
};
