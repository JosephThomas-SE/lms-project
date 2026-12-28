import type { EffectiveScopes, RoleAssignmentScope, StaffRole } from '@sslms/shared';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch } from './api';
import { setAppLocale } from './i18n';

export interface AuthSession {
  user: {
    id: string;
    email: string;
    fullName: string;
    preferredLocale: 'en' | 'ml';
    isActive: boolean;
  };
  primaryRole: StaffRole | null;
  activeAssignments: RoleAssignmentScope[];
  effectiveScopes: EffectiveScopes;
}

interface AuthContextValue {
  session: AuthSession | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try {
      const data = await apiFetch<AuthSession>('/auth/me');
      setSession(data);
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const login = async (email: string, password: string) => {
    const data = await apiFetch<AuthSession>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setSession(data);
    if (data.user.preferredLocale === 'ml' || data.user.preferredLocale === 'en') {
      setAppLocale(data.user.preferredLocale);
    }
  };

  const logout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
      setSession(null);
    }
  };

  return (
    <AuthContext.Provider value={{ session, loading, login, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
