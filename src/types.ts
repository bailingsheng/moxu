export * from '../shared/types';
import type { FolioDesktopBridge } from '../shared/types';

declare global {
  interface Window {
    folioDesktop?: FolioDesktopBridge;
  }
}
