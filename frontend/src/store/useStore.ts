import { useSyncExternalStore } from 'react';
import { store, type AppState } from './store';
import { translator } from '../i18n';

/** Re-renders on every store.set(). The state object is replaced on each change. */
export function useAppState(): AppState {
  return useSyncExternalStore(store.subscribe, store.getState);
}

/** Current state plus a translator for the current language. */
export function useApp() {
  const s = useAppState();
  return { s, t: translator(s.lang) };
}
