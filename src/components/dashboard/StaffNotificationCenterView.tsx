import {
  CheckCheck,
  ChevronRight,
  Inbox,
  LayoutDashboard,
  MessageSquare,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';
import type { DashboardMessageKey } from '../../i18n/dashboard';
import {
  formatBadgeCount,
  formatShortTimestamp,
  type StaffNotificationItem,
  type StaffOperationalDomain,
  type StaffSectionBadgeCounts,
} from '../../services/staffNotifications';

interface StaffNotificationCenterViewProps {
  mode: 'admin' | 'employee';
  notifications: StaffNotificationItem[];
  readIds: Set<string>;
  sectionBadges: StaffSectionBadgeCounts;
  access: {
    canPayment: boolean;
    canShipping: boolean;
    canRefund: boolean;
    canSupport: boolean;
    canLegacy: boolean;
  };
  onSelectNotification: (item: StaffNotificationItem) => void;
  onOpenDomain: (domain: StaffOperationalDomain) => void;
  onMarkAllRead: () => void;
  onOpenSecondaryOverview: () => void;
}

const DOMAIN_META: Record<
  StaffOperationalDomain,
  {
    adminLabelKey: DashboardMessageKey;
    employeeLabelKey: DashboardMessageKey;
    icon: typeof ShieldCheck;
  }
> = {
  payment: {
    adminLabelKey: 'notifSectionPayment',
    employeeLabelKey: 'notifSectionPayment',
    icon: ShieldCheck,
  },
  shipping: {
    adminLabelKey: 'notifSectionShipping',
    employeeLabelKey: 'notifSectionShipping',
    icon: Truck,
  },
  refund: {
    adminLabelKey: 'notifSectionRefund',
    employeeLabelKey: 'notifSectionRefund',
    icon: RotateCcw,
  },
  support: {
    adminLabelKey: 'notifSectionSupport',
    employeeLabelKey: 'notifSectionSupport',
    icon: MessageSquare,
  },
  legacy: {
    adminLabelKey: 'adminSectionOrdersLegacy',
    employeeLabelKey: 'notifSectionLegacy',
    icon: ShoppingBag,
  },
};

export function StaffNotificationCenterView({
  mode,
  notifications,
  readIds,
  sectionBadges,
  access,
  onSelectNotification,
  onOpenDomain,
  onMarkAllRead,
  onOpenSecondaryOverview,
}: StaffNotificationCenterViewProps) {
  const { td, locale } = useDashboardI18n(mode);

  const unreadCount = notifications.reduce(
    (acc, item) => acc + (readIds.has(item.id) ? 0 : 1),
    0
  );

  const authorizedDomains: StaffOperationalDomain[] = [
    ...(access.canPayment ? (['payment'] as const) : []),
    ...(access.canShipping ? (['shipping'] as const) : []),
    ...(access.canRefund ? (['refund'] as const) : []),
    ...(access.canSupport ? (['support'] as const) : []),
    ...(access.canLegacy ? (['legacy'] as const) : []),
  ];

  const headerSubtitle =
    unreadCount > 0
      ? td('notifHeaderSubtitleUnread', {
          unreadCount,
          unreadWord:
            unreadCount === 1
              ? td('notifUnreadWordSingular')
              : td('notifUnreadWordPlural'),
          totalCount: notifications.length,
          alertWord:
            notifications.length === 1
              ? td('notifAlertWordSingular')
              : td('notifAlertWordPlural'),
        })
      : notifications.length > 0
        ? td('notifHeaderSubtitleReviewed', {
            totalCount: notifications.length,
            itemWord:
              notifications.length === 1
                ? td('notifItemWordSingular')
                : td('notifItemWordPlural'),
          })
        : td('notifHeaderSubtitleCaughtUp');

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#D90429]/10 text-[#D90429] flex items-center justify-center shrink-0">
            <Inbox className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-extrabold text-[#111827] truncate">
              {mode === 'admin' ? td('notifHeaderAdmin') : td('notifHeaderStaff')}
            </h2>
            <p className="text-xs text-[#6B7280]">{headerSubtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="min-h-[40px] sm:min-h-[36px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#D90429]" />
              <span>{td('notifMarkAllReadLower')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSecondaryOverview}
            className="min-h-[40px] sm:min-h-[36px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 transition-colors"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>
              {mode === 'admin'
                ? td('notifOverviewBtn')
                : td('notifMyPerformanceBtn')}
            </span>
          </button>
        </div>
      </div>

      {/* Authorized Section Queues Summary */}
      {authorizedDomains.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {authorizedDomains.map((domain) => {
            const meta = DOMAIN_META[domain];
            const Icon = meta.icon;
            const outstanding = sectionBadges[domain];
            const badgeText = formatBadgeCount(outstanding);
            return (
              <button
                key={domain}
                type="button"
                onClick={() => onOpenDomain(domain)}
                className="bg-white rounded-2xl border border-black/[0.08] hover:border-[#D90429]/40 hover:bg-[#FAFAFB] p-3 text-start transition-colors flex items-center justify-between gap-2 min-w-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[#6B7280]">
                    <Icon className="w-3.5 h-3.5 text-[#D90429] shrink-0" />
                    <span className="text-[11px] font-semibold truncate">
                      {mode === 'admin'
                        ? td(meta.adminLabelKey)
                        : td(meta.employeeLabelKey)}
                    </span>
                  </div>
                  <p className="font-display text-lg font-extrabold text-[#111827] mt-1 tabular-nums">
                    {outstanding}
                  </p>
                </div>
                {badgeText ? (
                  <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#D90429] text-white text-[11px] font-bold tabular-nums flex items-center justify-center shrink-0">
                    {badgeText}
                  </span>
                ) : (
                  <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0 rtl:rotate-180" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Unified Operational Notifications List */}
      <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        <div className="px-4 py-3 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-[#111827]">
            {td('notifOperationalListTitle', { count: notifications.length })}
          </p>
          <span className="text-[11px] text-[#6B7280]">
            {td('notifClickOpenHint')}
          </span>
        </div>

        {notifications.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Inbox className="w-9 h-9 text-[#9CA3AF] mx-auto" />
            <p className="text-sm font-bold text-[#111827]">
              {td('notifAllCaughtUpTitle')}
            </p>
            <p className="text-xs text-[#6B7280] max-w-md mx-auto">
              {td('notifAllCaughtUpBody')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.05]">
            {notifications.map((item) => {
              const Icon = DOMAIN_META[item.domain].icon;
              const isUnread = !readIds.has(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectNotification(item)}
                  className={`w-full text-start px-4 py-3.5 transition-colors flex items-start gap-3 ${
                    isUnread
                      ? 'bg-[#D90429]/[0.03] hover:bg-[#D90429]/[0.06]'
                      : 'bg-white hover:bg-[#FAFAFB] opacity-80'
                  }`}
                >
                  <div className="relative mt-0.5 w-9 h-9 rounded-xl bg-white border border-black/[0.08] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-[#D90429]" />
                    {isUnread && (
                      <span
                        aria-hidden="true"
                        className="absolute -top-1 -end-1 w-2.5 h-2.5 rounded-full bg-[#D90429] ring-2 ring-white"
                      />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span
                          className={`text-xs ${
                            isUnread
                              ? 'font-extrabold text-[#111827]'
                              : 'font-semibold text-[#374151]'
                          }`}
                        >
                          {item.titleKey ? td(item.titleKey) : item.title}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[10px] font-semibold text-[#374151]">
                          {item.sectionKey
                            ? td(item.sectionKey)
                            : item.sectionLabel}
                        </span>
                        {item.priority === 'urgent' && (
                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-[#B91C1C] text-[10px] font-extrabold uppercase">
                            {td('notifUrgentBadge')}
                          </span>
                        )}
                        {item.priority === 'high' && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold uppercase">
                            {td('notifPriorityBadge')}
                          </span>
                        )}
                        {isUnread && (
                          <span className="px-1.5 py-0.5 rounded bg-[#D90429] text-white text-[9.5px] font-bold uppercase">
                            {td('notifNewBadge')}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] text-[#6B7280] tabular-nums">
                          {formatShortTimestamp(item.timestamp, locale)}
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#9CA3AF] rtl:rotate-180" />
                      </div>
                    </div>

                    <p
                      dir="ltr"
                      className="text-xs text-[#4B5563] mt-0.5 truncate rtl:text-right"
                    >
                      {item.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
