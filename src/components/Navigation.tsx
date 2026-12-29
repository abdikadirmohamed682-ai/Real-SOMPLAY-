import { memo } from 'react';
import {
  Bell,
  Briefcase,
  Home,
  LogOut,
  Megaphone,
  MessageCircle,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  User,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { AppRoute } from '../types/database';
import { Avatar } from './Avatar';
import { SomplayLogo } from './SomplayLogo';

import { formatBadgeCount } from '../services/staffNotifications';

interface NavigationProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onOpenSearch: () => void;
  onOpenNotifications: () => void;
  onOpenSettings: () => void;
  onOpenOrders: () => void;
  ordersOpen?: boolean;
  onOpenAuth?: (step: 'login' | 'signup') => void;
  unreadNotificationsCount: number;
  unreadMessagesCount: number;
  staffUnreadCount?: number;
  onOpenAdminCenter?: () => void;
  onOpenEmployeeCenter?: () => void;
  onOpenInfluencerCenter?: () => void;
  hideMobileChrome?: boolean;
}

export const MobileTopBar = memo(function MobileTopBar({
  activeRoute,
  onNavigate,
  onOpenSearch,
  onOpenNotifications,
  onOpenSettings,
  onOpenOrders,
  ordersOpen = false,
  unreadNotificationsCount,
  staffUnreadCount = 0,
  onOpenAdminCenter,
  onOpenEmployeeCenter,
  onOpenInfluencerCenter,
}: Pick<
  NavigationProps,
  | 'activeRoute'
  | 'onNavigate'
  | 'onOpenSearch'
  | 'onOpenNotifications'
  | 'onOpenSettings'
  | 'onOpenOrders'
  | 'ordersOpen'
  | 'unreadNotificationsCount'
  | 'staffUnreadCount'
  | 'onOpenAdminCenter'
  | 'onOpenEmployeeCenter'
  | 'onOpenInfluencerCenter'
>) {
  const { isAdmin, isEmployee, isStaffActive, isInfluencer } = useAuth();
  const staffBadgeText = formatBadgeCount(staffUnreadCount);

  return (
    <header className="md:hidden sticky top-0 z-30 bg-white border-b border-black/[0.06] pt-safe">
      <div className="h-14 px-2.5 min-[360px]:px-4 flex items-center justify-between gap-1.5 min-[360px]:gap-3">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center min-h-[44px] min-w-0 shrink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429] rounded-lg"
          aria-label="SOMPLAY Home"
        >
          <SomplayLogo />
        </button>

        <div className="flex items-center gap-0.5 min-[360px]:gap-1 shrink-0">
          {isAdmin && isStaffActive && (
            <button
              type="button"
              onClick={() =>
                onOpenAdminCenter
                  ? onOpenAdminCenter()
                  : onNavigate('admin_dashboard')
              }
              className={`relative min-h-[40px] min-w-[36px] min-[360px]:min-h-[44px] min-[360px]:min-w-[44px] flex items-center justify-center rounded-full transition-colors ${
                activeRoute === 'admin_dashboard'
                  ? 'bg-[#D90429]/10 text-[#D90429]'
                  : 'text-[#111827] hover:bg-[#F3F4F6]'
              }`}
              aria-label={
                staffBadgeText
                  ? `Administrator Notification Center (${staffBadgeText} unread)`
                  : 'Administrator Notification Center'
              }
              title="Administrator Notification Center"
            >
              <ShieldCheck className="w-5 h-5" strokeWidth={2} />
              {staffBadgeText && (
                <span className="absolute top-1 right-0.5 min-[360px]:top-1.5 min-[360px]:right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center leading-none">
                  {staffBadgeText}
                </span>
              )}
            </button>
          )}

          {isEmployee && isStaffActive && (
            <button
              type="button"
              onClick={() =>
                onOpenEmployeeCenter
                  ? onOpenEmployeeCenter()
                  : onNavigate('employee_dashboard')
              }
              className={`relative min-h-[40px] min-w-[36px] min-[360px]:min-h-[44px] min-[360px]:min-w-[44px] flex items-center justify-center rounded-full transition-colors ${
                activeRoute === 'employee_dashboard'
                  ? 'bg-[#D90429]/10 text-[#D90429]'
                  : 'text-[#111827] hover:bg-[#F3F4F6]'
              }`}
              aria-label={
                staffBadgeText
                  ? `Employee Notification Center (${staffBadgeText} unread)`
                  : 'Employee Notification Center'
              }
              title="Employee Notification Center"
            >
              <Briefcase className="w-5 h-5" strokeWidth={2} />
              {staffBadgeText && (
                <span className="absolute top-1 right-0.5 min-[360px]:top-1.5 min-[360px]:right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center leading-none">
                  {staffBadgeText}
                </span>
              )}
            </button>
          )}

          {isInfluencer && (
            <button
              type="button"
              onClick={() =>
                onOpenInfluencerCenter
                  ? onOpenInfluencerCenter()
                  : onNavigate('influencer_dashboard')
              }
              className={`min-h-[40px] min-w-[36px] min-[360px]:min-h-[44px] min-[360px]:min-w-[44px] flex items-center justify-center rounded-full transition-colors ${
                activeRoute === 'influencer_dashboard'
                  ? 'bg-[#D90429]/10 text-[#D90429]'
                  : 'text-[#111827] hover:bg-[#F3F4F6]'
              }`}
              aria-label="Influencer Dashboard"
              title="Influencer Dashboard"
            >
              <Megaphone className="w-5 h-5" strokeWidth={2} />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenOrders}
            className={`min-h-[40px] min-w-[36px] min-[360px]:min-h-[44px] min-[360px]:min-w-[44px] flex items-center justify-center rounded-full transition-colors ${
              ordersOpen
                ? 'bg-[#D90429]/10 text-[#D90429]'
                : 'text-[#111827] hover:bg-[#F3F4F6]'
            }`}
            aria-label="My Orders"
            aria-expanded={ordersOpen}
            title="My Orders"
          >
            <ShoppingBag className="w-5 h-5" strokeWidth={ordersOpen ? 2.4 : 2} />
          </button>

          {activeRoute === 'profile' ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="min-h-[40px] min-w-[36px] min-[360px]:min-h-[44px] min-[360px]:min-w-[44px] flex items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6] transition-colors"
              aria-label="Account Settings"
            >
              <Settings className="w-5 h-5" strokeWidth={2} />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onOpenSearch}
                className="min-h-[40px] min-w-[36px] min-[360px]:min-h-[44px] min-[360px]:min-w-[44px] flex items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6] transition-colors"
                aria-label="Search players and posts"
              >
                <Search className="w-5 h-5" strokeWidth={2} />
              </button>

              <button
                type="button"
                onClick={onOpenNotifications}
                className="relative min-h-[40px] min-w-[36px] min-[360px]:min-h-[44px] min-[360px]:min-w-[44px] flex items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6] transition-colors"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" strokeWidth={2} />
                {unreadNotificationsCount > 0 && (
                  <span className="absolute top-1.5 right-0.5 min-[360px]:top-2 min-[360px]:right-2 min-w-[17px] h-[17px] px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center leading-none">
                    {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                  </span>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
});

export const MobileBottomNav = memo(function MobileBottomNav({
  activeRoute,
  onNavigate,
  unreadMessagesCount,
}: Pick<
  NavigationProps,
  'activeRoute' | 'onNavigate' | 'unreadMessagesCount'
>) {
  return (
    <nav
      aria-label="Primary Mobile Navigation"
      className="md:hidden somplay-hide-on-keyboard fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-black/[0.08] pb-safe"
    >
      <div className="grid grid-cols-5 items-center h-16 px-1 min-[360px]:px-2">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeRoute === 'home' ? 'text-[#D90429]' : 'text-[#6B7280]'
          }`}
        >
          <Home
            className="w-[22px] h-[22px]"
            strokeWidth={activeRoute === 'home' ? 2.4 : 1.9}
            fill={activeRoute === 'home' ? 'currentColor' : 'none'}
          />
          <span className="text-[11px] font-medium leading-none">Home</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('friends')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeRoute === 'friends' ? 'text-[#D90429]' : 'text-[#6B7280]'
          }`}
        >
          <Users
            className="w-[22px] h-[22px]"
            strokeWidth={activeRoute === 'friends' ? 2.4 : 1.9}
          />
          <span className="text-[11px] font-medium leading-none">Friends</span>
        </button>

        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={() => onNavigate('create')}
            aria-label="Create Post"
            className="w-11 h-11 rounded-full bg-[#D90429] hover:bg-[#B80322] active:scale-95 text-white shadow-sm flex items-center justify-center transition-all"
          >
            <Plus className="w-6 h-6" strokeWidth={2.5} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('messages')}
          className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeRoute === 'messages' ? 'text-[#D90429]' : 'text-[#6B7280]'
          }`}
        >
          <div className="relative">
            <MessageCircle
              className="w-[22px] h-[22px]"
              strokeWidth={activeRoute === 'messages' ? 2.4 : 1.9}
            />
            {unreadMessagesCount > 0 && (
              <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center leading-none">
                {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
              </span>
            )}
          </div>
          <span className="text-[11px] font-medium leading-none">Messages</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('profile')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeRoute === 'profile' ? 'text-[#D90429]' : 'text-[#6B7280]'
          }`}
        >
          <User
            className="w-[22px] h-[22px]"
            strokeWidth={activeRoute === 'profile' ? 2.4 : 1.9}
          />
          <span className="text-[11px] font-medium leading-none">Profile</span>
        </button>
      </div>
    </nav>
  );
});

