import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  adminSearchUsersForVerification,
  adminSetUserVerified,
  type VerifiedUserSearchResult,
} from '../../services/profiles';
import { Avatar } from '../Avatar';
import { VerifiedBadge } from '../VerifiedBadge';

const SEARCH_LIMIT = 30;

function getReadableError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}

export function AdminVerificationPanel() {
  const { user, isAdmin } = useAuth();

  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  const [users, setUsers] = useState<VerifiedUserSearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const fetchUsers = useCallback(
    async (searchQuery: string, onlyVerified: boolean) => {
      if (!user || !isAdmin) return;
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const rows = await adminSearchUsersForVerification({
          query: searchQuery,
          verifiedOnly: onlyVerified,
          limit: SEARCH_LIMIT,
        });
        if (seq !== requestSeqRef.current) return;
        setUsers(rows);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(getReadableError(err, 'Failed to load user accounts.'));
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [user, isAdmin]
  );

  // Debounce search typing while keeping instant initial load
  useEffect(() => {
    if (!user || !isAdmin) return;
    const trimmed = query.trim();
    const timer = window.setTimeout(() => {
      setAppliedQuery(trimmed);
      void fetchUsers(trimmed, verifiedOnly);
    }, trimmed === appliedQuery ? 0 : 250);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, verifiedOnly, user, isAdmin, fetchUsers]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    setAppliedQuery(trimmed);
    void fetchUsers(trimmed, verifiedOnly);
  };

  const handleClearSearch = () => {
    setQuery('');
    setAppliedQuery('');
  };

  const handleToggleVerification = async (
    target: VerifiedUserSearchResult,
    nextVerified: boolean
  ) => {
    if (!user || !isAdmin || busyUserId) return;
    setBusyUserId(target.id);
    setError(null);
    setNotice(null);

    try {
      const updated = await adminSetUserVerified(target.id, nextVerified);
      setUsers((prev) => {
        if (verifiedOnly && !updated.is_verified) {
          return prev.filter((row) => row.id !== updated.id);
        }
        return prev.map((row) =>
          row.id === updated.id
            ? {
                ...row,
                username: updated.username,
                full_name: updated.full_name,
                avatar_url: updated.avatar_url,
                is_verified: updated.is_verified,
              }
            : row
        );
      });
      setNotice(
        updated.is_verified
          ? `Verification granted to @${updated.username}.`
          : `Verification removed from @${updated.username}.`
      );
    } catch (err) {
      setError(
        getReadableError(
          err,
          nextVerified
            ? 'Could not grant verification badge.'
            : 'Could not remove verification badge.'
        )
      );
    } finally {
      setBusyUserId(null);
    }
  };

  if (!user || !isAdmin) {
    return (
      <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2">
        <div className="w-11 h-11 rounded-full bg-red-50 text-[#D90429] flex items-center justify-center mx-auto">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <h2 className="font-display text-base font-bold text-[#111827]">
          Admin access required
        </h2>
        <p className="text-sm text-[#6B7280]">
          Only active administrators can manage verified badges.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <section className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0095F6]/10 text-[#0095F6] flex items-center justify-center shrink-0">
              <BadgeCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-extrabold text-[#111827] leading-tight">
                Verified Accounts
              </h2>
              <p className="text-xs sm:text-sm text-[#6B7280] mt-0.5">
                Search any player by username or full name to grant or remove the blue verified badge.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void fetchUsers(appliedQuery, verifiedOnly)}
            disabled={loading}
            className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F9FAFB] text-xs font-semibold text-[#111827] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <form
          onSubmit={handleSubmitSearch}
          className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
        >
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by username or full name..."
              aria-label="Search users by username or full name"
              className="w-full min-h-[42px] pl-10 pr-9 rounded-xl border border-black/[0.12] bg-[#F9FAFB] focus:bg-white focus:border-[#0095F6] focus:outline-none text-sm text-[#111827] placeholder:text-[#6B7280]"
            />
            {query && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#E5E7EB] absolute right-2 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Filter verification status"
              className="inline-flex rounded-xl border border-black/[0.1] bg-[#F3F4F6] p-1 flex-1 sm:flex-none"
            >
              <button
                type="button"
                onClick={() => setVerifiedOnly(false)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors flex-1 sm:flex-none ${
                  !verifiedOnly
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                All Users
              </button>
              <button
                type="button"
                onClick={() => setVerifiedOnly(true)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1 flex-1 sm:flex-none ${
                  verifiedOnly
                    ? 'bg-white text-[#0095F6] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                <VerifiedBadge isVerified size="xs" />
                <span>Verified</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold disabled:opacity-50 shrink-0"
            >
              Search
            </button>
          </div>
        </form>

        {notice && (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-800 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span className="break-words">{notice}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notice"
              className="p-1 rounded-md hover:bg-emerald-100 text-emerald-700 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] flex items-center justify-between gap-2"
          >
            <span className="break-words">{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="p-1 rounded-md hover:bg-red-100 text-[#B91C1C] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Results List */}
      <section className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-black/[0.06] flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-[#111827]">
            {verifiedOnly ? 'Verified Accounts' : 'Accounts'}
            {!loading && (
              <span className="ml-1.5 text-[#6B7280] font-semibold tabular-nums">
                ({users.length})
              </span>
            )}
          </p>
          {appliedQuery && (
            <p className="text-xs text-[#6B7280] truncate">
              Results for &ldquo;{appliedQuery}&rdquo;
            </p>
          )}
        </div>

        {loading ? (
          <div className="py-12 px-4 flex flex-col items-center justify-center gap-2 text-[#6B7280]">
            <Loader2 className="w-6 h-6 animate-spin text-[#0095F6]" />
            <p className="text-xs font-medium">Loading accounts...</p>
          </div>
        ) : users.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-1.5">
            <div className="w-11 h-11 rounded-full bg-[#F3F4F6] text-[#6B7280] flex items-center justify-center mx-auto mb-2">
              <Search className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#111827]">
              {verifiedOnly ? 'No verified accounts found' : 'No matching users found'}
            </p>
            <p className="text-xs text-[#6B7280]">
              {appliedQuery
                ? 'Try a different username or full name.'
                : verifiedOnly
                  ? 'Grant verification to an account to see it listed here.'
                  : 'User accounts will appear here when available.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {users.map((account) => {
              const isBusy = busyUserId === account.id;
              const displayName = account.full_name?.trim() || account.username;

              return (
                <div
                  key={account.id}
                  className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F9FAFB]/70 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      src={account.avatar_url}
                      name={account.username}
                      size="md"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="font-display text-sm font-bold text-[#111827] truncate">
                          {displayName}
                        </p>
                        <VerifiedBadge isVerified={account.is_verified} size="sm" />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="text-[#6B7280] truncate">
                          @{account.username}
                        </span>
                        <span
                          className={`inline-flex items-center font-semibold ${
                            account.is_verified
                              ? 'text-[#0095F6]'
                              : 'text-[#6B7280]'
                          }`}
                        >
                          &middot; {account.is_verified ? 'Verified' : 'Not verified'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 shrink-0">
                    {account.is_verified ? (
                      <button
                        type="button"
                        disabled={Boolean(busyUserId)}
                        onClick={() => void handleToggleVerification(account, false)}
                        className="w-full sm:w-auto min-h-[40px] px-3.5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-[#B91C1C] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <UserX className="w-3.5 h-3.5" />
                        )}
                        <span>Remove Verification</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(busyUserId)}
                        onClick={() => void handleToggleVerification(account, true)}
                        className="w-full sm:w-auto min-h-[40px] px-3.5 rounded-xl bg-[#0095F6] hover:bg-[#0081D6] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <BadgeCheck className="w-3.5 h-3.5" />
                        )}
                        <span>Grant Verification</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
