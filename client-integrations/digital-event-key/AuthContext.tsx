/**
 * digital-event-key-74 — AuthContext (real API)
 *
 * Drop into: src/context/AuthContext.tsx
 * Replace the existing Supabase-backed / localStorage-mocked AuthContext.
 *
 * Handles:
 * - Email/password login and register
 * - Google OAuth (redirect flow via OTC exchange)
 * - Session restore on page load via stored JWT
 */

import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth, tokenStore, type User } from '../lib/api';

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  signUp: (params: {
    email: string;
    password: string;
    displayName: string;
    role?: 'user' | 'organizer';
    businessName?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  signOut: () => Promise<void>;
  /** Start Google OAuth — navigates away from the app */
  signInWithGoogle: () => void;
  /** Call this on the /auth/callback page after Google redirect with ?code=OTC */
  exchangeOtc: (code: string) => Promise<{ success: boolean; error?: string }>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Restore session from stored token on mount / page reload
  useEffect(() => {
    (async () => {
      try {
        const token = tokenStore.getAccessToken();
        if (token) {
          const me = await auth.getMe();
          setUser(me);
        }
      } catch {
        tokenStore.clearTokens();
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
    businessName?: string;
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
      const refreshToken = tokenStore.getRefreshToken();
      if (refreshToken) await auth.logout(refreshToken);
    } catch {}
    setUser(null);
  };

  /** Navigate to Google OAuth. The page will redirect to /auth/callback?code=OTC on return. */
  const signInWithGoogle = () => {
    window.location.href = auth.googleAuthUrl();
  };

  /** Exchange the one-time code from Google OAuth redirect for real tokens */
  const exchangeOtc = async (code: string) => {
    try {
      const res = await auth.exchangeOtc(code);
      setUser(res.user);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message ?? 'Google sign-in failed' };
    }
  };

  const refreshUser = async () => {
    try {
      const me = await auth.getMe();
      setUser(me);
    } catch {}
  };

  return (
    <AuthContext.Provider
      value={{ user, isLoading, signIn, signUp, signOut, signInWithGoogle, exchangeOtc, refreshUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
