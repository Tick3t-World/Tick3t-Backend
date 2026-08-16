/**
 * Tick3t Mobile — AuthContext (real API)
 *
 * Drop into: artifacts/tick3t/context/AuthContext.tsx
 * Replace the existing mock AuthContext entirely.
 *
 * Depends on: lib/api.ts (from client-integrations/tick3t-mobile/api.ts)
 */

import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth, tokenStore, type AuthUser } from '../lib/api';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signUp: (params: {
    email: string;
    password: string;
    displayName: string;
    role?: 'user' | 'organizer';
  }) => Promise<{ success: boolean; error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Restore session from stored tokens on mount
  useEffect(() => {
    (async () => {
      try {
        const token = await tokenStore.getAccessToken();
        if (token) {
          const me = await auth.getMe();
          setUser(me);
        }
      } catch {
        await tokenStore.clearTokens();
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const signIn = async (email: string, password: string) => {
    try {
      const res = await auth.login(email, password);
      setUser(res.user);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message ?? 'Login failed' };
    }
  };

  const signUp = async (params: {
    email: string;
    password: string;
    displayName: string;
    role?: 'user' | 'organizer';
  }) => {
    try {
      const res = await auth.register(params);
      setUser(res.user);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message ?? 'Registration failed' };
    }
  };

  const signOut = async () => {
    try {
      const refreshToken = await tokenStore.getRefreshToken();
      if (refreshToken) await auth.logout(refreshToken);
    } catch {}
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, isLoading, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
