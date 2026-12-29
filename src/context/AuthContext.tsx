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
import { getMyInfluencerId } from '../services/influencers';
import { ensureUserProfile, touchLastSeen } from '../services/profiles';
import type { Profile } from '../types/database';

export function isProfileSetupRequired(
  user: User | null,
  profile: Profile | null
): boolean {
  if (!user || !profile) return false;
  if (typeof profile.profile_completed === 'boolean') {
    return !profile.profile_completed;
  }
  return user.user_metadata?.profile_completed === false;
}

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  profileLoading: boolean;
  profileError: string | null;
  requiresProfileSetup: boolean;
  isAdmin: boolean;
  isEmployee: boolean;
  isStaffActive: boolean;
  isTrainingStaff: boolean;
  influencerId: string | null;
  isInfluencer: boolean;
  influencerLoading: boolean;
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
  const [profileLoading, setProfileLoading] =
    useState<boolean>(isSupabaseConfigured);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [influencerId, setInfluencerId] = useState<string | null>(null);
  const [influencerLoading, setInfluencerLoading] = useState<boolean>(
    isSupabaseConfigured
  );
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
  const inFlightInfluencerRef = useRef<{
    userId: string;
    promise: Promise<void>;
  } | null>(null);
  const loadedInfluencerUserIdRef = useRef<string | null>(null);

  const loadInfluencerForUser = useCallback(
    async (
      authUserId: string,
      options?: { force?: boolean; silent?: boolean }
    ) => {
      const force = options?.force ?? false;
      const silent = options?.silent ?? false;
      if (
        !force &&
        inFlightInfluencerRef.current?.userId === authUserId
      ) {
        return inFlightInfluencerRef.current.promise;
      }
      if (!force && loadedInfluencerUserIdRef.current === authUserId) {
        setInfluencerLoading(false);
        return;
      }

      const showLoadingState =
        !silent || loadedInfluencerUserIdRef.current !== authUserId;
      if (showLoadingState) {
        setInfluencerLoading(true);
      }

      const task = (async () => {
        try {
          const nextInfluencerId = await getMyInfluencerId();
          loadedInfluencerUserIdRef.current = authUserId;
          setInfluencerId(nextInfluencerId);
        } catch {
          if (!silent) {
            setInfluencerId(null);
          }
        } finally {
          if (inFlightInfluencerRef.current?.userId === authUserId) {
            inFlightInfluencerRef.current = null;
          }
          if (showLoadingState) {
            setInfluencerLoading(false);
          }
        }
      })();

      inFlightInfluencerRef.current = { userId: authUserId, promise: task };
      return task;
    },
    []
  );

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
        setProfileLoading(false);
        return;
      }

      const showLoadingState =
        !silent || loadedProfileUserIdRef.current !== authUser.id;
      if (showLoadingState) {
        setProfileLoading(true);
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
          setProfileError(null);
        } catch (err) {
          if (!silent) {
            setProfile(null);
            setProfileError(
              err instanceof Error
                ? err.message
                : 'Unable to load your profile. Please try again.'
            );
          }
        } finally {
          if (inFlightProfileRef.current?.userId === authUser.id) {
            inFlightProfileRef.current = null;
          }
          if (showLoadingState) {
            setProfileLoading(false);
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
      setProfileLoading(false);
      setInfluencerLoading(false);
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
        if (loadedProfileUserIdRef.current !== nextSession.user.id) {
          setProfileLoading(true);
        }
        if (loadedInfluencerUserIdRef.current !== nextSession.user.id) {
          setInfluencerLoading(true);
        }
        void loadProfileForUser(nextSession.user);
        void loadInfluencerForUser(nextSession.user.id);
      } else {
        loadedProfileUserIdRef.current = null;
        inFlightProfileRef.current = null;
        loadedInfluencerUserIdRef.current = null;
        inFlightInfluencerRef.current = null;
        setProfile(null);
        setProfileError(null);
        setProfileLoading(false);
        setInfluencerId(null);
        setInfluencerLoading(false);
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
              void loadInfluencerForUser(verifiedSession.user.id);
              await loadProfileForUser(verifiedSession.user);
            } else {
              setProfileLoading(false);
              setInfluencerLoading(false);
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
            setProfileLoading(false);
            setInfluencerLoading(false);
            return;
          }
        }

        const currentSession = await getCurrentSession();
        if (!active) return;
        setSession(currentSession);
        setUser(currentSession?.user ?? null);
        if (currentSession?.user) {
          void loadInfluencerForUser(currentSession.user.id);
          await loadProfileForUser(currentSession.user);
        } else {
          setProfileLoading(false);
          setInfluencerLoading(false);
          if (
            initialAuthCallbackInfo.isRecoveryUrl &&
            !initialAuthCallbackInfo.errorDescription
          ) {
            setIsPasswordRecovery(true);
            setRecoveryError(
              'Your password recovery link has expired or is missing a valid session. Request a new recovery email below.'
            );
          }
        }
      } catch {
        if (active) {
          loadedProfileUserIdRef.current = null;
          loadedInfluencerUserIdRef.current = null;
          inFlightInfluencerRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
          setProfileError(null);
          setProfileLoading(false);
          setInfluencerId(null);
          setInfluencerLoading(false);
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
  }, [loadProfileForUser, loadInfluencerForUser]);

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
          void loadInfluencerForUser(user.id, { force: true, silent: true });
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
  }, [user, loadProfileForUser, loadInfluencerForUser]);

  const refreshProfile = useCallback(async () => {
    const latestSession = await getCurrentSession().catch(() => null);
    const activeUser = latestSession?.user ?? user;
    if (latestSession) {
      setSession(latestSession);
      setUser(latestSession.user);
    }
    if (!activeUser) return;
    void loadInfluencerForUser(activeUser.id, { force: true, silent: true });
    await loadProfileForUser(activeUser, { force: true });
  }, [user, loadProfileForUser, loadInfluencerForUser]);

  const logout = useCallback(async () => {
    await authSignOut();
    loadedProfileUserIdRef.current = null;
    inFlightProfileRef.current = null;
    loadedInfluencerUserIdRef.current = null;
    inFlightInfluencerRef.current = null;
    setSession(null);
    setUser(null);
    setProfile(null);
    setProfileError(null);
    setProfileLoading(false);
    setInfluencerId(null);
    setInfluencerLoading(false);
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
      setProfileLoading(true);
      setProfileError(null);
      setInfluencerLoading(true);
      setIsPasswordRecovery(false);
      setRecoveryError(null);
      void loadInfluencerForUser(nextSession.user.id, { force: true });
      await loadProfileForUser(nextSession.user, { force: true });
    },
    [loadProfileForUser, loadInfluencerForUser]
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
  const isInfluencer = Boolean(user) && Boolean(influencerId);
  const requiresProfileSetup = isProfileSetupRequired(user, profile);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      profileLoading,
      profileError,
      requiresProfileSetup,
      isAdmin,
      isEmployee,
      isStaffActive,
      isTrainingStaff,
      influencerId,
      isInfluencer,
      influencerLoading,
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
      profileLoading,
      profileError,
      requiresProfileSetup,
      isAdmin,
      isEmployee,
      isStaffActive,
      isTrainingStaff,
      influencerId,
      isInfluencer,
      influencerLoading,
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
