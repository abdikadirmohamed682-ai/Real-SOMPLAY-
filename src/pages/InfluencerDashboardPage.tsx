import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  History,
  Link2,
  Loader2,
  Lock,
  Megaphone,
  MousePointerClick,
  RefreshCw,
  ShoppingBag,
  Tag,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { buildInfluencerReferralUrl } from '../lib/referralTracking';
import {
  influencerGetMyDashboard,
  influencerGetMyPayoutHistory,
  type InfluencerDashboardData,
  type InfluencerPayoutHistoryItem,
} from '../services/influencers';

interface InfluencerDashboardPageProps {
  onBack: () => void;
  onOpenAuth?: (step: 'login' | 'signup') => void;
}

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

export function InfluencerDashboardPage({
  onBack,
  onOpenAuth,
}: InfluencerDashboardPageProps) {
  const { user, isInfluencer, influencerLoading } = useAuth();

  const [dashboard, setDashboard] = useState<InfluencerDashboardData | null>(
    null
  );
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [notAuthorizedByServer, setNotAuthorizedByServer] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<
    InfluencerPayoutHistoryItem[]
  >([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoadedOnce, setHistoryLoadedOnce] = useState(false);

  const [copiedKey, setCopiedKey] = useState<'link' | 'promo' | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!user || !isInfluencer) {
      setDashboard(null);
      setDashboardError(null);
      setNotAuthorizedByServer(false);
      return;
    }

    setDashboardLoading(true);
    setDashboardError(null);
    setNotAuthorizedByServer(false);
    try {
      const data = await influencerGetMyDashboard();
      if (!data) {
        setDashboard(null);
        setNotAuthorizedByServer(true);
      } else {
        setDashboard(data);
      }
    } catch (err) {
      setDashboard(null);
      setDashboardError(
        getReadableError(
          err,
          'Unable to load your influencer statistics right now. Please try again.'
        )
      );
    } finally {
      setDashboardLoading(false);
    }
  }, [user, isInfluencer]);

  const loadHistory = useCallback(async () => {
    if (!user || !isInfluencer) {
      setHistoryItems([]);
      setHistoryError(null);
      setHistoryLoadedOnce(false);
      return;
    }

    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const rows = await influencerGetMyPayoutHistory(50);
      setHistoryItems(rows);
      setHistoryLoadedOnce(true);
    } catch (err) {
      setHistoryError(
        getReadableError(
          err,
          'Unable to load your previous period records right now.'
        )
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [user, isInfluencer]);

  useEffect(() => {
    if (!user || !isInfluencer) {
      setDashboard(null);
      setHistoryItems([]);
      setHistoryOpen(false);
      setHistoryLoadedOnce(false);
      setDashboardError(null);
      setHistoryError(null);
      setNotAuthorizedByServer(false);
      return;
    }
    if (!influencerLoading) {
      void loadDashboard();
    }
  }, [user, isInfluencer, influencerLoading, loadDashboard]);

  const handleToggleHistory = () => {
    const nextOpen = !historyOpen;
    setHistoryOpen(nextOpen);
    if (nextOpen && !historyLoadedOnce && !historyLoading) {
      void loadHistory();
    }
  };

  const handleRefreshAll = () => {
    void loadDashboard();
    if (historyOpen || historyLoadedOnce) {
      void loadHistory();
    }
  };

  const handleCopy = async (key: 'link' | 'promo', value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      // Fallback copy for restricted browser contexts
      try {
        const input = document.createElement('textarea');
        input.value = value;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopiedKey(key);
        window.setTimeout(() => {
          setCopiedKey((current) => (current === key ? null : current));
        }, 2000);
      } catch {
        // Ignore clipboard denial silently
      }
    }
  };

  const referralUrl = dashboard
    ? buildInfluencerReferralUrl(dashboard.referral_code)
    : '';

  if (!user) {
    return (
      <div className="px-4 py-8 md:px-0 md:py-10">
        <div className="max-w-lg mx-auto bg-white rounded-2xl border border-black/[0.08] p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#D90429]/10 text-[#D90429] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-[#111827]">
              Sign In Required
            </h1>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Sign in with your linked account to view your influencer
              dashboard.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
            {onOpenAuth && (
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold transition-colors"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-sm font-semibold transition-colors"
            >
              Back to Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (influencerLoading) {
    return (
      <div className="px-4 py-16 md:px-0 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-[#D90429]" />
        <p className="text-sm text-[#6B7280]">
          Checking your influencer account...
        </p>
      </div>
    );
  }

  if (!isInfluencer || notAuthorizedByServer) {
    return (
      <div className="px-4 py-8 md:px-0 md:py-10">
        <div className="max-w-lg mx-auto bg-white rounded-2xl border border-black/[0.08] p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#F3F4F6] text-[#6B7280] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-[#111827]">
              Access Restricted
            </h1>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              This dashboard is only available for active influencer accounts
              linked by SOMPLAY administration.
            </p>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-sm font-semibold transition-colors inline-flex items-center gap-2"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="px-3.5 py-4 md:px-0 md:py-6 space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Home"
              className="min-h-[42px] min-w-[42px] shrink-0 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-[#D90429]/10 text-[#D90429] flex items-center justify-center shrink-0">
                  <Megaphone className="w-4 h-4" />
                </span>
                <h1 className="font-display text-lg sm:text-xl font-bold text-[#111827] truncate">
                  {dashboard?.display_name || 'Influencer Dashboard'}
                </h1>
              </div>
              <p className="text-xs sm:text-sm text-[#6B7280] flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Current period started:{' '}
                  <span className="font-medium text-[#111827] tabular-nums">
                    {dashboard
                      ? formatDateTime(dashboard.current_period_started_at)
                      : '—'}
                  </span>
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={dashboardLoading || historyLoading}
            className="min-h-[42px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] disabled:opacity-60 text-[#111827] text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 shrink-0"
          >
            <RefreshCw
              className={`w-4 h-4 ${dashboardLoading || historyLoading ? 'animate-spin' : ''}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Error State */}
      {dashboardError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#D90429]/25 bg-[#D90429]/[0.05] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <p className="text-sm text-[#9B031D]">{dashboardError}</p>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="min-h-[38px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {dashboardLoading && !dashboard && (
        <div className="bg-white rounded-2xl border border-black/[0.08] py-14 flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-[#D90429]" />
          <p className="text-sm text-[#6B7280]">Loading your statistics...</p>
        </div>
      )}

      {dashboard && (
        <>
          {/* Current Period Stats */}
          <section className="space-y-2.5" aria-label="Current period metrics">
            <h2 className="font-display text-sm font-bold text-[#111827] px-1">
              Current Period Overview
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#6B7280]">
                    Visitors
                  </span>
                  <MousePointerClick className="w-4 h-4 text-[#6B7280] shrink-0" />
                </div>
                <p className="font-display text-2xl sm:text-3xl font-bold text-[#111827] tabular-nums">
                  {dashboard.visitors_count.toLocaleString()}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#6B7280]">
                    Successful Orders
                  </span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                </div>
                <p className="font-display text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums">
                  {dashboard.successful_orders_count.toLocaleString()}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#6B7280]">
                    Cancelled Orders
                  </span>
                  <XCircle className="w-4 h-4 text-[#D90429] shrink-0" />
                </div>
                <p className="font-display text-2xl sm:text-3xl font-bold text-[#D90429] tabular-nums">
                  {dashboard.cancelled_orders_count.toLocaleString()}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#6B7280]">
                    Total Orders
                  </span>
                  <ShoppingBag className="w-4 h-4 text-[#111827] shrink-0" />
                </div>
                <p className="font-display text-2xl sm:text-3xl font-bold text-[#111827] tabular-nums">
                  {dashboard.total_orders_count.toLocaleString()}
                </p>
              </div>
            </div>
          </section>

          {/* Referral Link & Promo Code */}
          <section
            className="grid grid-cols-1 lg:grid-cols-2 gap-3"
            aria-label="Personal referral tools"
          >
            <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#D90429] shrink-0" />
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Personal Referral Link
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={referralUrl}
                  aria-label="Personal Referral Link"
                  className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-black/[0.08] bg-[#F8F9FA] text-xs sm:text-sm text-[#111827] font-medium focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy('link', referralUrl)}
                  className="h-11 px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-1.5 shrink-0"
                >
                  {copiedKey === 'link' ? (
                    <>
                      <Check className="w-4 h-4" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-[#6B7280]">
                Share this link with your audience to track visits and orders.
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-[#D90429] shrink-0" />
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Personal Promo Code
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={dashboard.promo_code}
                  aria-label="Personal Promo Code"
                  className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-black/[0.08] bg-[#F8F9FA] text-sm font-bold tracking-wide text-[#111827] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy('promo', dashboard.promo_code)}
                  className="h-11 px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-1.5 shrink-0"
                >
                  {copiedKey === 'promo' ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-[#6B7280]">
                Customers can enter this code at checkout when ordering.
              </p>
            </div>
          </section>

          {/* My Payout History Section */}
          <section className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
            <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0">
                  <History className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#111827]">
                    My Payout History
                  </h2>
                  <p className="text-xs text-[#6B7280]">
                    Summary records for your previously closed periods.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleToggleHistory}
                aria-expanded={historyOpen}
                className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold transition-colors shrink-0 ${
                  historyOpen
                    ? 'border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827]'
                    : 'bg-[#111827] hover:bg-[#1F2937] text-white'
                }`}
              >
                {historyOpen ? 'Hide History' : 'My Payout History'}
              </button>
            </div>

            {historyOpen && (
              <div className="border-t border-black/[0.06] p-4 sm:p-5 space-y-4">
                {historyError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[#D90429]/25 bg-[#D90429]/[0.05] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                  >
                    <p className="text-xs sm:text-sm text-[#9B031D]">
                      {historyError}
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadHistory()}
                      className="min-h-[34px] px-3 rounded-lg bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold transition-colors shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {historyLoading && !historyLoadedOnce ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#6B7280]">
                    <Loader2 className="w-5 h-5 animate-spin text-[#D90429]" />
                    Loading history...
                  </div>
                ) : historyItems.length === 0 ? (
                  <div className="py-10 text-center space-y-1">
                    <p className="text-sm font-semibold text-[#111827]">
                      No closed periods yet
                    </p>
                    <p className="text-xs text-[#6B7280]">
                      Once a period is closed, its statistics summary will
                      appear here.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-black/[0.08] text-xs font-semibold text-[#6B7280]">
                            <th className="py-2.5 pr-4 whitespace-nowrap">
                              Period Start
                            </th>
                            <th className="py-2.5 px-4 whitespace-nowrap">
                              Period End
                            </th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">
                              Visitors
                            </th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">
                              Successful Orders
                            </th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">
                              Cancelled Orders
                            </th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">
                              Total Orders
                            </th>
                            <th className="py-2.5 pl-4 whitespace-nowrap">
                              Closed At
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.05] text-sm">
                          {historyItems.map((item) => (
                            <tr
                              key={item.id}
                              className="hover:bg-[#F8F9FA] transition-colors"
                            >
                              <td className="py-3 pr-4 text-[#111827] tabular-nums whitespace-nowrap">
                                {formatDateTime(item.period_start)}
                              </td>
                              <td className="py-3 px-4 text-[#111827] tabular-nums whitespace-nowrap">
                                {formatDateTime(item.period_end)}
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-[#111827] tabular-nums">
                                {item.visitors_count.toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-emerald-700 tabular-nums">
                                {item.successful_orders_count.toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-[#D90429] tabular-nums">
                                {item.cancelled_orders_count.toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-[#111827] tabular-nums">
                                {item.total_orders_count.toLocaleString()}
                              </td>
                              <td className="py-3 pl-4 text-[#6B7280] tabular-nums whitespace-nowrap">
                                {formatDateTime(item.closed_at)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="md:hidden space-y-3">
                      {historyItems.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl border border-black/[0.08] bg-[#F8F9FA]/60 p-3.5 space-y-3"
                        >
                          <div className="space-y-1 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#6B7280]">
                                Period Start
                              </span>
                              <span className="font-medium text-[#111827] tabular-nums">
                                {formatDateTime(item.period_start)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#6B7280]">Period End</span>
                              <span className="font-medium text-[#111827] tabular-nums">
                                {formatDateTime(item.period_end)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#6B7280]">Closed At</span>
                              <span className="text-[#6B7280] tabular-nums">
                                {formatDateTime(item.closed_at)}
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-black/[0.06] text-xs">
                            <div>
                              <span className="text-[#6B7280] block">
                                Visitors
                              </span>
                              <span className="font-bold text-sm text-[#111827] tabular-nums">
                                {item.visitors_count.toLocaleString()}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#6B7280] block">
                                Total Orders
                              </span>
                              <span className="font-bold text-sm text-[#111827] tabular-nums">
                                {item.total_orders_count.toLocaleString()}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#6B7280] block">
                                Successful Orders
                              </span>
                              <span className="font-bold text-sm text-emerald-700 tabular-nums">
                                {item.successful_orders_count.toLocaleString()}
                              </span>
                            </div>
                            <div>
                              <span className="text-[#6B7280] block">
                                Cancelled Orders
                              </span>
                              <span className="font-bold text-sm text-[#D90429] tabular-nums">
                                {item.cancelled_orders_count.toLocaleString()}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
