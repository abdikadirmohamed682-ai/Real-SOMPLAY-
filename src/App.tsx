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
import { isSupabaseConfigured } from './lib/supabase';
import { HomePage } from './pages/HomePage';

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
              {pendingCount} pending {pendingCount === 1 ? 'request' : 'requests'}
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

function getDashboardRouteFromUrl(): 'admin_dashboard' | 'employee_dashboard' | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const routeParam = params.get('route') ?? params.get('view') ?? params.get('panel');
  if (routeParam === 'admin_dashboard' || routeParam === 'admin') {
    return 'admin_dashboard';
  }
  if (routeParam === 'employee_dashboard' || routeParam === 'employee') {
    return 'employee_dashboard';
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
  for (const key of ['route', 'view', 'panel']) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }
}

function MainShell() {
  const { user, isTrainingStaff, isAdmin, isEmployee, isStaffActive } = useAuth();
  const [initialPlayerId] = useState<string | null>(() => getPlayerIdFromUrl());
  const [initialDashboardRoute] = useState<
    'admin_dashboard' | 'employee_dashboard' | null
  >(() => getDashboardRouteFromUrl());
  const [route, setRoute] = useState<AppRoute>(() =>
    initialPlayerId
      ? 'player_detail'
      : initialDashboardRoute
        ? initialDashboardRoute
        : 'home'
  );
  const [homeTab, setHomeTab] = useState<HomeFeedTab>(() =>
    initialPlayerId ? 'player_training' : 'community'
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

  const openDirectAuth = useCallback((step: 'login' | 'signup') => {
    setAuthPrompt({
      reason: 'access your personal SOMPLAY account',
      initialStep: step,
    });
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const playerId = getPlayerIdFromUrl();
      if (playerId) {
        setSelectedTrainingPlayerId(playerId);
        setHomeTab('player_training');
        setRoute('player_detail');
      } else {
        setSelectedTrainingPlayerId(null);
        setRoute((current) =>
          current === 'player_detail' ? 'home' : current
        );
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

  const handleNavigate = useCallback(
    (nextRoute: AppRoute) => {
      if (nextRoute === 'create' && !user) {
        requireAuth('create and publish posts', () => {
          setCreateFocusImage(false);
          setRoute('create');
        });
        return;
      }

      if (nextRoute === 'player_training_admin' && (!user || !isTrainingStaff)) {
        return;
      }

      if (
        nextRoute === 'admin_dashboard' &&
        (!user || !isAdmin || !isStaffActive)
      ) {
        return;
      }

      if (
        nextRoute === 'employee_dashboard' &&
        (!user || (!isEmployee && !isAdmin) || !isStaffActive)
      ) {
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

      if (
        nextRoute !== 'admin_dashboard' &&
        nextRoute !== 'employee_dashboard'
      ) {
        clearDashboardQueryParams();
      }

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
    [user, isTrainingStaff, isAdmin, isEmployee, isStaffActive, requireAuth]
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
        requireAuth('create and publish posts', () => {
          setCreateFocusImage(focusImage);
          setRoute('create');
        });
        return;
      }
      setCreateFocusImage(focusImage);
      setRoute('create');
    },
    [user, requireAuth]
  );

  const handleStartMessage = useCallback(
    async (targetUser: Profile) => {
      if (!user) {
        requireAuth('send private messages', async () => {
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
    [user, requireAuth]
  );

  const handleOpenNotifications = useCallback(() => {
    if (!user) {
      requireAuth('view your notifications', () => {
        setNotificationsOpen(true);
      });
      return;
    }
    setNotificationsOpen(true);
  }, [user, requireAuth]);

  const handleOpenSettings = useCallback(() => {
    if (!user) {
      requireAuth('access account settings', () => {
        setSettingsOpen(true);
      });
      return;
    }
    setSettingsOpen(true);
  }, [user, requireAuth]);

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
      setRoute('admin_dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (user && isEmployee && isStaffActive) {
      setRoute('employee_dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [user, isAdmin, isEmployee, isStaffActive]);
  const handleOpenEmployeeDashboard = useCallback(() => {
    if (user && (isEmployee || isAdmin) && isStaffActive) {
      setRoute('employee_dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [user, isEmployee, isAdmin, isStaffActive]);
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
    route === 'coins_packs_admin';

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
    <div className="min-h-[100dvh] w-full flex flex-col bg-[#F8F9FA] text-[#111827]">
      <div className="w-full max-w-[1440px] mx-auto flex-1 flex flex-col md:flex-row">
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
            />
          )}

          <main
            className={`flex-1 min-w-0 flex flex-col ${
              route === 'messages'
                ? 'w-full'
                : isDashboardRoute
                  ? 'w-full md:max-w-5xl xl:max-w-6xl md:mx-auto md:px-6 pb-bottom-nav md:pb-8'
                  : 'w-full md:max-w-3xl xl:max-w-[680px] md:mx-auto md:px-6 pb-bottom-nav md:pb-8'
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
                onOpenCreate={handleOpenCreate}
                onOpenProfile={handleOpenProfile}
                onOpenComments={handleOpenComments}
                onRequireAuth={requireAuth}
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
                    onOpenAdmin={() => {
                      if (user && isAdmin && isStaffActive) {
                        setRoute('admin_dashboard');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      } else if (user && isEmployee && isStaffActive) {
                        setRoute('employee_dashboard');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    isExternalOrderModalOpen={ordersModalOpen}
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
                  />
                )}

                {route === 'employee_dashboard' && (
                  <EmployeeDashboardPage
                    onBack={() => {
                      clearDashboardQueryParams();
                      setHomeTab('coins_packs');
                      setRoute('home');
                    }}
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
        (settingsOpen && Boolean(user)) ||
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

          {settingsOpen && user && (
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
              onClose={() => setAuthPrompt(null)}
              onAuthenticated={(authedUserId, options) => {
                const callback = authPrompt.onSuccess;
                setAuthPrompt(null);

                if (options?.isNewSignup) {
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

function AppGate() {
  const { loading, isPasswordRecovery } = useAuth();

  if (loading) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#F8F9FA] flex flex-col items-center justify-center gap-3">
        <SomplayLogo />
        <p className="text-xs text-[#6B7280]">Loading SOMPLAY...</p>
      </div>
    );
  }

  if (isPasswordRecovery) {
    return (
      <Suspense
        fallback={
          <div className="min-h-[100dvh] w-full bg-[#F8F9FA] flex flex-col items-center justify-center gap-3">
            <SomplayLogo />
            <p className="text-xs text-[#6B7280]">Loading SOMPLAY...</p>
          </div>
        }
      >
        <AuthPage />
      </Suspense>
    );
  }

  return <MainShell />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppGate />
    </AuthProvider>
  );
}
