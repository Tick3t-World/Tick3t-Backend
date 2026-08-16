/**
 * Vouch Mobile — AuthContext (real API)
 *
 * Drop into: artifacts/mobile/context/AuthContext.tsx
 * Replace the existing mock AuthContext entirely.
 *
 * Depends on: lib/api.ts (from client-integrations/vouch-mobile/api.ts)
 *
 * Key difference from the original mock:
 * - organizer: logs in with email + password → backend role = 'organizer'
 * - validator: logs in with email + password + validatorCode → returns staffContext
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth, vouchEvents, tokenStore, type VouchUser, type VouchEvent } from '../lib/api';

export type UserRole = 'organizer' | 'validator';

// Keep the shape the rest of the app expects
export interface User {
  id: string;
  role: UserRole;
  email: string;
  name: string;
  validatorCode?: string;
  /** eventId the validator is assigned to (from staffContext) */
  assignedEventId?: string;
}

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  events: VouchEvent[];
  login: (params: {
    email: string;
    password: string;
    role: UserRole;
    validatorCode?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshEvents: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [events, setEvents] = useState<VouchEvent[]>([]);

  // Restore session from stored tokens on mount
  useEffect(() => {
    (async () => {
      try {
        const token = await tokenStore.getAccessToken();
        const cachedUser = await AsyncStorage.getItem('vouch_user');
        if (token && cachedUser) {
          const u: User = JSON.parse(cachedUser);
          setUser(u);
          if (u.role === 'organizer') {
            loadEvents();
          }
        }
      } catch {
        await tokenStore.clearTokens();
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const loadEvents = async () => {
    try {
      const list = await vouchEvents.list();
      setEvents(list);
    } catch {}
  };

  const login = async (params: {
    email: string;
    password: string;
    role: UserRole;
    validatorCode?: string;
  }): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await auth.login({
        email: params.email,
        password: params.password,
        role: params.role,
        validatorCode: params.validatorCode,
      });

      const u: User = {
        id: res.user.id,
        email: res.user.email,
        name: res.user.profile?.displayName ?? res.user.email,
        role: params.role,
        validatorCode: params.validatorCode,
        assignedEventId: res.staffContext?.eventId ?? undefined,
      };

      setUser(u);
      await AsyncStorage.setItem('vouch_user', JSON.stringify(u));

      if (params.role === 'organizer') {
        loadEvents(); // non-blocking
      }

      return { success: true };
    } catch (err: any) {
      // Map common errors to user-friendly messages
      if (err?.status === 401) {
        return { success: false, error: 'Invalid email or password' };
      }
      return { success: false, error: err?.message ?? 'Login failed' };
    }
  };

  const logout = async () => {
    try {
      const refreshToken = await tokenStore.getRefreshToken();
      if (refreshToken) await auth.logout(refreshToken);
    } catch {}
    setUser(null);
    setEvents([]);
    await AsyncStorage.removeItem('vouch_user');
  };

  const refreshEvents = async () => {
    if (user?.role === 'organizer') await loadEvents();
  };

  return (
    <AuthContext.Provider value={{ user, isLoading, events, login, logout, refreshEvents }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
