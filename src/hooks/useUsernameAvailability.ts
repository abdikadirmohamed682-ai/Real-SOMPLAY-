import { useCallback, useEffect, useRef, useState } from 'react';
import { useCustomerI18n } from '../context/LanguageContext';
import {
  normalizeUsername,
  validateUsernameFormat,
} from '../lib/username';
import {
  checkUsernameAvailability,
  findVerifiedAvailableSuggestions,
  formatProfileError,
} from '../services/profiles';

export type UsernameCheckStatus =
  | 'idle'
  | 'invalid'
  | 'unchanged'
  | 'checking'
  | 'available'
  | 'taken'
  | 'error';

export interface UseUsernameAvailabilityOptions {
  value: string;
  displayName?: string;
  excludeUserId?: string | null;
  initialUsername?: string | null;
  enabled?: boolean;
  debounceMs?: number;
}

export interface UseUsernameAvailabilityResult {
  status: UsernameCheckStatus;
  normalized: string;
  message: string | null;
  suggestions: string[];
  loadingSuggestions: boolean;
  retry: () => void;
  verifyBeforeSubmit: () => Promise<{ ok: boolean; normalized: string }>;
  markTakenFromServerRace: (takenNormalized: string) => Promise<void>;
}

export function useUsernameAvailability({
  value,
  displayName,
  excludeUserId,
  initialUsername,
  enabled = true,
  debounceMs = 350,
}: UseUsernameAvailabilityOptions): UseUsernameAvailabilityResult {
  const { lang, t } = useCustomerI18n();
  const [status, setStatus] = useState<UsernameCheckStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  const checkSeqRef = useRef(0);
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;

  const normalizedInitial = initialUsername
    ? normalizeUsername(initialUsername)
    : '';
  const validation = validateUsernameFormat(value, lang);

  const runLiveCheck = useCallback(
    async (
      normalizedTarget: string,
      seq: number
    ): Promise<{ available: boolean } | null> => {
      try {
        const res = await checkUsernameAvailability(
          normalizedTarget,
          excludeUserId
        );
        if (seq !== checkSeqRef.current) return null;

        if (res.available) {
          setStatus('available');
          setMessage(t('usernameAvailable', { username: res.normalized }));
          setSuggestions([]);
          setLoadingSuggestions(false);
          return { available: true };
        }

        setStatus('taken');
        setMessage(t('usernameTaken', { username: res.normalized }));
        setSuggestions([]);
        setLoadingSuggestions(true);

        try {
          const alts = await findVerifiedAvailableSuggestions(res.normalized, {
            displayName: displayNameRef.current,
            excludeUserId,
            maxSuggestions: 5,
          });
          if (seq !== checkSeqRef.current) return null;
          setSuggestions(alts);
          if (alts.length === 0) {
            setMessage(
              t('usernameTakenNoAlts', { username: res.normalized })
            );
          }
        } catch {
          if (seq !== checkSeqRef.current) return null;
          setSuggestions([]);
          setMessage(
            t('usernameTakenFallback', { username: res.normalized })
          );
        } finally {
          if (seq === checkSeqRef.current) {
            setLoadingSuggestions(false);
          }
        }

        return { available: false };
      } catch (err) {
        if (seq !== checkSeqRef.current) return null;
        setStatus('error');
        setSuggestions([]);
        setLoadingSuggestions(false);
        setMessage(formatProfileError(err, t('usernameVerifyFailed')));
        return null;
      }
    },
    [excludeUserId, t]
  );

  useEffect(() => {
    const seq = ++checkSeqRef.current;

    if (!enabled) {
      setStatus('idle');
      setMessage(null);
      setSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }

    if (!value) {
      setStatus('idle');
      setMessage(null);
      setSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }

    if (!validation.valid) {
      setStatus('invalid');
      setMessage(validation.error);
      setSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }

    if (normalizedInitial && validation.normalized === normalizedInitial) {
      setStatus('unchanged');
      setMessage(
        t('usernameCurrentOwn', { username: validation.normalized })
      );
      setSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }

    setStatus('checking');
    setMessage(t('usernameChecking'));
    setSuggestions([]);
    setLoadingSuggestions(false);

    const timer = window.setTimeout(() => {
      void runLiveCheck(validation.normalized, seq);
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    enabled,
    value,
    validation.valid,
    validation.normalized,
    validation.error,
    normalizedInitial,
    debounceMs,
    retryNonce,
    runLiveCheck,
    t,
  ]);

  const retry = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  const verifyBeforeSubmit = useCallback(async (): Promise<{
    ok: boolean;
    normalized: string;
  }> => {
    const currentValidation = validateUsernameFormat(value, lang);
    if (!currentValidation.valid) {
      ++checkSeqRef.current;
      setStatus('invalid');
      setMessage(currentValidation.error);
      setSuggestions([]);
      setLoadingSuggestions(false);
      return { ok: false, normalized: currentValidation.normalized };
    }

    if (
      normalizedInitial &&
      currentValidation.normalized === normalizedInitial
    ) {
      ++checkSeqRef.current;
      setStatus('unchanged');
      setMessage(
        t('usernameCurrentOwn', { username: currentValidation.normalized })
      );
      setSuggestions([]);
      setLoadingSuggestions(false);
      return { ok: true, normalized: currentValidation.normalized };
    }

    const seq = ++checkSeqRef.current;
    setStatus('checking');
    setMessage(t('usernameVerifying'));
    setSuggestions([]);
    setLoadingSuggestions(false);

    const result = await runLiveCheck(currentValidation.normalized, seq);
    return {
      ok: Boolean(result?.available),
      normalized: currentValidation.normalized,
    };
  }, [value, lang, normalizedInitial, runLiveCheck, t]);

  const markTakenFromServerRace = useCallback(
    async (takenNormalized: string) => {
      const seq = ++checkSeqRef.current;
      const clean = normalizeUsername(takenNormalized);
      setStatus('taken');
      setMessage(t('usernameTakenRace', { username: clean }));
      setSuggestions([]);
      setLoadingSuggestions(true);
      try {
        const alts = await findVerifiedAvailableSuggestions(clean, {
          displayName: displayNameRef.current,
          excludeUserId,
          maxSuggestions: 5,
        });
        if (seq !== checkSeqRef.current) return;
        setSuggestions(alts);
        if (alts.length === 0) {
          setMessage(t('usernameTakenRaceNoAlts', { username: clean }));
        }
      } catch {
        if (seq !== checkSeqRef.current) return;
        setSuggestions([]);
      } finally {
        if (seq === checkSeqRef.current) {
          setLoadingSuggestions(false);
        }
      }
    },
    [excludeUserId, t]
  );

  return {
    status,
    normalized: validation.normalized,
    message,
    suggestions,
    loadingSuggestions,
    retry,
    verifyBeforeSubmit,
    markTakenFromServerRace,
  };
}
