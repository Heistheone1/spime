import React from 'react';
import type { ChatPreferences } from '../lib/types';

export const DEFAULT_CHAT_PREFERENCES: ChatPreferences = {
  bubbleStyle: 'rounded',
  density: 'comfortable',
  fontSize: 'md',
  enterToSend: true,
  chatWallpaper: 'mesh',
  reducedMotion: false,
  soundEffects: true,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
};

interface PreferencesContextValue {
  prefs: ChatPreferences;
  updatePrefs: (patch: Partial<ChatPreferences>) => void;
  resetPrefs: () => void;
}

const STORAGE_KEY = 'spime_chat_preferences_v1';

const PreferencesContext = React.createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = React.useState<ChatPreferences>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        return { ...DEFAULT_CHAT_PREFERENCES, ...(JSON.parse(raw) as Partial<ChatPreferences>) };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_CHAT_PREFERENCES;
  });

  React.useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
    document.documentElement.dataset.reducedMotion = prefs.reducedMotion ? 'true' : 'false';
  }, [prefs]);

  const updatePrefs = React.useCallback((patch: Partial<ChatPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetPrefs = React.useCallback(() => {
    setPrefs(DEFAULT_CHAT_PREFERENCES);
  }, []);

  return (
    <PreferencesContext.Provider value={{ prefs, updatePrefs, resetPrefs }}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  const ctx = React.useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences must be used within PreferencesProvider');
  return ctx;
}
