import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  Copy,
  Link2,
  Loader2,
  Megaphone,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Unlink,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { buildInfluencerReferralUrl } from '../../lib/referralTracking';
import {
  adminCloseInfluencerPeriod,
  adminListInfluencerPayoutPeriods,
  adminListInfluencersWithCurrentStats,
  adminSearchUsersForInfluencer,
  adminUpsertInfluencer,
  type AdminInfluencerPayoutPeriod,
  type InfluencerUserSearchResult,
  type InfluencerWithStats,
} from '../../services/influencers';
import { formatUsdPrice } from '../../services/storeProducts';
import { CenteredOrderModal } from '../coins/CenteredOrderModal';

const CODE_REGEX = /^[A-Za-z0-9_-]{3,32}$/;

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  try {
    return parsed.toLocaleString(undefined, {
      timeZone: 'Africa/Mogadishu',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return parsed.toLocaleString();
  }
}

function getReadableError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}

interface LinkedUserSummary {
  id: string;
  email: string | null;
  username: string | null;
  fullName: string | null;
}

interface AdminInfluencersPanelProps {
  onViewPurchases?: (influencerId: string, scope?: 'all' | 'current') => void;
}

function getInfluencerInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'IN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function AdminInfluencersPanel({
  onViewPurchases,
}: AdminInfluencersPanelProps = {}) {
  const { user, isAdmin } = useAuth();

  const [influencers, setInfluencers] = useState<InfluencerWithStats[]>([]);
  const [expandedInfluencerId, setExpandedInfluencerId] = useState<
    string | null
  >(null);
  const [avatarByUserId, setAvatarByUserId] = useState<Record<string, string>>(
    {}
  );
  const [periods, setPeriods] = useState<AdminInfluencerPayoutPeriod[]>([]);
  const [archiveFilterId, setArchiveFilterId] = useState<string>('all');

  const [loading, setLoading] = useState(true);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Create / Edit Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState('');
  const [linkedUser, setLinkedUser] = useState<LinkedUserSummary | null>(null);
  const [clearUserLink, setClearUserLink] = useState(false);
  const [saving, setSaving] = useState(false);

  // User Search State
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userSearchResults, setUserSearchResults] = useState<
    InfluencerUserSearchResult[]
  >([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [userSearchError, setUserSearchError] = useState<string | null>(null);
  const [hasSearchedUsers, setHasSearchedUsers] = useState(false);

  // Close Period Modal State
  const [closingTarget, setClosingTarget] = useState<InfluencerWithStats | null>(
    null
  );
  const [payoutAmountInput, setPayoutAmountInput] = useState('');
  const [payoutNoteInput, setPayoutNoteInput] = useState('');
  const [closeStep, setCloseStep] = useState<'form' | 'confirm'>('form');
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closingSubmit, setClosingSubmit] = useState(false);

  const loadInfluencers = useCallback(async () => {
    if (!user || !isAdmin) return;
    const rows = await adminListInfluencersWithCurrentStats();
    setInfluencers(rows);

    // Best-effort avatar lookup from public profiles for linked influencers (no SQL changes)
    const userIds = Array.from(
      new Set(rows.map((r) => r.user_id).filter((id): id is string => Boolean(id)))
    );
    if (supabase && userIds.length > 0) {
      try {
        const { data: profileRows } = await supabase
          .from('profiles')
          .select('id, avatar_url')
          .in('id', userIds);
        if (Array.isArray(profileRows)) {
          const map: Record<string, string> = {};
          for (const pr of profileRows) {
            if (pr && typeof pr.id === 'string' && typeof pr.avatar_url === 'string' && pr.avatar_url.trim()) {
              map[pr.id] = pr.avatar_url.trim();
            }
          }
          setAvatarByUserId(map);
        }
      } catch {
        // Fallback to monogram logo silently
      }
    } else {
      setAvatarByUserId({});
    }
  }, [user, isAdmin]);

  const loadArchive = useCallback(
    async (filterId: string) => {
      if (!user || !isAdmin) return;
      setArchiveLoading(true);
      try {
        const rows = await adminListInfluencerPayoutPeriods(
          filterId === 'all' ? null : filterId,
          100
        );
        setPeriods(rows);
      } catch (err) {
        setError(getReadableError(err, 'Failed to load payout period archive.'));
      } finally {
        setArchiveLoading(false);
      }
    },
    [user, isAdmin]
  );

  const refreshAll = useCallback(
    async (nextFilterId?: string) => {
      if (!user || !isAdmin) return;
      setError(null);
      try {
        await Promise.all([
          loadInfluencers(),
          loadArchive(nextFilterId ?? archiveFilterId),
        ]);
      } catch (err) {
        setError(getReadableError(err, 'Failed to load influencers data.'));
      } finally {
        setLoading(false);
      }
    },
    [user, isAdmin, loadInfluencers, loadArchive, archiveFilterId]
  );

  useEffect(() => {
    if (!user || !isAdmin) return;
    setLoading(true);
    void refreshAll(archiveFilterId);
    // Initial load when panel mounts for an admin
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, isAdmin]);

  // Debounced user search when query has >= 2 chars
  useEffect(() => {
    if (!user || !isAdmin) return;
    const trimmed = userSearchQuery.trim();
    if (trimmed.length < 2) {
      setUserSearchResults([]);
      setUserSearchError(null);
      setHasSearchedUsers(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearchingUsers(true);
      setUserSearchError(null);
      void adminSearchUsersForInfluencer(trimmed, 12)
        .then((rows) => {
          if (cancelled) return;
          setUserSearchResults(rows);
          setHasSearchedUsers(true);
        })
        .catch((err) => {
          if (cancelled) return;
          setUserSearchError(
            getReadableError(err, 'Unable to search user accounts.')
          );
          setHasSearchedUsers(true);
        })
        .finally(() => {
          if (!cancelled) setSearchingUsers(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [userSearchQuery, user, isAdmin]);

  const summary = useMemo(() => {
    return influencers.reduce(
      (acc, inf) => {
        acc.total += 1;
        if (inf.is_active) acc.active += 1;
        acc.visitors += inf.current_visitors_count;
        acc.orders += inf.current_total_orders_count;
        acc.paidOut += inf.total_paid_out;
        return acc;
      },
      { total: 0, active: 0, visitors: 0, orders: 0, paidOut: 0 }
    );
  }, [influencers]);

  // Defense-in-depth: strictly Admin only
  if (!user || !isAdmin) {
    return null;
  }

  const resetForm = () => {
    setEditingId(null);
    setDisplayName('');
    setReferralCode('');
    setPromoCode('');
    setIsActive(true);
    setNotes('');
    setLinkedUser(null);
    setClearUserLink(false);
    setUserSearchQuery('');
    setUserSearchResults([]);
    setUserSearchError(null);
    setHasSearchedUsers(false);
  };

  const startEdit = (inf: InfluencerWithStats) => {
    setError(null);
    setNotice(null);
    setEditingId(inf.id);
    setDisplayName(inf.display_name);
    setReferralCode(inf.referral_code);
    setPromoCode(inf.promo_code);
    setIsActive(inf.is_active);
    setNotes(inf.notes);
    setLinkedUser(
      inf.user_id
        ? {
            id: inf.user_id,
            email: inf.linked_email,
            username: inf.linked_username,
            fullName: inf.linked_full_name,
          }
        : null
    );
    setClearUserLink(false);
    setUserSearchQuery('');
    setUserSearchResults([]);
    setUserSearchError(null);
    setHasSearchedUsers(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const handleSelectUser = (candidate: InfluencerUserSearchResult) => {
    if (
      candidate.linked_influencer_id &&
      candidate.linked_influencer_id !== editingId
    ) {
      return;
    }
    setLinkedUser({
      id: candidate.user_id,
      email: candidate.email,
      username: candidate.username,
      fullName: candidate.full_name,
    });
    setClearUserLink(false);
    setUserSearchQuery('');
    setUserSearchResults([]);
    setHasSearchedUsers(false);
    setError(null);
  };

  const handleUnlinkUser = () => {
    setLinkedUser(null);
    setClearUserLink(true);
  };

  const handleSaveInfluencer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanName = displayName.trim();
    const cleanRef = referralCode.trim();
    const cleanPromo = promoCode.trim();

    if (cleanName.length < 2 || cleanName.length > 100) {
      setError('Display name must be between 2 and 100 characters.');
      return;
    }
    if (!CODE_REGEX.test(cleanRef)) {
      setError(
        'Referral code must be 3-32 characters (letters, numbers, _ or -).'
      );
      return;
    }
    if (!CODE_REGEX.test(cleanPromo)) {
      setError(
        'Promo code must be 3-32 characters (letters, numbers, _ or -).'
      );
      return;
    }

    setSaving(true);
    try {
      const saved = await adminUpsertInfluencer({
        id: editingId,
        displayName: cleanName,
        referralCode: cleanRef,
        promoCode: cleanPromo,
        userId: clearUserLink ? null : linkedUser?.id ?? null,
        clearUserLink,
        isActive,
        notes: notes.trim(),
      });
      setNotice(
        editingId
          ? `Updated influencer "${saved.display_name}".`
          : `Created influencer "${saved.display_name}".`
      );
      resetForm();
      await refreshAll();
    } catch (err) {
      setError(
        getReadableError(err, 'Failed to save influencer. Please check inputs.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (inf: InfluencerWithStats) => {
    setBusyId(inf.id);
    setError(null);
    setNotice(null);
    try {
      await adminUpsertInfluencer({
        id: inf.id,
        isActive: !inf.is_active,
      });
      setNotice(
        inf.is_active
          ? `Deactivated "${inf.display_name}".`
          : `Activated "${inf.display_name}".`
      );
      await loadInfluencers();
    } catch (err) {
      setError(getReadableError(err, 'Failed to update influencer status.'));
    } finally {
      setBusyId(null);
    }
  };

  const openClosePeriodModal = (inf: InfluencerWithStats) => {
    setClosingTarget(inf);
    setPayoutAmountInput('');
    setPayoutNoteInput('');
    setCloseStep('form');
    setCloseError(null);
  };

  const closeClosePeriodModal = () => {
    if (closingSubmit) return;
    setClosingTarget(null);
    setCloseError(null);
    setCloseStep('form');
  };

  const parsedPayoutAmount = Number(payoutAmountInput);
  const isPayoutAmountValid =
    payoutAmountInput.trim() !== '' &&
    Number.isFinite(parsedPayoutAmount) &&
    parsedPayoutAmount >= 0 &&
    parsedPayoutAmount <= 9999999999.99;

  const handleReviewClose = (e: React.FormEvent) => {
    e.preventDefault();
    if (!closingTarget) return;
    setCloseError(null);
    if (!isPayoutAmountValid) {
      setCloseError('Enter a valid non-negative payout amount (e.g. 25.00).');
      return;
    }
    if (
      closingTarget.current_visitors_count === 0 &&
      closingTarget.current_total_orders_count === 0 &&
      Math.round(parsedPayoutAmount * 100) === 0
    ) {
      setCloseError(
        'Cannot close an empty period with 0 visitors, 0 orders, and $0.00 payout.'
      );
      return;
    }
    setCloseStep('confirm');
  };

  const handleConfirmClosePeriod = async () => {
    if (!closingTarget || !isPayoutAmountValid || closingSubmit) return;
    setClosingSubmit(true);
    setCloseError(null);
    setError(null);
    setNotice(null);
    try {
      const closed = await adminCloseInfluencerPeriod({
        influencerId: closingTarget.id,
        payoutAmount: Math.round(parsedPayoutAmount * 100) / 100,
        payoutNote: payoutNoteInput.trim(),
        expectedPeriodStartedAt: closingTarget.current_period_started_at,
      });
      setNotice(
        `Closed period for "${closingTarget.display_name}" (${formatUsdPrice(
          closed.payout_amount
        )} archived permanently).`
      );
      const nextFilter =
        archiveFilterId === 'all' ? 'all' : closingTarget.id;
      setClosingTarget(null);
      setCloseStep('form');
      await refreshAll(nextFilter);
    } catch (err) {
      setCloseError(
        getReadableError(err, 'Failed to close influencer payout period.')
      );
    } finally {
      setClosingSubmit(false);
    }
  };

  const handleArchiveFilterChange = (nextId: string) => {
    setArchiveFilterId(nextId);
    void loadArchive(nextId);
  };

  const previewRefUrl = CODE_REGEX.test(referralCode.trim())
    ? buildInfluencerReferralUrl(referralCode.trim())
    : '';

  return (
    <div className="space-y-4">
      {/* Header & Summary Strip */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Megaphone className="w-4 h-4 text-[#D90429] shrink-0" />
            <div>
              <h2 className="font-display text-sm font-bold text-[#111827]">
                Influencers &amp; Payout Periods
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Manage creator links, linked user accounts, live stats, and permanent payout archives.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshAll()}
            className="min-h-[36px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.05] p-3">
            <p className="text-[11px] text-[#6B7280]">Active Influencers</p>
            <p className="font-display text-lg font-extrabold text-[#111827] tabular-nums">
              {summary.active}{' '}
              <span className="text-xs font-semibold text-[#6B7280]">
                / {summary.total}
              </span>
            </p>
          </div>
          <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.05] p-3">
            <p className="text-[11px] text-[#6B7280]">Open Period Visitors</p>
            <p className="font-display text-lg font-extrabold text-[#111827] tabular-nums">
              {summary.visitors.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.05] p-3">
            <p className="text-[11px] text-[#6B7280]">Open Period Orders</p>
            <p className="font-display text-lg font-extrabold text-[#111827] tabular-nums">
              {summary.orders.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.05] p-3">
            <p className="text-[11px] text-[#6B7280]">Total Paid Out</p>
            <p className="font-display text-lg font-extrabold text-[#D90429] tabular-nums">
              {formatUsdPrice(summary.paidOut)}
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800"
        >
          {notice}
        </div>
      )}

      {/* Create / Edit Influencer Form */}
      <form
        onSubmit={(e) => void handleSaveInfluencer(e)}
        className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {editingId ? (
              <Pencil className="w-4 h-4 text-[#D90429]" />
            ) : (
              <Plus className="w-4 h-4 text-[#D90429]" />
            )}
            <h3 className="font-display text-sm font-bold text-[#111827]">
              {editingId ? 'Edit Influencer' : 'Add Influencer'}
            </h3>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-[#6B7280] hover:text-[#111827] inline-flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel Edit</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="space-y-1">
            <label
              htmlFor="inf-display-name"
              className="block text-[11px] font-semibold text-[#374151]"
            >
              Display Name *
            </label>
            <input
              id="inf-display-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Ahmed Gaming"
              className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="inf-referral-code"
              className="block text-[11px] font-semibold text-[#374151]"
            >
              Referral Code *
            </label>
            <input
              id="inf-referral-code"
              type="text"
              required
              maxLength={32}
              autoCapitalize="characters"
              spellCheck={false}
              value={referralCode}
              onChange={(e) => setReferralCode(e.target.value)}
              placeholder="e.g. AHMED"
              className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] font-mono text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="inf-promo-code"
                className="block text-[11px] font-semibold text-[#374151]"
              >
                Promo Code *
              </label>
              <button
                type="button"
                onClick={() => setPromoCode(referralCode.trim())}
                className="text-[10px] font-semibold text-[#D90429] hover:text-[#B80322]"
              >
                Same as referral
              </button>
            </div>
            <input
              id="inf-promo-code"
              type="text"
              required
              maxLength={32}
              autoCapitalize="characters"
              spellCheck={false}
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              placeholder="e.g. AHMED"
              className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] font-mono text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
            />
          </div>
        </div>

        {previewRefUrl && (
          <p className="text-[11px] text-[#6B7280] font-mono truncate">
            Link preview: <span className="text-[#111827]">{previewRefUrl}</span>
          </p>
        )}

        {/* Link Existing User Account */}
        <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-[#D90429]" />
              <span className="text-xs font-semibold text-[#111827]">
                Linked User Account (Optional)
              </span>
            </div>
            {linkedUser && (
              <button
                type="button"
                onClick={handleUnlinkUser}
                className="text-[11px] font-semibold text-[#B91C1C] hover:underline inline-flex items-center gap-1"
              >
                <Unlink className="w-3 h-3" />
                <span>Unlink Account</span>
              </button>
            )}
          </div>

          {linkedUser ? (
            <div className="rounded-lg bg-white border border-emerald-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-[#111827] truncate">
                  {linkedUser.fullName || linkedUser.username || 'User Account'}
                </p>
                <p className="text-[11px] text-[#6B7280] truncate">
                  {linkedUser.email || 'No email'}
                  {linkedUser.username ? ` · @${linkedUser.username}` : ''}
                </p>
              </div>
              <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                Linked
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  placeholder="Search existing users by email, username, or name (min 2 chars)..."
                  className="w-full min-h-[38px] pl-9 pr-9 rounded-lg border border-black/[0.1] bg-white text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
                />
                {searchingUsers && (
                  <Loader2 className="w-3.5 h-3.5 text-[#D90429] animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                )}
              </div>

              {clearUserLink && editingId && (
                <p className="text-[11px] text-amber-800">
                  Account will be unlinked when you save changes.
                </p>
              )}

              {userSearchError && (
                <p className="text-[11px] text-[#B91C1C]">{userSearchError}</p>
              )}

              {hasSearchedUsers &&
                !searchingUsers &&
                userSearchResults.length === 0 && (
                  <p className="text-[11px] text-[#6B7280]">
                    No matching user accounts found.
                  </p>
                )}

              {userSearchResults.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-black/[0.08] bg-white divide-y divide-black/[0.05]">
                  {userSearchResults.map((candidate) => {
                    const takenByOther = Boolean(
                      candidate.linked_influencer_id &&
                        candidate.linked_influencer_id !== editingId
                    );
                    return (
                      <button
                        key={candidate.user_id}
                        type="button"
                        disabled={takenByOther}
                        onClick={() => handleSelectUser(candidate)}
                        className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 hover:bg-[#F8F9FA] disabled:opacity-55 disabled:cursor-not-allowed transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111827] truncate">
                            {candidate.full_name || candidate.username}
                          </p>
                          <p className="text-[11px] text-[#6B7280] truncate">
                            {candidate.email || 'No email'} · @{candidate.username}
                          </p>
                        </div>
                        {takenByOther ? (
                          <span className="text-[10px] font-semibold text-amber-800 shrink-0">
                            Linked to {candidate.linked_influencer_name || 'another'}
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-[#D90429] shrink-0">
                            Select
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5 items-end">
          <div className="space-y-1">
            <label
              htmlFor="inf-notes"
              className="block text-[11px] font-semibold text-[#374151]"
            >
              Internal Notes (Admin only)
            </label>
            <input
              id="inf-notes"
              type="text"
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional internal note (never shown to influencer)"
              className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
            />
          </div>

          <label className="min-h-[40px] px-3 rounded-xl border border-black/[0.08] bg-[#F8F9FA] inline-flex items-center gap-2 text-xs font-semibold text-[#111827] cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="accent-[#D90429]"
            />
            <span>Active</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={saving}
            className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : editingId ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            <span>
              {saving
                ? 'Saving...'
                : editingId
                  ? 'Save Changes'
                  : 'Create Influencer'}
            </span>
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[40px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151]"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {/* Influencers List */}
      <div className="space-y-2.5">
        {loading ? (
          <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center">
            <Loader2 className="w-6 h-6 text-[#D90429] animate-spin mx-auto" />
          </div>
        ) : influencers.length === 0 ? (
          <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center text-xs text-[#6B7280]">
            No influencers yet. Use the form above to add your first influencer.
          </div>
        ) : (
          influencers.map((inf) => {
            const refUrl = buildInfluencerReferralUrl(inf.referral_code);
            const busy = busyId === inf.id;
            const refCopyKey = `ref-${inf.id}`;
            const promoCopyKey = `promo-${inf.id}`;
            const isExpanded = expandedInfluencerId === inf.id;
            const avatarUrl = inf.user_id
              ? avatarByUserId[inf.user_id] ?? null
              : null;

            return (
              <div
                key={inf.id}
                className={`rounded-2xl border overflow-hidden transition-colors ${
                  isExpanded
                    ? 'bg-[#0B0F19] text-white border-[#D90429]/60 shadow-md'
                    : 'bg-[#0B0F19] text-white border-white/10 hover:border-white/25'
                }`}
              >
                {/* Compact Collapsed Header: Avatar/Logo + Name Only */}
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={`influencer-details-${inf.id}`}
                  onClick={() =>
                    setExpandedInfluencerId((prev) =>
                      prev === inf.id ? null : inf.id
                    )
                  }
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.04] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={inf.display_name}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-full object-cover border border-white/15 shrink-0"
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className="w-10 h-10 rounded-full bg-[#D90429]/20 border border-[#D90429]/45 text-white flex items-center justify-center font-display text-xs font-extrabold tracking-wide shrink-0"
                      >
                        {getInfluencerInitials(inf.display_name)}
                      </div>
                    )}
                    <span className="font-display text-sm font-bold text-white truncate">
                      {inf.display_name}
                    </span>
                  </div>

                  <ChevronDown
                    className={`w-4 h-4 text-white/65 shrink-0 transition-transform duration-200 ${
                      isExpanded ? 'rotate-180 text-[#FF4D6A]' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {/* Expandable Details (NO Email Displayed) */}
                {isExpanded && (
                  <div
                    id={`influencer-details-${inf.id}`}
                    className="px-4 pb-4 pt-3 border-t border-white/10 space-y-3 bg-[#111827]/70"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              inf.is_active
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                                : 'bg-white/10 text-white/60 border border-white/15'
                            }`}
                          >
                            {inf.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        <p className="text-[11px] text-white/65 truncate">
                          {inf.user_id ? (
                            <>
                              Linked:{' '}
                              <span className="font-semibold text-white">
                                {inf.linked_full_name ||
                                  inf.linked_username ||
                                  'User'}
                              </span>
                              {inf.linked_username
                                ? ` · @${inf.linked_username}`
                                : ''}
                            </>
                          ) : (
                            'Not linked to a user account yet'
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {onViewPurchases && (
                          <button
                            type="button"
                            onClick={() => onViewPurchases(inf.id, 'all')}
                            className="min-h-[34px] px-2.5 rounded-lg border border-white/20 bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white inline-flex items-center gap-1"
                          >
                            <ReceiptText className="w-3 h-3 text-[#FF6B81]" />
                            <span>Purchase Details</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => startEdit(inf)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-white inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleActive(inf)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-white/85 inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : inf.is_active ? (
                            <UserX className="w-3 h-3" />
                          ) : (
                            <UserCheck className="w-3 h-3" />
                          )}
                          <span>
                            {inf.is_active ? 'Deactivate' : 'Activate'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openClosePeriodModal(inf)}
                          className="min-h-[34px] px-3 rounded-lg bg-[#D90429] hover:bg-[#B80322] text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Archive className="w-3 h-3" />
                          <span>Close Period</span>
                        </button>
                      </div>
                    </div>

                    {/* Codes & Copy Actions */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="rounded-xl bg-[#0B0F19] border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-white/55">
                            Referral Code &amp; Link
                          </p>
                          <p className="font-mono text-xs font-bold text-white truncate">
                            {inf.referral_code}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopy(refCopyKey, refUrl)}
                          className="min-h-[30px] px-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-white inline-flex items-center gap-1 shrink-0"
                        >
                          {copiedKey === refCopyKey ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy Link</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="rounded-xl bg-[#0B0F19] border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-white/55">
                            Promo Code
                          </p>
                          <p className="font-mono text-xs font-bold text-white truncate">
                            {inf.promo_code}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopy(promoCopyKey, inf.promo_code)
                          }
                          className="min-h-[30px] px-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-white inline-flex items-center gap-1 shrink-0"
                        >
                          {copiedKey === promoCopyKey ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Current Period Stats */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="rounded-xl bg-[#0B0F19] border border-white/10 p-2.5">
                        <p className="text-[10px] text-white/55">Visitors</p>
                        <p className="font-display text-base font-extrabold text-white tabular-nums">
                          {inf.current_visitors_count.toLocaleString()}
                        </p>
                      </div>
                      {onViewPurchases ? (
                        <button
                          type="button"
                          onClick={() => onViewPurchases(inf.id, 'current')}
                          className="rounded-xl bg-[#0B0F19] border border-emerald-500/30 hover:border-emerald-400/60 hover:bg-emerald-500/10 p-2.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                          title="View successful purchases for the current period"
                        >
                          <p className="text-[10px] text-white/60">
                            Successful Orders
                          </p>
                          <p className="font-display text-base font-extrabold text-emerald-400 tabular-nums">
                            {inf.current_successful_orders_count.toLocaleString()}
                          </p>
                          <p className="text-[9px] font-semibold text-emerald-300/80 mt-0.5">
                            View purchases &rarr;
                          </p>
                        </button>
                      ) : (
                        <div className="rounded-xl bg-[#0B0F19] border border-white/10 p-2.5">
                          <p className="text-[10px] text-white/55">
                            Successful Orders
                          </p>
                          <p className="font-display text-base font-extrabold text-emerald-400 tabular-nums">
                            {inf.current_successful_orders_count.toLocaleString()}
                          </p>
                        </div>
                      )}
                      <div className="rounded-xl bg-[#0B0F19] border border-white/10 p-2.5">
                        <p className="text-[10px] text-white/55">
                          Cancelled Orders
                        </p>
                        <p className="font-display text-base font-extrabold text-[#FF6B81] tabular-nums">
                          {inf.current_cancelled_orders_count.toLocaleString()}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0B0F19] border border-white/10 p-2.5">
                        <p className="text-[10px] text-white/55">
                          Total Orders
                        </p>
                        <p className="font-display text-base font-extrabold text-white tabular-nums">
                          {inf.current_total_orders_count.toLocaleString()}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/60 pt-0.5">
                      <span>
                        Current period since:{' '}
                        <span className="font-medium text-white">
                          {formatDateTime(inf.current_period_started_at)}
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        <span>
                          Archived periods:{' '}
                          <strong className="text-white tabular-nums">
                            {inf.closed_periods_count}
                          </strong>
                        </span>
                        <span>
                          Paid out:{' '}
                          <strong className="text-[#FF6B81] tabular-nums">
                            {formatUsdPrice(inf.total_paid_out)}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleArchiveFilterChange(inf.id)}
                          className="font-semibold text-[#FF6B81] hover:underline"
                        >
                          View Archive
                        </button>
                      </div>
                    </div>

                    {inf.notes && (
                      <p className="text-[11px] text-white/75 bg-[#0B0F19] rounded-lg px-2.5 py-1.5 border border-white/10">
                        Note: {inf.notes}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Permanent Payout Periods Archive */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-[#D90429]" />
            <div>
              <h3 className="font-display text-sm font-bold text-[#111827]">
                Permanent Payout Periods Archive
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                Immutable snapshots recorded when periods are closed by Admin.
              </p>
            </div>
          </div>

          <select
            aria-label="Filter payout archive by influencer"
            value={archiveFilterId}
            onChange={(e) => handleArchiveFilterChange(e.target.value)}
            className="min-h-[36px] px-3 rounded-xl border border-black/[0.1] bg-white text-xs font-medium text-[#111827] focus:outline-none focus:border-[#D90429]"
          >
            <option value="all">All Influencers</option>
            {influencers.map((inf) => (
              <option key={inf.id} value={inf.id}>
                {inf.display_name} ({inf.referral_code})
              </option>
            ))}
          </select>
        </div>

        {archiveLoading ? (
          <div className="py-6 text-center">
            <Loader2 className="w-5 h-5 text-[#D90429] animate-spin mx-auto" />
          </div>
        ) : periods.length === 0 ? (
          <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.05] p-5 text-center text-xs text-[#6B7280]">
            No closed payout periods archived yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left border-collapse">
              <thead>
                <tr className="border-b border-black/[0.08] text-[10px] font-bold uppercase tracking-wide text-[#6B7280]">
                  <th className="py-2 pr-3">Influencer</th>
                  <th className="py-2 pr-3">Period</th>
                  <th className="py-2 pr-3 text-right">Visitors</th>
                  <th className="py-2 pr-3 text-right">Successful</th>
                  <th className="py-2 pr-3 text-right">Cancelled</th>
                  <th className="py-2 pr-3 text-right">Total</th>
                  <th className="py-2 pr-3 text-right">Payout</th>
                  <th className="py-2 pr-3">Note</th>
                  <th className="py-2">Closed By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] text-xs">
                {periods.map((pp) => (
                  <tr key={pp.id} className="align-top">
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-[#111827]">
                        {pp.display_name_snapshot}
                      </p>
                      <p className="font-mono text-[10px] text-[#6B7280]">
                        {pp.referral_code_snapshot} / {pp.promo_code_snapshot}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-[#374151] whitespace-nowrap">
                      <p>{formatDateTime(pp.period_start)}</p>
                      <p className="text-[#6B7280]">
                        → {formatDateTime(pp.period_end)}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-[#111827]">
                      {pp.visitors_count.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-[#16A34A]">
                      {pp.successful_orders_count.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-[#B91C1C]">
                      {pp.cancelled_orders_count.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-[#111827]">
                      {pp.total_orders_count.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-bold tabular-nums text-[#D90429] whitespace-nowrap">
                      {formatUsdPrice(pp.payout_amount)}
                    </td>
                    <td className="py-2.5 pr-3 text-[11px] text-[#4B5563] max-w-[180px] break-words">
                      {pp.payout_note || '—'}
                    </td>
                    <td className="py-2.5 text-[11px] text-[#6B7280] whitespace-nowrap">
                      <p className="text-[#374151] font-medium">
                        {pp.closed_by_name || 'Admin'}
                      </p>
                      <p>{formatDateTime(pp.closed_at)}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Close Period & Confirm Payout Modal */}
      <CenteredOrderModal
        open={Boolean(closingTarget)}
        onClose={closeClosePeriodModal}
        zIndexClass="z-50"
        maxWidthClass="max-w-md"
        panelClassName="p-5 space-y-4"
        ariaLabel="Close Influencer Payout Period"
      >
        {closingTarget && (
          <>
            <div className="flex items-start justify-between gap-2 border-b border-black/[0.06] pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#111827]">
                  {closeStep === 'confirm'
                    ? 'Confirm Closing Period'
                    : 'Close Period & Record Payout'}
                </h3>
                <p className="text-xs text-[#6B7280]">
                  {closingTarget.display_name} ({closingTarget.referral_code})
                </p>
              </div>
              <button
                type="button"
                disabled={closingSubmit}
                onClick={closeClosePeriodModal}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3 space-y-2 text-xs">
              <p className="text-[#4B5563]">
                Period:{' '}
                <strong className="text-[#111827]">
                  {formatDateTime(closingTarget.current_period_started_at)} → Now
                </strong>
              </p>
              <div className="grid grid-cols-4 gap-2 pt-1 text-center">
                <div>
                  <p className="text-[10px] text-[#6B7280]">Visitors</p>
                  <p className="font-bold text-[#111827] tabular-nums">
                    {closingTarget.current_visitors_count}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#6B7280]">Success</p>
                  <p className="font-bold text-[#16A34A] tabular-nums">
                    {closingTarget.current_successful_orders_count}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#6B7280]">Cancelled</p>
                  <p className="font-bold text-[#B91C1C] tabular-nums">
                    {closingTarget.current_cancelled_orders_count}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#6B7280]">Total</p>
                  <p className="font-bold text-[#111827] tabular-nums">
                    {closingTarget.current_total_orders_count}
                  </p>
                </div>
              </div>
            </div>

            {closeStep === 'form' ? (
              <form
                onSubmit={handleReviewClose}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <label
                    htmlFor="inf-payout-amount"
                    className="block text-xs font-semibold text-[#374151]"
                  >
                    Payout Amount (USD) *
                  </label>
                  <input
                    id="inf-payout-amount"
                    type="number"
                    step="0.01"
                    min="0"
                    max="9999999999.99"
                    required
                    value={payoutAmountInput}
                    onChange={(e) => {
                      setPayoutAmountInput(e.target.value);
                      setCloseError(null);
                    }}
                    placeholder="e.g. 25.00"
                    className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-base sm:text-sm font-semibold text-[#111827] tabular-nums focus:outline-none focus:border-[#D90429]"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="inf-payout-note"
                    className="block text-xs font-semibold text-[#374151]"
                  >
                    Internal Note (Optional)
                  </label>
                  <textarea
                    id="inf-payout-note"
                    rows={2}
                    maxLength={1000}
                    value={payoutNoteInput}
                    onChange={(e) => setPayoutNoteInput(e.target.value)}
                    placeholder="Payment reference or internal note (Admin only)"
                    className="w-full px-3 py-2 rounded-xl border border-black/[0.12] text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
                  />
                </div>

                {closeError && (
                  <p role="alert" className="text-xs text-[#B91C1C] font-medium">
                    {closeError}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={closeClosePeriodModal}
                    className="flex-1 min-h-[40px] rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-[1.5] min-h-[40px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold"
                  >
                    Review &amp; Confirm
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-1.5">
                  <p className="font-bold">
                    Please confirm this permanent archive entry:
                  </p>
                  <p>
                    Influencer:{' '}
                    <strong>{closingTarget.display_name}</strong>
                  </p>
                  <p>
                    Payout Amount:{' '}
                    <strong className="tabular-nums">
                      {formatUsdPrice(Math.round(parsedPayoutAmount * 100) / 100)}
                    </strong>
                  </p>
                  {payoutNoteInput.trim() && (
                    <p className="break-words">
                      Note: <strong>{payoutNoteInput.trim()}</strong>
                    </p>
                  )}
                  <p className="pt-1 text-[11px]">
                    This record cannot be edited or deleted once saved. A new
                    period will immediately start from zero.
                  </p>
                </div>

                {closeError && (
                  <p role="alert" className="text-xs text-[#B91C1C] font-medium">
                    {closeError}
                  </p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={closingSubmit}
                    onClick={() => {
                      setCloseError(null);
                      setCloseStep('form');
                    }}
                    className="flex-1 min-h-[40px] rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={closingSubmit}
                    onClick={() => void handleConfirmClosePeriod()}
                    className="flex-[1.6] min-h-[40px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {closingSubmit && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>
                      {closingSubmit ? 'Closing...' : 'Confirm & Close Period'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </CenteredOrderModal>
    </div>
  );
}
