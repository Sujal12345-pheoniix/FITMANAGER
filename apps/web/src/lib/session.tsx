'use client';

import type { Permission, SessionDto } from '@fitmanager/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, setCsrfToken } from './api';

export const SESSION_KEY = ['session'] as const;

/** Loads the current session; resolves to null when signed out. */
export function useSessionQuery() {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: async () => {
      try {
        const s = await api.get<SessionDto>('/auth/session');
        setCsrfToken(s.csrfToken);
        return s;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setCsrfToken('');
          return null;
        }
        throw err;
      }
    },
    staleTime: 60_000,
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  });
}

/** Stores a session returned by login / invite acceptance without refetching. */
export function useSetSession() {
  const qc = useQueryClient();
  return useCallback(
    (s: SessionDto | null) => {
      setCsrfToken(s?.csrfToken ?? '');
      qc.setQueryData(SESSION_KEY, s);
    },
    [qc],
  );
}

/** Where a signed-in user starts: members in the member app, staff in the dashboard. */
export function homePath(s: SessionDto): string {
  if (!s.tenant) return '/platform';
  return s.role === 'MEMBER' ? '/me' : '/dashboard';
}

export function can(session: SessionDto | null | undefined, permission: Permission): boolean {
  return !!session?.permissions.includes(permission);
}

interface AppContextValue {
  session: SessionDto;
  can: (p: Permission) => boolean;
  /** Selected branch id, or 'all' for users with access to every branch. */
  branchId: string;
  setBranchId: (id: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppSessionProvider({ session, children }: { session: SessionDto; children: ReactNode }) {
  const storageKey = `fm:branch:${session.user.id}:${session.tenant?.id ?? 'platform'}`;
  const allowAll = session.role === 'OWNER' || session.branches.length > 1;
  const fallback = allowAll ? 'all' : (session.branches[0]?.id ?? 'all');
  const [branchId, setBranchState] = useState(fallback);

  // Restore the last choice if it is still one of this user's branches.
  useEffect(() => {
    const saved = window.localStorage.getItem(storageKey);
    if (saved && (saved === 'all' ? allowAll : session.branches.some((b) => b.id === saved))) {
      setBranchState(saved);
    } else {
      setBranchState(fallback);
    }
  }, [storageKey, allowAll, fallback, session.branches]);

  const value = useMemo<AppContextValue>(
    () => ({
      session,
      can: (p) => session.permissions.includes(p),
      branchId,
      setBranchId: (id) => {
        setBranchState(id);
        window.localStorage.setItem(storageKey, id);
      },
    }),
    [session, branchId, storageKey],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside the signed-in app shell');
  return ctx;
}