export const DesktopSidebar = memo(function DesktopSidebar({
  activeRoute,
  onNavigate,
  onOpenSearch,
  onOpenNotifications,
  onOpenSettings,
  onOpenOrders,
  ordersOpen = false,
  onOpenAuth,
  unreadNotificationsCount,
  unreadMessagesCount,
  staffUnreadCount = 0,
  onOpenAdminCenter,
  onOpenEmployeeCenter,
  onOpenInfluencerCenter,
}: Omit<NavigationProps, 'hideMobileChrome'>) {
  const {
    user,
    profile,
    logout,
    isAdmin,
    isEmployee,
    isStaffActive,
    isInfluencer,
  } = useAuth();

  const navItems: Array<{
    route: AppRoute;
    label: string;
    icon: typeof Home;
    badge?: number;
    onClick?: () => void;
  }> = [
    { route: 'home', label: 'Home', icon: Home },
    { route: 'friends', label: 'Friends', icon: Users },
    {
      route: 'messages',
      label: 'Messages',
      icon: MessageCircle,
      badge: unreadMessagesCount,
    },
    { route: 'profile', label: 'Profile', icon: User },
  ];

  if (isAdmin && isStaffActive) {
    navItems.push({
      route: 'admin_dashboard',
      label: 'Admin Panel',
      icon: ShieldCheck,
      badge: staffUnreadCount,
      onClick: onOpenAdminCenter,
    });
  } else if (isEmployee && isStaffActive) {
    navItems.push({
      route: 'employee_dashboard',
      label: 'Staff Desk',
      icon: Briefcase,
      badge: staffUnreadCount,
      onClick: onOpenEmployeeCenter,
    });
  }

  if (isInfluencer) {
    navItems.push({
      route: 'influencer_dashboard',
      label: 'Influencer',
      icon: Megaphone,
      onClick: onOpenInfluencerCenter,
    });
  }

  return (
    <aside className="hidden md:flex md:flex-col md:w-20 lg:w-64 shrink-0 sticky top-0 h-[100dvh] bg-white border-r border-black/[0.06] py-6 px-3 lg:px-5 justify-between">
      <div className="space-y-6">
        <div className="px-1 lg:px-2 flex flex-col lg:flex-row items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429] rounded-lg"
          >
            <span className="lg:hidden">
              <SomplayLogo compact />
            </span>
            <span className="hidden lg:inline-flex">
              <SomplayLogo />
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenOrders}
            aria-label="My Orders"
            aria-expanded={ordersOpen}
            title="My Orders"
            className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center transition-colors shrink-0 ${
              ordersOpen
                ? 'bg-[#D90429]/10 text-[#D90429]'
                : 'text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            <ShoppingBag className="w-5 h-5" strokeWidth={ordersOpen ? 2.4 : 1.9} />
          </button>
        </div>

        <nav aria-label="Primary Desktop Navigation" className="space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeRoute === item.route;
            return (
              <button
                key={item.route}
                type="button"
                onClick={() =>
                  item.onClick ? item.onClick() : onNavigate(item.route)
                }
                className={`w-full min-h-[46px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3.5 text-[15px] font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#D90429]/[0.07] text-[#D90429] font-semibold'
                    : 'text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827]'
                }`}
              >
                <div className="relative shrink-0">
                  <Icon
                    className="w-5 h-5"
                    strokeWidth={isActive ? 2.4 : 1.9}
                  />
                  {item.badge && item.badge > 0 ? (
                    <span className="lg:hidden absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </div>
                <span className="hidden lg:inline truncate">{item.label}</span>
                {item.badge && item.badge > 0 ? (
                  <span className="hidden lg:inline-flex ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-[#D90429] text-white text-xs font-semibold tabular-nums items-center justify-center">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}

          <button
            type="button"
            onClick={onOpenSearch}
            className="w-full min-h-[46px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3.5 text-[15px] font-medium text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors whitespace-nowrap"
          >
            <Search className="w-5 h-5 shrink-0" strokeWidth={1.9} />
            <span className="hidden lg:inline">Search</span>
          </button>

          <button
            type="button"
            onClick={onOpenNotifications}
            className="w-full min-h-[46px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3.5 text-[15px] font-medium text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors whitespace-nowrap"
          >
            <div className="relative shrink-0">
              <Bell className="w-5 h-5" strokeWidth={1.9} />
              {unreadNotificationsCount > 0 && (
                <span className="lg:hidden absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
                  {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                </span>
              )}
            </div>
            <span className="hidden lg:inline">Notifications</span>
            {unreadNotificationsCount > 0 && (
              <span className="hidden lg:inline-flex ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-[#D90429] text-white text-xs font-semibold tabular-nums items-center justify-center">
                {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full min-h-[46px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3.5 text-[15px] font-medium text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors whitespace-nowrap"
          >
            <Settings className="w-5 h-5 shrink-0" strokeWidth={1.9} />
            <span className="hidden lg:inline">Settings</span>
          </button>
        </nav>

        <div className="pt-1">
          <button
            type="button"
            onClick={() => onNavigate('create')}
            className="w-full min-h-[46px] px-3 lg:px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors whitespace-nowrap"
          >
            <Plus className="w-5 h-5 shrink-0" strokeWidth={2.4} />
            <span className="hidden lg:inline">Create Post</span>
          </button>
        </div>
      </div>

      {user && profile ? (
        <div className="pt-4 border-t border-black/[0.06] flex items-center justify-center lg:justify-between gap-2">
          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className="flex items-center gap-2.5 min-w-0 text-left rounded-xl p-1 hover:bg-[#F3F4F6] transition-colors"
          >
            <Avatar src={profile.avatar_url} name={profile.username} size="sm" />
            <div className="hidden lg:block min-w-0">
              <p className="text-sm font-semibold text-[#111827] truncate">
                {profile.username}
              </p>
              <p className="text-xs text-[#6B7280] truncate">
                @{profile.username}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => void logout()}
            title="Log out"
            aria-label="Log out"
            className="hidden lg:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#6B7280] hover:text-[#D90429] hover:bg-[#F3F4F6] transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      ) : onOpenAuth ? (
        <div className="pt-4 border-t border-black/[0.06] space-y-2">
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <span className="lg:hidden">In</span>
            <span className="hidden lg:inline">Log In</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('signup')}
            className="hidden lg:flex w-full min-h-[42px] px-3 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-semibold items-center justify-center transition-colors whitespace-nowrap"
          >
            Create Account
          </button>
        </div>
      ) : null}
    </aside>
  );
});
