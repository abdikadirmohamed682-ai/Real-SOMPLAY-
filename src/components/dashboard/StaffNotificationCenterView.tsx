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
    adminLabel: string;
    employeeLabel: string;
    icon: typeof ShieldCheck;
  }
> = {
  payment: {
    adminLabel: 'Payment Queue',
    employeeLabel: 'Payment Queue',
    icon: ShieldCheck,
  },
  shipping: {
    adminLabel: 'Shipping Queue',
    employeeLabel: 'Shipping Queue',
    icon: Truck,
  },
  refund: {
    adminLabel: 'Refund Requests',
    employeeLabel: 'Refund Requests',
    icon: RotateCcw,
  },
  support: {
    adminLabel: 'Support Tickets',
    employeeLabel: 'Support Tickets',
    icon: MessageSquare,
  },
  legacy: {
    adminLabel: 'Orders (Legacy)',
    employeeLabel: 'Legacy Archive',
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

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#D90429]/10 text-[#D90429] flex items-center justify-center shrink-0">
            <Inbox className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-extrabold text-[#111827] truncate">
              {mode === 'admin'
                ? 'Administrator Notification Center'
                : 'Employee Notification Center'}
            </h2>
            <p className="text-xs text-[#6B7280]">
              {unreadCount > 0
                ? `${unreadCount} unread notification${
                    unreadCount === 1 ? '' : 's'
                  } · ${notifications.length} active operational alert${
                    notifications.length === 1 ? '' : 's'
                  }`
                : notifications.length > 0
                  ? `All unread alerts reviewed · ${notifications.length} active operational item${
                      notifications.length === 1 ? '' : 's'
                    }`
                  : 'All caught up — no outstanding operational alerts right now.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#D90429]" />
              <span>Mark all read</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSecondaryOverview}
            className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 transition-colors"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>{mode === 'admin' ? 'Overview' : 'My Performance'}</span>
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
                className="bg-white rounded-2xl border border-black/[0.06] hover:border-[#D90429]/40 hover:bg-[#FAFAFB] p-3 text-left transition-colors flex items-center justify-between gap-2 min-w-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[#6B7280]">
                    <Icon className="w-3.5 h-3.5 text-[#D90429] shrink-0" />
                    <span className="text-[11px] font-semibold truncate">
                      {mode === 'admin' ? meta.adminLabel : meta.employeeLabel}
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
                  <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Unified Operational Notifications List */}
      <div className="bg-white rounded-2xl border border-black/[0.06] overflow-hidden">
        <div className="px-4 py-3 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-[#111827]">
            Operational Notifications ({notifications.length})
          </p>
          <span className="text-[11px] text-[#6B7280]">
            Click any notification to open full request details
          </span>
        </div>

        {notifications.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Inbox className="w-9 h-9 text-[#9CA3AF] mx-auto" />
            <p className="text-sm font-bold text-[#111827]">All caught up</p>
            <p className="text-xs text-[#6B7280] max-w-md mx-auto">
              New payment verification requests, shipping updates, code
              submissions, support tickets, and authorized alerts will appear here
              automatically in real time.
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
                  className={`w-full text-left px-4 py-3.5 transition-colors flex items-start gap-3 ${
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
                        className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#D90429] ring-2 ring-white"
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
                          {item.title}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[10px] font-semibold text-[#374151]">
                          {item.sectionLabel}
                        </span>
                        {item.priority === 'urgent' && (
                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-[#B91C1C] text-[10px] font-extrabold uppercase">
                            Urgent
                          </span>
                        )}
                        {item.priority === 'high' && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold uppercase">
                            Priority
                          </span>
                        )}
                        {isUnread && (
                          <span className="px-1.5 py-0.5 rounded bg-[#D90429] text-white text-[9.5px] font-bold uppercase">
                            New
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] text-[#6B7280] tabular-nums">
                          {formatShortTimestamp(item.timestamp)}
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#9CA3AF]" />
                      </div>
                    </div>

                    <p className="text-xs text-[#4B5563] mt-0.5 truncate">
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
