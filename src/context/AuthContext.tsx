import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import {
  clearAuthCallbackUrlParams,
  initialAuthCallbackInfo,
  isSupabaseConfigured,
} from '../lib/supabase';
import {
  getCurrentSession,
  signOut as authSignOut,
  subscribeToAuthChanges,
  verifyRecoveryTokenHash,
} from '../services/auth';
import { ensureUserProfile, touchLastSeen } from '../services/profiles';
import type { Profile } from '../types/database';

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  isAdmin: boolean;
  isEmployee: boolean;
  isStaffActive: boolean;
  isTrainingStaff: boolean;
  loading: boolean;
  isPasswordRecovery: boolean;
  recoveryError: string | null;
  clearPasswordRecovery: () => void;
  establishSession: (nextSession: Session) => Promise<void>;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(
    initialAuthCallbackInfo.isRecoveryUrl
  );
  const [recoveryError, setRecoveryError] = useState<string | null>(
    initialAuthCallbackInfo.isRecoveryUrl &&
      initialAuthCallbackInfo.errorDescription
      ? initialAuthCallbackInfo.errorDescription
      : null
  );

  const inFlightProfileRef = useRef<{
    userId: string;
    promise: Promise<void>;
  } | null>(null);
  const loadedProfileUserIdRef = useRef<string | null>(null);

  const loadProfileForUser = useCallback(
    async (
      authUser: User,
      options?: { force?: boolean; silent?: boolean }
    ) => {
      const force = options?.force ?? false;
      const silent = options?.silent ?? false;
      if (!force && inFlightProfileRef.current?.userId === authUser.id) {
        return inFlightProfileRef.current.promise;
      }
      if (!force && loadedProfileUserIdRef.current === authUser.id) {
        return;
      }

      const task = (async () => {
        try {
          const userProfile = await ensureUserProfile({
            id: authUser.id,
            email: authUser.email,
            username: authUser.user_metadata?.username as string | undefined,
            fullName: authUser.user_metadata?.full_name as string | undefined,
          });
          loadedProfileUserIdRef.current = authUser.id;
          setProfile(userProfile);
        } catch {
          if (!silent) {
            setProfile(null);
          }
        } finally {
          if (inFlightProfileRef.current?.userId === authUser.id) {
            inFlightProfileRef.current = null;
          }
        }
      })();

      inFlightProfileRef.current = { userId: authUser.id, promise: task };
      return task;
    },
    []
  );

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    let active = true;

    const unsubscribe = subscribeToAuthChanges((event, nextSession) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
        setRecoveryError(null);
      }
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      if (nextSession?.user) {
        void loadProfileForUser(nextSession.user);
      } else {
        loadedProfileUserIdRef.current = null;
        inFlightProfileRef.current = null;
        setProfile(null);
      }
      setLoading(false);
    });

    const init = async () => {
      try {
        if (
          initialAuthCallbackInfo.tokenHash &&
          initialAuthCallbackInfo.otpType === 'recovery'
        ) {
          try {
            const verifiedSession = await verifyRecoveryTokenHash(
              initialAuthCallbackInfo.tokenHash
            );
            if (!active) return;
            setIsPasswordRecovery(true);
            setRecoveryError(null);
            clearAuthCallbackUrlParams();
            if (verifiedSession?.user) {
              setSession(verifiedSession);
              setUser(verifiedSession.user);
              await loadProfileForUser(verifiedSession.user);
            }
            return;
          } catch (verifyErr) {
            if (!active) return;
            setIsPasswordRecovery(true);
            setRecoveryError(
              verifyErr instanceof Error
                ? verifyErr.message
                : 'This password recovery link is invalid or has expired.'
            );
            return;
          }
        }

        const currentSession = await getCurrentSession();
        if (!active) return;
        setSession(currentSession);
        setUser(currentSession?.user ?? null);
        if (currentSession?.user) {
          await loadProfileForUser(currentSession.user);
        } else if (
          initialAuthCallbackInfo.isRecoveryUrl &&
          !initialAuthCallbackInfo.errorDescription
        ) {
          setIsPasswordRecovery(true);
          setRecoveryError(
            'Your password recovery link has expired or is missing a valid session. Request a new recovery email below.'
          );
        }
      } catch {
        if (active) {
          loadedProfileUserIdRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void init();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadProfileForUser]);

  const lastProfileSyncAtRef = useRef<number>(0);

  // Update real last_seen_at presence timestamp and keep permissions/role synced silently
  useEffect(() => {
    if (!user || !isSupabaseConfigured) return;

    const syncPresenceAndProfile = (syncProfile: boolean) => {
      if (document.visibilityState === 'hidden') return;
      void touchLastSeen(user.id);
      if (syncProfile) {
        const now = Date.now();
        if (now - lastProfileSyncAtRef.current >= 5_000) {
          lastProfileSyncAtRef.current = now;
          void loadProfileForUser(user, { force: true, silent: true });
        }
      }
    };

    if (document.visibilityState !== 'hidden') {
      void touchLastSeen(user.id);
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncPresenceAndProfile(true);
      }
    };
    const onFocus = () => syncPresenceAndProfile(true);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    const interval = window.setInterval(() => {
      syncPresenceAndProfile(true);
    }, 60_000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(interval);
    };
  }, [user, loadProfileForUser]);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    await loadProfileForUser(user, { force: true });
  }, [user, loadProfileForUser]);

  const logout = useCallback(async () => {
    await authSignOut();
    loadedProfileUserIdRef.current = null;
    inFlightProfileRef.current = null;
    setSession(null);
    setUser(null);
    setProfile(null);
    setIsPasswordRecovery(false);
    setRecoveryError(null);
    clearAuthCallbackUrlParams();
  }, []);

  const establishSession = useCallback(
    async (nextSession: Session) => {
      if (!nextSession?.user) {
        throw new Error('Invalid authentication session.');
      }
      setSession(nextSession);
      setUser(nextSession.user);
      setIsPasswordRecovery(false);
      setRecoveryError(null);
      await loadProfileForUser(nextSession.user, { force: true });
    },
    [loadProfileForUser]
  );

  const clearPasswordRecovery = useCallback(() => {
    clearAuthCallbackUrlParams();
    setIsPasswordRecovery(false);
    setRecoveryError(null);
  }, []);

  const isStaffActive = profile?.is_staff_active !== false;
  const isAdmin = Boolean(user) && profile?.role === 'admin' && isStaffActive;
  const isEmployee =
    Boolean(user) && profile?.role === 'employee' && isStaffActive;
  const isTrainingStaff = isAdmin || isEmployee;

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      isAdmin,
      isEmployee,
      isStaffActive,
      isTrainingStaff,
      loading,
      isPasswordRecovery,
      recoveryError,
      clearPasswordRecovery,
      establishSession,
      refreshProfile,
      logout,
    }),
    [
      user,
      session,
      profile,
      isAdmin,
      isEmployee,
      isStaffActive,
      isTrainingStaff,
      loading,
      isPasswordRecovery,
      recoveryError,
      clearPasswordRecovery,
      establishSession,
      refreshProfile,
      logout,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
