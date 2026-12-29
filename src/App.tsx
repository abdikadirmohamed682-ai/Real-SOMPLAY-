import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState } from 'react';
import type { AuthPromptStep } from './components/AuthPromptModal';
import { Avatar } from './components/Avatar';
import {
  ModalLoadingFallback,
  RouteLoadingFallback,
} from './components/LoadingFallback';
import {
  DesktopSidebar,
  MobileBottomNav,
  MobileTopBar,
} from './components/Navigation';
import { SomplayLogo } from './components/SomplayLogo';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  LanguageProvider,
  useCustomerI18n,
  useLanguage,
} from './context/LanguageContext';
import {
  StaffNotificationsProvider,
  useStaffNotifications,
} from './context/StaffNotificationsContext';
import { isSupabaseConfigured } from './lib/supabase';
import { useVisualViewport } from './hooks/useVisualViewport';
import { HomePage } from './pages/HomePage';
import {
  buildAdminDashboardSearch,
  buildEmployeeDashboardSearch,
  commitDashboardSearch,
} from './services/dashboardUrlState';
import type { PurchaseAuthRequestInput } from './components/coins/CoinsPacksSection';
import {
  buildPurchaseAuthReason,
  createPendingPurchaseIntent,
  type PendingPurchaseIntent,
} from './lib/purchaseIntent';
import {
  applyPageSeo,
  getCanonicalPathForState,
  getPageSeoMeta,
  parseInitialPathRoute,
  setDynamicJsonLd,
  syncBrowserUrlPath,
} from './lib/seo';
import { recordReferralVisitFromUrl } from './lib/referralTracking';

