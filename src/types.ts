export * from '../shared/types';
import type { AppStylePreset, FolioDesktopBridge } from '../shared/types';

export interface InkSuitePeerInfo {
  id: string;
  name: string;
  nameEn: string;
  version: string;
  capabilities: string[];
  iconDataUrl: string | null;
  running: boolean;
}

export interface InkSuitePeerStatus {
  busy: boolean;
  completedWhileHidden?: boolean;
  title: string;
  phase: string;
}

export interface InkSuiteBridge {
  getPeer: () => Promise<InkSuitePeerInfo | null>;
  flipToPeer: (opts?: { theme?: 'light' | 'dark'; stylePreset?: AppStylePreset }) => Promise<{ ok: boolean }>;
  discussVersion: (opts: {
    versionId: string;
    theme?: 'light' | 'dark';
    stylePreset?: AppStylePreset;
  }) => Promise<{ ok: boolean }>;
  onPeerChanged: (cb: (peer: InkSuitePeerInfo | null) => void) => () => void;
  onPeerStatus: (cb: (status: InkSuitePeerStatus) => void) => () => void;
  onFlipAnim: (cb: (dir: 'waking' | 'depart' | 'arrive' | 'reset') => void) => () => void;
  onThemeSync: (cb: (sync: { theme?: 'light' | 'dark'; stylePreset?: AppStylePreset }) => void) => () => void;
}

declare global {
  interface Window {
    folioDesktop?: FolioDesktopBridge;
    inkSuite?: InkSuiteBridge;
  }
}
