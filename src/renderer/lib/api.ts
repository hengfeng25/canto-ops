import type { CantoApi } from '@shared/types';
import { createBrowserDemoApi } from './demoApi';

let fallbackApi: CantoApi | null = null;

export function getApi(): CantoApi {
  if (typeof window !== 'undefined' && window.canto) {
    return window.canto;
  }
  if (!fallbackApi) {
    fallbackApi = createBrowserDemoApi();
  }
  return fallbackApi;
}

export function isElectronHost(): boolean {
  return typeof window !== 'undefined' && Boolean(window.canto);
}
