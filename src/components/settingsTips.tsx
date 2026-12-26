import React from 'react';
import { HelpCircle } from 'lucide-react';
import type { AppLocale } from '../types';

export type SettingsTipKey = 'watch' | 'workspace' | 'templates' | 'trash' | 'data';

const STORAGE_KEY = 'moxu_settings_seen_tips_v1';
const VALID_TIP_KEYS = new Set<SettingsTipKey>(['watch', 'workspace', 'templates', 'trash', 'data']);
const memorySeenTips = new Set<SettingsTipKey>();

export function isSettingsTipKey(value: string): value is SettingsTipKey {
  return VALID_TIP_KEYS.has(value as SettingsTipKey);
}

function readSeenTips(): Set<SettingsTipKey> {
  const result = new Set<SettingsTipKey>(memorySeenTips);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && isSettingsTipKey(item)) {
            result.add(item);
          }
        }
      }
    }
  } catch {
    // Ignore storage read errors and fall back to in-memory tracking
  }
  return result;
}

export function hasSeenSettingsTip(key: SettingsTipKey): boolean {
  return readSeenTips().has(key);
}

export function markSettingsTipSeen(key: SettingsTipKey): void {
  memorySeenTips.add(key);
  const next = readSeenTips();
  next.add(key);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(next)));
  } catch {
    // Ignore storage write errors
  }
}

export function resetSettingsTips(): void {
  memorySeenTips.clear();
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage clear errors
  }
}

interface SettingsPaneHeadProps {
  title: string;
  locale: AppLocale;
  helpTopic?: SettingsTipKey;
  onOpenHelp?: (topic: SettingsTipKey) => void;
  firstTimeTip?: string;
  onDismissTip?: () => void;
}

export const SettingsPaneHead: React.FC<SettingsPaneHeadProps> = ({
  title,
  locale,
  helpTopic,
  onOpenHelp,
  firstTimeTip,
  onDismissTip,
}) => {
  const isEn = locale === 'en';
  return (
    <div className="settings-pane-head">
      <div className="settings-pane-title-row">
        <h3>{title}</h3>
        {helpTopic && onOpenHelp && (
          <button
            type="button"
            className="settings-help-btn"
            onClick={() => onOpenHelp(helpTopic)}
            title={isEn ? 'View help' : '查看帮助'}
            aria-label={isEn ? `Help for ${title}` : `查看${title}帮助`}
          >
            <HelpCircle size={15} />
          </button>
        )}
      </div>
      {firstTimeTip && (
        <div className="settings-once-tip" role="note">
          <span className="settings-once-tip-text">{firstTimeTip}</span>
          {onDismissTip && (
            <button
              type="button"
              className="settings-once-tip-dismiss"
              onClick={onDismissTip}
            >
              {isEn ? 'Got it' : '知道了'}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
