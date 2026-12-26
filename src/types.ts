export * from '../shared/types';
import type { AppStylePreset, FolioDesktopBridge } from '../shared/types';

export interface MoyiHostStatus {
  visible: boolean;
  title: string;
  busy: boolean;
  phase: string;
  completedWhileHidden?: boolean;
  hideNav?: boolean;
  hideAside?: boolean;
}

export interface MoyiPanelBridge {
  show: (opts?: {
    versionId?: string;
    theme?: 'light' | 'dark';
    stylePreset?: AppStylePreset;
  }) => Promise<MoyiHostStatus>;
  hide: () => Promise<MoyiHostStatus>;
  togglePane: (pane: 'nav' | 'aside') => Promise<void>;
  syncTheme: (theme: 'light' | 'dark', stylePreset: AppStylePreset) => void;
  onStatus: (cb: (status: MoyiHostStatus) => void) => () => void;
  onOpenWorkspace: (cb: () => void) => () => void;
  onShortcutFlip: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    folioDesktop?: FolioDesktopBridge;
    moyiPanel?: MoyiPanelBridge;
  }
}
