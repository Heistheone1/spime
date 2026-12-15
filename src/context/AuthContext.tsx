import React from 'react';
import { apiFetch, setInMemoryToken } from '../lib/api';
import type { PrivacySettings, UserProfile, UserSettings } from '../lib/types';
import { useTheme } from './ThemeContext';

interface AuthContextValue {
  user: UserProfile | null;
  settings: UserSettings | null;
  privacy: PrivacySettings | null;
  sessionId: string | null;
  wsToken: string | null;
  loading: boolean;
  token: string | null;
  refreshMe: () => Promise<void>;
  login: (identifier: string, password: string, remember?: boolean) => Promise<UserProfile>;
  register: (payload: {
    display_name: string;
    username: string;
    email: string;
    password: string;
    accept_terms: boolean;
  }) => Promise<{ user: UserProfile; verificationCodePreview?: string; emailSent?: boolean }>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<UserProfile | null>(null);
  const [settings, setSettings] = React.useState<UserSettings | null>(null);
  const [privacy, setPrivacy] = React.useState<PrivacySettings | null>(null);
  const [sessionId, setSessionId] = React.useState<string | null>(null);
  const [wsToken, setWsToken] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [token, setToken] = React.useState<string | null>(null);
  const { setTheme } = useTheme();

  const refreshMe = React.useCallback(async () => {
    try {
      const res = await apiFetch<{
        authenticated: boolean;
        user: UserProfile | null;
        settings?: UserSettings;
        privacy?: PrivacySettings;
        sessionId?: string;
        token?: string | null;
      }>('/api/auth/session');
      if (!res.authenticated || !res.user) {
        setUser(null);
        setSettings(null);
        setPrivacy(null);
        setSessionId(null);
        setInMemoryToken(null);
        setWsToken(null);
        return;
      }
      setUser(res.user);
      setSettings(res.settings ?? null);
      setPrivacy(res.privacy ?? null);
      setSessionId(res.sessionId ?? null);
      if (res.token) {
        setInMemoryToken(res.token);
        setWsToken(res.token);
        setToken(res.token);
      }
      if (res.settings?.theme) {
        setTheme(res.settings.theme);
      }
    } catch {
      setUser(null);
      setSettings(null);
      setPrivacy(null);
      setSessionId(null);
      setInMemoryToken(null);
      setWsToken(null);
    } finally {
      setLoading(false);
    }
  }, [setTheme]);

  React.useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const login = React.useCallback(
    async (identifier: string, password: string, remember = true) => {
      const res = await apiFetch<{ user: UserProfile; token: string }>('/api/auth/login', {
        method: 'POST',
        json: { identifier, password, remember },
      });
      setInMemoryToken(res.token);
      setToken(res.token);
      setWsToken(res.token);
      await refreshMe();
      return res.user;
    },
    [refreshMe]
  );

  const register = React.useCallback(
    async (payload: {
      display_name: string;
      username: string;
      email: string;
      password: string;
      accept_terms: boolean;
    }) => {
      const res = await apiFetch<{ user: UserProfile; token: string; verificationCodePreview?: string; emailSent?: boolean }>(
        '/api/auth/register',
        {
          method: 'POST',
          json: payload,
        }
      );
      setInMemoryToken(res.token);
      setToken(res.token);
      setWsToken(res.token);
      await refreshMe();
      return { user: res.user, verificationCodePreview: res.verificationCodePreview, emailSent: res.emailSent };
    },
    [refreshMe]
  );

  const logout = React.useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setInMemoryToken(null);
      setToken(null);
      setWsToken(null);
      setUser(null);
      setSettings(null);
      setPrivacy(null);
      setSessionId(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        settings,
        privacy,
        sessionId,
        wsToken,
        loading,
        token,
        refreshMe,
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