const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({
    default: m.AdminDashboardPage,
  }))
);
const EmployeeDashboardPage = lazy(() =>
  import('./pages/EmployeeDashboardPage').then((m) => ({
    default: m.EmployeeDashboardPage,
  }))
);
const InfluencerDashboardPage = lazy(() =>
  import('./pages/InfluencerDashboardPage').then((m) => ({
    default: m.InfluencerDashboardPage,
  }))
);
const CoinsPacksAdminPage = lazy(() =>
  import('./pages/CoinsPacksAdminPage').then((m) => ({
    default: m.CoinsPacksAdminPage,
  }))
);
const PlayerTrainingAdminPage = lazy(() =>
  import('./pages/PlayerTrainingAdminPage').then((m) => ({
    default: m.PlayerTrainingAdminPage,
  }))
);
const CoinsPacksCategoryPage = lazy(() =>
  import('./pages/CoinsPacksCategoryPage').then((m) => ({
    default: m.CoinsPacksCategoryPage,
  }))
);
const PlayerDetailPage = lazy(() =>
  import('./pages/PlayerDetailPage').then((m) => ({
    default: m.PlayerDetailPage,
  }))
);
const FriendsPage = lazy(() =>
  import('./pages/FriendsPage').then((m) => ({
    default: m.FriendsPage,
  }))
);
const CreatePostPage = lazy(() =>
  import('./pages/CreatePostPage').then((m) => ({
    default: m.CreatePostPage,
  }))
);
const MessagesPage = lazy(() =>
  import('./pages/MessagesPage').then((m) => ({
    default: m.MessagesPage,
  }))
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({
    default: m.ProfilePage,
  }))
);
const AuthPage = lazy(() =>
  import('./pages/AuthPage').then((m) => ({
    default: m.AuthPage,
  }))
);
const CompleteProfilePage = lazy(() =>
  import('./pages/CompleteProfilePage').then((m) => ({
    default: m.CompleteProfilePage,
  }))
);
const CustomerOrderTrackingModal = lazy(() =>
  import('./components/coins/CustomerOrderTrackingModal').then((m) => ({
    default: m.CustomerOrderTrackingModal,
  }))
);
const CommentsDrawer = lazy(() =>
  import('./components/CommentsDrawer').then((m) => ({
    default: m.CommentsDrawer,
  }))
);
const NotificationsDrawer = lazy(() =>
  import('./components/NotificationsDrawer').then((m) => ({
    default: m.NotificationsDrawer,
  }))
);
const SearchModal = lazy(() =>
  import('./components/SearchModal').then((m) => ({
    default: m.SearchModal,
  }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({
    default: m.SettingsModal,
  }))
);
const AuthPromptModal = lazy(() =>
  import('./components/AuthPromptModal').then((m) => ({
    default: m.AuthPromptModal,
  }))
);
import {
  type EligibleFriend,
  getDesktopFriendsSidebar,
} from './services/friends';
import {
  getOrCreateDirectConversation,
  getUnreadMessagesCount,
  subscribeToInboxUpdates,
  type InboxUpdateMeta,
} from './services/messages';
import {
  getUnreadNotificationCount,
  subscribeToNotifications,
} from './services/notifications';
import {
  clearSelectedOrderInUi,
  getOrdersModalOpenSession,
  setOrdersModalOpenSession,
} from './services/orderUiPersistence';
import { schedulePredictiveTrainingPreload } from './services/playerTrainingPreload';
import type {
  AppRoute,
  HomeFeedTab,
  PostWithRelations,
  Profile,
} from './types/database';

interface PendingAuthPrompt {
  reason: string;
  initialStep: AuthPromptStep;
  onSuccess?: (userId: string) => void | Promise<void>;
}

const DesktopRightPanel = memo(function DesktopRightPanel({
  onOpenProfile,
  onNavigateFriends,
}: {
  onOpenProfile: (userId: string) => void;
  onNavigateFriends: () => void;
}) {
  const { user } = useAuth();
  const { tc } = useCustomerI18n();
  const [friends, setFriends] = useState<EligibleFriend[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [isDesktopXl, setIsDesktopXl] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 1280px)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(min-width: 1280px)');
    setIsDesktopXl(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsDesktopXl(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const loadPanel = useCallback(async () => {
    if (!isSupabaseConfigured || !user || !isDesktopXl) {
      setFriends([]);
      setPendingCount(0);
      return;
    }
    try {
      const summary = await getDesktopFriendsSidebar(user.id, 4);
      setFriends(summary.friends);
      setPendingCount(summary.pendingCount);
    } catch {
      // Ignore silent sidebar refresh failures
    }
  }, [user, isDesktopXl]);

  useEffect(() => {
    void loadPanel();
  }, [loadPanel]);

  if (!user || (pendingCount === 0 && friends.length === 0)) {
    return null;
  }

  return (
    <aside className="hidden xl:block w-80 shrink-0 py-6 pr-6 space-y-4">
      {pendingCount > 0 && (
        <button
          type="button"
          onClick={onNavigateFriends}
          className="w-full bg-white rounded-2xl border border-black/[0.06] p-4 text-left hover:bg-[#F8F9FA] transition-colors flex items-center justify-between"
        >
          <div>
            <p className="font-display text-sm font-bold text-[#111827]">
              Friend Requests
            </p>
            <p className="text-xs text-[#6B7280] tabular-nums">
              {tc('desktopPendingRequests', {
                count: pendingCount,
                noun:
                  pendingCount === 1
                    ? tc('desktopPendingRequestSingular')
                    : tc('desktopPendingRequestPlural'),
              })}
            </p>
          </div>
          <span className="min-w-[24px] h-6 px-2 rounded-full bg-[#D90429] text-white text-xs font-bold tabular-nums flex items-center justify-center">
            {pendingCount}
          </span>
        </button>
      )}

      {friends.length > 0 && (
        <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              Friends
            </h2>
            <button
              type="button"
              onClick={onNavigateFriends}
              className="text-xs font-medium text-[#6B7280] hover:text-[#111827]"
            >
              See all
            </button>
          </div>

          <div className="space-y-2.5">
            {friends.map(({ profile: friend }) => (
              <button
                key={friend.id}
                type="button"
                onClick={() => onOpenProfile(friend.id)}
                className="w-full flex items-center gap-2.5 min-w-0 text-left group py-0.5"
              >
                <Avatar
                  src={friend.avatar_url}
                  name={friend.username}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="font-display text-sm font-bold text-[#111827] truncate group-hover:underline">
                    {friend.username}
                  </p>
                  <p className="text-xs text-[#6B7280] truncate">
                    @{friend.username}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
});

function getDashboardRouteFromUrl():
  | 'admin_dashboard'
  | 'employee_dashboard'
  | 'influencer_dashboard'
  | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const routeParam = params.get('route') ?? params.get('view') ?? params.get('panel');
  if (routeParam === 'admin_dashboard' || routeParam === 'admin') {
    return 'admin_dashboard';
  }
  if (routeParam === 'employee_dashboard' || routeParam === 'employee') {
    return 'employee_dashboard';
  }
  if (routeParam === 'influencer_dashboard' || routeParam === 'influencer') {
    return 'influencer_dashboard';
  }
  return null;
}

function getPlayerIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const value = new URLSearchParams(window.location.search).get('player');
  return value && value.trim() ? value.trim() : null;
}

function updatePlayerQueryParam(playerId: string | null) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (playerId) {
    url.searchParams.set('player', playerId);
  } else {
    url.searchParams.delete('player');
  }
  const nextUrl = `${url.pathname}${url.search}${url.hash}`;
  window.history.pushState({ playerId }, '', nextUrl);
}

function clearDashboardQueryParams() {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of [
    'route',
    'view',
    'panel',
    'section',
    'tab',
    'record',
    'bucket',
  ]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }
}

interface MainShellProps {
  pendingPurchase: PendingPurchaseIntent | null;
  onSetPendingPurchase: (intent: PendingPurchaseIntent) => void;
  onConsumePendingPurchase: (intentId: string) => void;
  onCancelPendingPurchase: () => void;
}

function MainShell({
  pendingPurchase,
  onSetPendingPurchase,
  onConsumePendingPurchase,
  onCancelPendingPurchase,
}: MainShellProps) {
  const {
    user,
    isTrainingStaff,
    isAdmin,
    isEmployee,
    isStaffActive,
    isInfluencer,
  } = useAuth();
  const { setActiveScope } = useLanguage();
  const { lang: customerLang, tc } = useCustomerI18n();
  const { hasStaffAccess, unreadNotificationsCount: staffUnreadCount } =
    useStaffNotifications();
  const [initialPlayerId] = useState<string | null>(() => getPlayerIdFromUrl());
  const [initialDashboardRoute] = useState<
    'admin_dashboard' | 'employee_dashboard' | 'influencer_dashboard' | null
  >(() => getDashboardRouteFromUrl());
  const [initialPathRoute] = useState(() => parseInitialPathRoute());
  const [route, setRoute] = useState<AppRoute>(() =>
    pendingPurchase
      ? pendingPurchase.route
      : initialPlayerId
        ? 'player_detail'
        : initialDashboardRoute
          ? initialDashboardRoute
          : initialPathRoute
            ? initialPathRoute.route
            : 'home'
  );
  const [adminCenterLaunchNonce, setAdminCenterLaunchNonce] = useState(0);
  const [employeeCenterLaunchNonce, setEmployeeCenterLaunchNonce] = useState(0);
  const [homeTab, setHomeTab] = useState<HomeFeedTab>(() =>
    pendingPurchase
      ? pendingPurchase.homeTab
      : initialPlayerId
        ? 'player_training'
        : initialPathRoute
          ? initialPathRoute.homeTab
          : 'community'
  );
  const [selectedTrainingPlayerId, setSelectedTrainingPlayerId] = useState<
    string | null
  >(initialPlayerId);
  const [adminInitialPlayerId, setAdminInitialPlayerId] = useState<
    string | null
  >(null);
  const [viewedProfileId, setViewedProfileId] = useState<string | null>(null);
  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(null);
  const [createFocusImage, setCreateFocusImage] = useState(false);
  const [feedRefreshKey, setFeedRefreshKey] = useState(0);
  const [communityVisitKey, setCommunityVisitKey] = useState(0);
  const [inboxSyncSignal, setInboxSyncSignal] = useState<{
    seq: number;
    meta?: InboxUpdateMeta;
  }>({ seq: 0 });
  const [commentCountDelta, setCommentCountDelta] = useState<{
    postId: string;
    delta: number;
    seq: number;
  } | null>(null);
  const routeRef = useRef(route);
  routeRef.current = route;


  // Overlays
  const currentUserId = user?.id ?? null;
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ordersModalOpen, setOrdersModalOpen] = useState(() =>
    getOrdersModalOpenSession(currentUserId)
  );
  const [hasOpenedOrdersModal, setHasOpenedOrdersModal] = useState(() =>
    getOrdersModalOpenSession(currentUserId)
  );
  const [ordersOpenRequestSeq, setOrdersOpenRequestSeq] = useState(0);
  const [activeCommentPost, setActiveCommentPost] =
    useState<PostWithRelations | null>(null);
  const [authPrompt, setAuthPrompt] = useState<PendingAuthPrompt | null>(null);

  useEffect(() => {
    const shouldRestoreOpen = getOrdersModalOpenSession(currentUserId);
    if (shouldRestoreOpen) {
      setHasOpenedOrdersModal(true);
      setOrdersModalOpen(true);
    } else {
      setOrdersModalOpen(false);
    }
  }, [currentUserId]);

  // Real unread badges (only fetched for authenticated users)
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const unreadInFlightRef = useRef<Promise<void> | null>(null);
  const unreadDebounceTimerRef = useRef<number | null>(null);

  const refreshUnreadCounts = useCallback(async () => {
    if (!user) {
      setUnreadNotificationsCount(0);
      setUnreadMessagesCount(0);
      return;
    }
    if (unreadInFlightRef.current) {
      return unreadInFlightRef.current;
    }
    const task = (async () => {
      try {
        const [notifCount, msgCount] = await Promise.all([
          getUnreadNotificationCount(user.id),
          getUnreadMessagesCount(user.id),
        ]);
        setUnreadNotificationsCount(notifCount);
        setUnreadMessagesCount(msgCount);
      } catch {
        // Ignore silent count refresh errors
      } finally {
        unreadInFlightRef.current = null;
      }
    })();
    unreadInFlightRef.current = task;
    return task;
  }, [user]);

  const scheduleUnreadRefresh = useCallback(() => {
    if (unreadDebounceTimerRef.current !== null) {
      window.clearTimeout(unreadDebounceTimerRef.current);
    }
    unreadDebounceTimerRef.current = window.setTimeout(() => {
      unreadDebounceTimerRef.current = null;
      void refreshUnreadCounts();
    }, 300);
  }, [refreshUnreadCounts]);

  useEffect(() => {
    void refreshUnreadCounts();
  }, [refreshUnreadCounts]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    return schedulePredictiveTrainingPreload({ enabled: true });
  }, []);

  useEffect(() => {
    if (!user) return;
    const unsubscribeNotifications = subscribeToNotifications(
      user.id,
      scheduleUnreadRefresh
    );
    const unsubscribeInbox = subscribeToInboxUpdates(user.id, (meta) => {
      if (routeRef.current === 'messages') {
        setInboxSyncSignal((prev) => ({ seq: prev.seq + 1, meta }));
        return;
      }
      if (meta?.senderId && meta.senderId === user.id) {
        return;
      }
      scheduleUnreadRefresh();
    });
    return () => {
      if (unreadDebounceTimerRef.current !== null) {
        window.clearTimeout(unreadDebounceTimerRef.current);
        unreadDebounceTimerRef.current = null;
      }
      unsubscribeNotifications();
      unsubscribeInbox();
    };
  }, [user, scheduleUnreadRefresh]);

  const pendingPurchaseRef = useRef(pendingPurchase);
  pendingPurchaseRef.current = pendingPurchase;

  useEffect(() => {
    if (!user || !pendingPurchase) return;
    if (routeRef.current !== pendingPurchase.route) {
      setRoute(pendingPurchase.route);
    }
    if (pendingPurchase.route === 'home') {
      setHomeTab(pendingPurchase.homeTab);
    }
  }, [user, pendingPurchase]);

  const requireAuth = useCallback(
    (
      reason: string,
      onSuccess?: (userId: string) => void | Promise<void>,
      initialStep: AuthPromptStep = 'choose'
    ) => {
      setAuthPrompt({ reason, initialStep, onSuccess });
    },
    []
  );

  const requirePurchaseAuth = useCallback(
    (input: PurchaseAuthRequestInput) => {
      const intent = createPendingPurchaseIntent({
        product: input.product,
        route: input.route,
        homeTab: 'coins_packs',
        platform: input.platform,
        step: input.step,
        walletId: input.walletId,
        senderPhone: input.senderPhone,
      });
      onSetPendingPurchase(intent);
      setAuthPrompt({
        reason: buildPurchaseAuthReason(input.product, customerLang),
        initialStep: 'choose',
      });
    },
    [onSetPendingPurchase, customerLang]
  );

  const openDirectAuth = useCallback(
    (step: 'login' | 'signup') => {
      setAuthPrompt({
        reason: tc('authReasonAccessAccount'),
        initialStep: step,
      });
    },
    [tc]
  );

  useEffect(() => {
    const handlePopState = () => {
      const playerId = getPlayerIdFromUrl();
      if (playerId) {
        setSelectedTrainingPlayerId(playerId);
        setHomeTab('player_training');
        setRoute('player_detail');
        return;
      }
      const dashRoute = getDashboardRouteFromUrl();
      setSelectedTrainingPlayerId(null);
      if (
        dashRoute === 'admin_dashboard' ||
        dashRoute === 'employee_dashboard' ||
        dashRoute === 'influencer_dashboard'
      ) {
        setRoute(dashRoute);
        return;
      }
      const pathRoute = parseInitialPathRoute();
      if (pathRoute) {
        setHomeTab(pathRoute.homeTab);
        setRoute(pathRoute.route);
        return;
      }
      setRoute((current) =>
        current === 'player_detail' ||
        current === 'admin_dashboard' ||
        current === 'employee_dashboard' ||
        current === 'influencer_dashboard' ||
        current === 'coins_packs_coins' ||
        current === 'coins_packs_discount' ||
        current === 'coins_packs_player' ||
        current === 'friends'
          ? 'home'
          : current
      );
      if (window.location.pathname === '/' || window.location.pathname === '') {
        setHomeTab('community');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleOpenTrainingPlayer = useCallback((playerId: string) => {
    setSelectedTrainingPlayerId(playerId);
    setHomeTab('player_training');
    setRoute('player_detail');
    updatePlayerQueryParam(playerId);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleExitTrainingPlayer = useCallback(() => {
    setSelectedTrainingPlayerId(null);
    setHomeTab('player_training');
    setRoute('home');
    if (getPlayerIdFromUrl()) {
      updatePlayerQueryParam(null);
    }
  }, []);

  const handleOpenTrainingAdmin = useCallback(
    (playerId?: string) => {
      if (!user || !isTrainingStaff) return;
      if (getPlayerIdFromUrl()) {
        updatePlayerQueryParam(null);
      }
      setAdminInitialPlayerId(playerId ?? null);
      setRoute('player_training_admin');
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [user, isTrainingStaff]
  );

  const handleOpenAdminCenter = useCallback(() => {
    if (!user || !isAdmin || !isStaffActive) return;
    if (getPlayerIdFromUrl()) {
      updatePlayerQueryParam(null);
    }
    if (typeof window !== 'undefined') {
      commitDashboardSearch(
        buildAdminDashboardSearch(window.location.search, {
          section: 'notifications',
          recordId: null,
          shippingBucket: null,
        }),
        'push'
      );
    }
    setRoute('admin_dashboard');
    setAdminCenterLaunchNonce((n) => n + 1);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [user, isAdmin, isStaffActive]);

  const handleOpenEmployeeCenter = useCallback(() => {
    if (!user || (!isEmployee && !isAdmin) || !isStaffActive) return;
    if (getPlayerIdFromUrl()) {
      updatePlayerQueryParam(null);
    }
    if (typeof window !== 'undefined') {
      commitDashboardSearch(
        buildEmployeeDashboardSearch(window.location.search, {
          tab: 'notifications',
          recordId: null,
          shippingBucket: null,
        }),
        'push'
      );
    }
    setRoute('employee_dashboard');
    setEmployeeCenterLaunchNonce((n) => n + 1);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [user, isEmployee, isAdmin, isStaffActive]);

  const handleOpenInfluencerCenter = useCallback(() => {
    if (!user || !isInfluencer) return;
    if (getPlayerIdFromUrl()) {
      updatePlayerQueryParam(null);
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      for (const key of ['view', 'panel', 'section', 'tab', 'record', 'bucket']) {
        url.searchParams.delete(key);
      }
      url.searchParams.set('route', 'influencer_dashboard');
      window.history.pushState(
        {},
        '',
        `${url.pathname}${url.search}${url.hash}`
      );
    }
    setRoute('influencer_dashboard');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [user, isInfluencer]);

  const handleNavigate = useCallback(
    (nextRoute: AppRoute) => {
      if (nextRoute === 'create' && !user) {
        requireAuth(tc('authReasonCreatePost'), () => {
          setCreateFocusImage(false);
          setRoute('create');
        });
        return;
      }

      if (nextRoute === 'player_training_admin' && (!user || !isTrainingStaff)) {
        return;
      }

      if (nextRoute === 'admin_dashboard') {
        handleOpenAdminCenter();
        return;
      }

      if (nextRoute === 'employee_dashboard') {
        handleOpenEmployeeCenter();
        return;
      }

      if (nextRoute === 'influencer_dashboard') {
        handleOpenInfluencerCenter();
        return;
      }

      if (
        nextRoute === 'coins_packs_admin' &&
        (!user || !isAdmin || !isStaffActive)
      ) {
        return;
      }

      if (nextRoute !== 'player_detail' && getPlayerIdFromUrl()) {
        updatePlayerQueryParam(null);
      }

      clearDashboardQueryParams();

      setRoute(nextRoute);
      if (nextRoute === 'profile') {
        setViewedProfileId(null);
      }
      if (nextRoute !== 'messages') {
        setSelectedConversationId(null);
      }
      if (nextRoute !== 'create') {
        setCreateFocusImage(false);
      }
    },
    [
      user,
      isTrainingStaff,
      isAdmin,
      isStaffActive,
      requireAuth,
      tc,
      handleOpenAdminCenter,
      handleOpenEmployeeCenter,
      handleOpenInfluencerCenter,
    ]
  );

  const handleOpenProfile = useCallback(
    (userId: string) => {
      if (getPlayerIdFromUrl()) {
        updatePlayerQueryParam(null);
      }
      if (user && userId === user.id) {
        setViewedProfileId(null);
      } else {
        setViewedProfileId(userId);
      }
      setRoute('profile');
    },
    [user]
  );

  const handleOpenCreate = useCallback(
    (focusImage = false) => {
      if (!user) {
        requireAuth(tc('authReasonCreatePost'), () => {
          setCreateFocusImage(focusImage);
          setRoute('create');
        });
        return;
      }
      setCreateFocusImage(focusImage);
      setRoute('create');
    },
    [user, requireAuth, tc]
  );

  const handleStartMessage = useCallback(
    async (targetUser: Profile) => {
      if (!user) {
        requireAuth(tc('authReasonMessages'), async () => {
          const convId = await getOrCreateDirectConversation(targetUser.id);
          setSelectedConversationId(convId);
          setRoute('messages');
        });
        return;
      }
      const convId = await getOrCreateDirectConversation(targetUser.id);
      setSelectedConversationId(convId);
      setRoute('messages');
    },
    [user, requireAuth, tc]
  );

  const handleOpenNotifications = useCallback(() => {
    if (!user) {
      requireAuth(tc('authReasonNotifications'), () => {
        setNotificationsOpen(true);
      });
      return;
    }
    setNotificationsOpen(true);
  }, [user, requireAuth, tc]);

  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const handleOpenSearch = useCallback(() => setSearchOpen(true), []);
  const handleCloseSearch = useCallback(() => setSearchOpen(false), []);
  const handleOpenOrders = useCallback(() => {
    clearSelectedOrderInUi(currentUserId);
    setOrdersOpenRequestSeq((s) => s + 1);
    setHasOpenedOrdersModal(true);
    setOrdersModalOpen(true);
    setOrdersModalOpenSession(currentUserId, true);
  }, [currentUserId]);
  const handleCloseOrders = useCallback(() => {
    setOrdersModalOpen(false);
    setOrdersModalOpenSession(currentUserId, false);
  }, [currentUserId]);
  const handleOpenComments = useCallback(
    (post: PostWithRelations) => setActiveCommentPost(post),
    []
  );
  const handleNavigateFriends = useCallback(
    () => handleNavigate('friends'),
    [handleNavigate]
  );
  const handleOpenCoinsCategory = useCallback(
    (category: 'discount' | 'coins' | 'player') => {
      setHomeTab('coins_packs');
      setRoute(
        category === 'discount'
          ? 'coins_packs_discount'
          : category === 'coins'
            ? 'coins_packs_coins'
            : 'coins_packs_player'
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );
  const handleOpenCoinsAdmin = useCallback(() => {
    if (user && isAdmin && isStaffActive) {
      handleOpenAdminCenter();
    } else if (user && isEmployee && isStaffActive) {
      handleOpenEmployeeCenter();
    }
  }, [
    user,
    isAdmin,
    isEmployee,
    isStaffActive,
    handleOpenAdminCenter,
    handleOpenEmployeeCenter,
  ]);
  const handleOpenEmployeeDashboard = useCallback(() => {
    handleOpenEmployeeCenter();
  }, [handleOpenEmployeeCenter]);
  const handleOpenTrainingAdminDefault = useCallback(
    () => handleOpenTrainingAdmin(),
    [handleOpenTrainingAdmin]
  );

  const isInMobileConversation =
    Boolean(user) && route === 'messages' && Boolean(selectedConversationId);

  const profileTargetId = viewedProfileId ?? user?.id ?? null;

  const isDashboardRoute =
    route === 'admin_dashboard' ||
    route === 'employee_dashboard' ||
    route === 'influencer_dashboard' ||
    route === 'coins_packs_admin';

  useEffect(() => {
    if (route === 'admin_dashboard') {
      setActiveScope('admin');
    } else if (route === 'employee_dashboard') {
      setActiveScope('employee');
    } else if (
      route === 'coins_packs_admin' ||
      route === 'player_training_admin'
    ) {
      setActiveScope(isAdmin ? 'admin' : 'employee');
    } else {
      setActiveScope('customer');
    }
  }, [route, isAdmin, setActiveScope]);

  // Keep page SEO metadata, canonical URL, and robots directive synced with active view
  useEffect(() => {
    // PlayerDetailPage and CoinsPacksCategoryPage manage their own richer dynamic JSON-LD
    if (
      route !== 'player_detail' &&
      route !== 'coins_packs_coins' &&
      route !== 'coins_packs_discount' &&
      route !== 'coins_packs_player'
    ) {
      setDynamicJsonLd(null);
    }
    if (route !== 'player_detail') {
      applyPageSeo(getPageSeoMeta(route, homeTab));
    }
    if (
      route === 'home' ||
      route === 'coins_packs_coins' ||
      route === 'coins_packs_discount' ||
      route === 'coins_packs_player' ||
      route === 'friends'
    ) {
      syncBrowserUrlPath(getCanonicalPathForState(route, homeTab), {
        replace: true,
      });
    }
  }, [route, homeTab]);

  const navActiveRoute: AppRoute =
    route === 'player_detail' ||
    route === 'player_training_admin' ||
    route === 'coins_packs_discount' ||
    route === 'coins_packs_coins' ||
    route === 'coins_packs_player'
      ? 'home'
      : route === 'coins_packs_admin'
        ? 'admin_dashboard'
        : route;

  return (
    <div className="min-h-[100dvh] w-full flex flex-col bg-[#F8F9FA] text-[#111827] overflow-x-clip">
      <div className="w-full max-w-[1440px] 2xl:max-w-[1600px] mx-auto flex-1 flex flex-col md:flex-row">
        <DesktopSidebar
          activeRoute={navActiveRoute}
          onNavigate={handleNavigate}
          onOpenSearch={handleOpenSearch}
          onOpenNotifications={handleOpenNotifications}
          onOpenSettings={handleOpenSettings}
          onOpenOrders={handleOpenOrders}
          ordersOpen={ordersModalOpen}
          onOpenAuth={openDirectAuth}
          unreadNotificationsCount={unreadNotificationsCount}
          unreadMessagesCount={unreadMessagesCount}
          staffUnreadCount={hasStaffAccess ? staffUnreadCount : 0}
          onOpenAdminCenter={handleOpenAdminCenter}
          onOpenEmployeeCenter={handleOpenEmployeeCenter}
          onOpenInfluencerCenter={handleOpenInfluencerCenter}
        />

        <div className="flex-1 min-w-0 flex flex-col">
          {!isInMobileConversation && (
            <MobileTopBar
              activeRoute={navActiveRoute}
              onNavigate={handleNavigate}
              onOpenSearch={handleOpenSearch}
              onOpenNotifications={handleOpenNotifications}
              onOpenSettings={handleOpenSettings}
              onOpenOrders={handleOpenOrders}
              ordersOpen={ordersModalOpen}
              unreadNotificationsCount={unreadNotificationsCount}
              staffUnreadCount={hasStaffAccess ? staffUnreadCount : 0}
              onOpenAdminCenter={handleOpenAdminCenter}
              onOpenEmployeeCenter={handleOpenEmployeeCenter}
              onOpenInfluencerCenter={handleOpenInfluencerCenter}
            />
          )}

          <main
            className={`flex-1 min-w-0 flex flex-col ${
              route === 'messages'
                ? 'w-full'
                : isDashboardRoute
                  ? 'w-full md:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl md:mx-auto md:px-5 lg:px-6 pb-bottom-nav md:pb-8'
                  : 'w-full md:max-w-3xl xl:max-w-[680px] 2xl:max-w-[740px] md:mx-auto md:px-5 lg:px-6 pb-bottom-nav md:pb-8'
            }`}
          >
            {route === 'home' && (
              <HomePage
                activeTab={homeTab}
                onTabChange={setHomeTab}
                onSelectTrainingPlayer={handleOpenTrainingPlayer}
                onOpenTrainingAdmin={handleOpenTrainingAdminDefault}
                onOpenCoinsCategory={handleOpenCoinsCategory}
                onOpenCoinsAdmin={handleOpenCoinsAdmin}
                onOpenEmployeeDashboard={handleOpenEmployeeDashboard}
                staffUnreadCount={hasStaffAccess ? staffUnreadCount : 0}
                onOpenCreate={handleOpenCreate}
                onOpenProfile={handleOpenProfile}
                onOpenComments={handleOpenComments}
                onRequireAuth={requireAuth}
                onRequirePurchaseAuth={requirePurchaseAuth}
                pendingPurchase={pendingPurchase}
                onConsumePendingPurchase={onConsumePendingPurchase}
                feedRefreshKey={feedRefreshKey}
                communityVisitKey={communityVisitKey}
                commentCountDelta={commentCountDelta}
                isOrdersModalOpen={ordersModalOpen}
              />
            )}

            {route !== 'home' && (
              <Suspense fallback={<RouteLoadingFallback />}>
                {(route === 'coins_packs_discount' ||
                  route === 'coins_packs_coins' ||
                  route === 'coins_packs_player') && (
                  <CoinsPacksCategoryPage
                    category={
                      route === 'coins_packs_discount'
                        ? 'discount'
                        : route === 'coins_packs_coins'
                          ? 'coins'
                          : 'player'
                    }
                    onBack={() => {
                      setHomeTab('coins_packs');
                      setRoute('home');
                    }}
                    onOpenAdmin={handleOpenCoinsAdmin}
                    isExternalOrderModalOpen={ordersModalOpen}
                    onRequirePurchaseAuth={requirePurchaseAuth}
                    pendingPurchase={pendingPurchase}
                    onConsumePendingPurchase={onConsumePendingPurchase}
                  />
                )}

                {route === 'coins_packs_admin' && (
                  <CoinsPacksAdminPage
                    onBack={() => {
                      setHomeTab('coins_packs');
                      setRoute('home');
                    }}
                  />
                )}

                {route === 'admin_dashboard' && (
                  <AdminDashboardPage
                    onBack={() => {
                      clearDashboardQueryParams();
                      setHomeTab('coins_packs');
                      setRoute('home');
                    }}
                    onOpenAuth={() => openDirectAuth('login')}
                    notificationCenterLaunchNonce={adminCenterLaunchNonce}
                  />
                )}

                {route === 'employee_dashboard' && (
                  <EmployeeDashboardPage
                    onBack={() => {
                      clearDashboardQueryParams();
                      setHomeTab('coins_packs');
                      setRoute('home');
                    }}
                    notificationCenterLaunchNonce={employeeCenterLaunchNonce}
                  />
                )}

                {route === 'influencer_dashboard' && (
                  <InfluencerDashboardPage
                    onBack={() => {
                      clearDashboardQueryParams();
                      setHomeTab('community');
                      setRoute('home');
                    }}
                    onOpenAuth={openDirectAuth}
                  />
                )}

                {route === 'player_detail' && selectedTrainingPlayerId && (
                  <PlayerDetailPage
                    playerId={selectedTrainingPlayerId}
                    onBack={handleExitTrainingPlayer}
                    onOpenAdmin={(pid) => handleOpenTrainingAdmin(pid)}
                  />
                )}

                {route === 'player_training_admin' && (
                  <PlayerTrainingAdminPage
                    initialPlayerId={adminInitialPlayerId}
                    onBack={() => {
                      setHomeTab('player_training');
                      setRoute('home');
                    }}
                    onSelectPlayerDetail={handleOpenTrainingPlayer}
                  />
                )}

                {route === 'friends' && (
                  <FriendsPage
                    onOpenProfile={handleOpenProfile}
                    onStartMessage={handleStartMessage}
                    onRequireAuth={requireAuth}
                  />
                )}

                {route === 'create' && user && (
                  <CreatePostPage
                    autoFocusImage={createFocusImage}
                    onCancel={() => handleNavigate('home')}
                    onPublished={() => {
                      setFeedRefreshKey((k) => k + 1);
                      handleNavigate('home');
                    }}
                  />
                )}

                {route === 'messages' && (
                  <MessagesPage
                    selectedConversationId={selectedConversationId}
                    onSelectConversation={setSelectedConversationId}
                    onOpenProfile={handleOpenProfile}
                    onUnreadCountChange={setUnreadMessagesCount}
                    inboxSyncSignal={inboxSyncSignal}
                    onOpenAuth={openDirectAuth}
                  />
                )}

                {route === 'profile' && (
                  <ProfilePage
                    targetUserId={profileTargetId}
                    onBack={
                      viewedProfileId
                        ? () => {
                            setViewedProfileId(null);
                            setRoute('home');
                          }
                        : undefined
                    }
                    onOpenProfile={handleOpenProfile}
                    onOpenComments={handleOpenComments}
                    onStartMessage={handleStartMessage}
                    onRequireAuth={requireAuth}
                    onOpenAuth={openDirectAuth}
                    commentCountDelta={commentCountDelta}
                  />
                )}
              </Suspense>
            )}
          </main>
        </div>

        {route !== 'messages' && !isDashboardRoute && (
          <DesktopRightPanel
            onOpenProfile={handleOpenProfile}
            onNavigateFriends={handleNavigateFriends}
          />
        )}
      </div>

      {!isInMobileConversation && (
        <MobileBottomNav
          activeRoute={navActiveRoute}
          onNavigate={handleNavigate}
          unreadMessagesCount={unreadMessagesCount}
        />
      )}

      {(searchOpen ||
        (notificationsOpen && Boolean(user)) ||
        settingsOpen ||
        hasOpenedOrdersModal ||
        Boolean(activeCommentPost) ||
        Boolean(authPrompt)) && (
        <Suspense fallback={<ModalLoadingFallback />}>
          {searchOpen && (
            <SearchModal
              currentUserId={user?.id ?? null}
              onClose={handleCloseSearch}
              onOpenProfile={handleOpenProfile}
            />
          )}

          {notificationsOpen && user && (
            <NotificationsDrawer
              currentUserId={user.id}
              onClose={() => setNotificationsOpen(false)}
              onOpenProfile={handleOpenProfile}
              onNavigate={handleNavigate}
              onCountsChanged={scheduleUnreadRefresh}
            />
          )}

          {settingsOpen && (
            <SettingsModal onClose={() => setSettingsOpen(false)} />
          )}

          {hasOpenedOrdersModal && (
            <CustomerOrderTrackingModal
              open={ordersModalOpen}
              inboxRequestSeq={ordersOpenRequestSeq}
              onClose={handleCloseOrders}
            />
          )}

          {activeCommentPost && (
            <CommentsDrawer
              post={activeCommentPost}
              currentUserId={user?.id ?? null}
              onClose={() => setActiveCommentPost(null)}
              onOpenProfile={handleOpenProfile}
              onCommentCountChange={(postId, delta) => {
                setActiveCommentPost((prev) =>
                  prev && prev.id === postId
                    ? {
                        ...prev,
                        comments_count: Math.max(0, prev.comments_count + delta),
                      }
                    : prev
                );
                setCommentCountDelta((prev) => ({
                  postId,
                  delta,
                  seq: (prev?.seq ?? 0) + 1,
                }));
              }}
              onRequireAuth={(reason) =>
                requireAuth(reason, () => {
                  // Keep comment drawer open after login so user can immediately post
                })
              }
            />
          )}

          {authPrompt && (
            <AuthPromptModal
              reason={authPrompt.reason}
              initialStep={authPrompt.initialStep}
              onClose={() => {
                setAuthPrompt(null);
                onCancelPendingPurchase();
              }}
              onAuthenticated={(authedUserId, options) => {
                const callback = authPrompt.onSuccess;
                setAuthPrompt(null);

                if (options?.isNewSignup) {
                  if (pendingPurchaseRef.current) {
                    return;
                  }
                  setViewedProfileId(null);
                  setSelectedConversationId(null);
                  setCreateFocusImage(false);
                  setRoute('home');
                  setCommunityVisitKey((k) => k + 1);
                  setFeedRefreshKey((k) => k + 1);
                  return;
                }

                if (callback) {
                  void Promise.resolve(callback(authedUserId)).catch(() => {
                    // Target page handles or displays action errors safely
                  });
                }
              }}
            />
          )}
        </Suspense>
      )}
    </div>
  );
}

function AppGate({
  pendingPurchase,
  onSetPendingPurchase,
  onConsumePendingPurchase,
  onClearPendingPurchase,
}: {
  pendingPurchase: PendingPurchaseIntent | null;
  onSetPendingPurchase: (intent: PendingPurchaseIntent) => void;
  onConsumePendingPurchase: (intentId: string) => void;
  onClearPendingPurchase: () => void;
}) {
  const {
    user,
    profile,
    profileLoading,
    profileError,
    requiresProfileSetup,
    loading,
    isPasswordRecovery,
    refreshProfile,
    logout,
  } = useAuth();
  const { setActiveScope } = useLanguage();
  const { tc } = useCustomerI18n();

  const isInGateScreen =
    loading ||
    (Boolean(user) && profileLoading) ||
    isPasswordRecovery ||
    (Boolean(user) && !profile) ||
    (Boolean(user) && requiresProfileSetup);

  useEffect(() => {
    if (isInGateScreen) {
      setActiveScope('customer');
    }
  }, [isInGateScreen, setActiveScope]);

  const hadUserRef = useRef(Boolean(user));
  useEffect(() => {
    if (hadUserRef.current && !user) {
      onClearPendingPurchase();
    }
    hadUserRef.current = Boolean(user);
  }, [user, onClearPendingPurchase]);

  if (loading || (Boolean(user) && profileLoading)) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#F8F9FA] flex flex-col items-center justify-center gap-3">
        <SomplayLogo />
        <p className="text-xs text-[#6B7280]">{tc('loadingApp')}</p>
      </div>
    );
  }

  if (isPasswordRecovery) {
    return (
      <Suspense
        fallback={
          <div className="min-h-[100dvh] w-full bg-[#F8F9FA] flex flex-col items-center justify-center gap-3">
            <SomplayLogo />
            <p className="text-xs text-[#6B7280]">{tc('loadingApp')}</p>
          </div>
        }
      >
        <AuthPage />
      </Suspense>
    );
  }

  if (user && !profile) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#F8F9FA] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white rounded-2xl border border-black/[0.06] shadow-sm p-6 text-center space-y-4">
          <div className="flex justify-center">
            <SomplayLogo />
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-lg font-bold text-[#111827]">
              {tc('desktopLoadProfileErrorTitle')}
            </h1>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              {profileError || tc('desktopLoadProfileErrorBody')}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="flex-1 min-h-[44px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold transition-colors"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="flex-1 min-h-[44px] rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold transition-colors"
            >
              Log Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (user && requiresProfileSetup) {
    return (
      <Suspense
        fallback={
          <div className="min-h-[100dvh] w-full bg-[#F8F9FA] flex flex-col items-center justify-center gap-3">
            <SomplayLogo />
            <p className="text-xs text-[#6B7280]">{tc('loadingProfileSetup')}</p>
          </div>
        }
      >
        <CompleteProfilePage
          onCompleted={() => {
            if (getPlayerIdFromUrl()) {
              updatePlayerQueryParam(null);
            }
            clearDashboardQueryParams();
          }}
        />
      </Suspense>
    );
  }

  return (
    <MainShell
      pendingPurchase={pendingPurchase}
      onSetPendingPurchase={onSetPendingPurchase}
      onConsumePendingPurchase={onConsumePendingPurchase}
      onCancelPendingPurchase={onClearPendingPurchase}
    />
  );
}

export default function App() {
  useVisualViewport();
  const [pendingPurchase, setPendingPurchase] =
    useState<PendingPurchaseIntent | null>(null);

  useEffect(() => {
    void recordReferralVisitFromUrl();
  }, []);

  const handleConsumePendingPurchase = useCallback((intentId: string) => {
    setPendingPurchase((prev) => (prev?.id === intentId ? null : prev));
  }, []);

  const handleClearPendingPurchase = useCallback(() => {
    setPendingPurchase(null);
  }, []);

  return (
    <AuthProvider>
      <LanguageProvider>
        <StaffNotificationsProvider>
          <AppGate
            pendingPurchase={pendingPurchase}
            onSetPendingPurchase={setPendingPurchase}
            onConsumePendingPurchase={handleConsumePendingPurchase}
            onClearPendingPurchase={handleClearPendingPurchase}
          />
        </StaffNotificationsProvider>
      </LanguageProvider>
    </AuthProvider>
  );
}
