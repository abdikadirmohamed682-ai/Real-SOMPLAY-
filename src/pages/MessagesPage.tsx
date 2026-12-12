import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, MessageCircle, Send } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../context/AuthContext';
import {
  formatChatBubbleTime,
  formatMessageTimestamp,
  formatPresenceLabel,
} from '../lib/formatters';
import {
  getConversationMessagesPage,
  getUnreadMessagesCount,
  getUserConversationsPage,
  markConversationRead,
  sendDirectMessage,
  subscribeToConversationMessages,
  type InboxUpdateMeta,
  type MessageCursor,
} from '../services/messages';
import type { ConversationSummary, DirectMessage } from '../types/database';

interface MessagesPageProps {
  selectedConversationId: string | null;
  onSelectConversation: (conversationId: string | null) => void;
  onOpenProfile: (userId: string) => void;
  onUnreadCountChange: (count: number) => void;
  inboxSyncSignal?: { seq: number; meta?: InboxUpdateMeta };
  onOpenAuth: (step: 'login' | 'signup') => void;
}

export function MessagesPage({
  selectedConversationId,
  onSelectConversation,
  onOpenProfile,
  onUnreadCountChange,
  inboxSyncSignal,
  onOpenAuth,
}: MessagesPageProps) {
  const { user } = useAuth();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false);
  const [loadingInbox, setLoadingInbox] = useState(Boolean(user));
  const [inboxError, setInboxError] = useState<string | null>(null);

  // Active thread state
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const inboxInFlightRef = useRef<Promise<void> | null>(null);
  const lastSyncSeqRef = useRef<number>(inboxSyncSignal?.seq ?? 0);
  const selectedConversationIdRef = useRef(selectedConversationId);
  selectedConversationIdRef.current = selectedConversationId;
  const globalUnreadRef = useRef(0);
  const hasMoreConversationsRef = useRef(false);
  hasMoreConversationsRef.current = hasMoreConversations;
  const conversationsRef = useRef<ConversationSummary[]>(conversations);
  conversationsRef.current = conversations;
  const oldestCursorRef = useRef<MessageCursor | null>(null);
  const loadingOlderRef = useRef(false);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
  }, []);

  const CONVERSATION_PAGE_SIZE = 25;
  const MESSAGE_PAGE_SIZE = 50;

  const loadInbox = useCallback(
    async (silent = false) => {
      if (!user) {
        setConversations([]);
        setHasMoreConversations(false);
        globalUnreadRef.current = 0;
        onUnreadCountChange(0);
        setLoadingInbox(false);
        return;
      }
      if (silent && inboxInFlightRef.current) {
        return inboxInFlightRef.current;
      }
      if (!silent) setLoadingInbox(true);
      setInboxError(null);
      const task = (async () => {
        try {
          const { conversations: list, hasMore } =
            await getUserConversationsPage(user.id, {
              limit: CONVERSATION_PAGE_SIZE,
              offset: 0,
              unreadOnly: filter === 'unread',
            });
          setConversations(list);
          setHasMoreConversations(hasMore);
          if (!hasMore && filter === 'all') {
            const total = list.reduce((sum, c) => sum + c.unread_count, 0);
            globalUnreadRef.current = total;
            onUnreadCountChange(total);
          } else {
            const total = await getUnreadMessagesCount(user.id);
            globalUnreadRef.current = total;
            onUnreadCountChange(total);
          }
        } catch (err) {
          setInboxError(
            err instanceof Error ? err.message : 'Unable to load conversations.'
          );
        } finally {
          setLoadingInbox(false);
          inboxInFlightRef.current = null;
        }
      })();
      inboxInFlightRef.current = task;
      return task;
    },
    [user, filter, onUnreadCountChange]
  );

  const handleLoadMoreConversations = useCallback(async () => {
    if (!user || loadingMoreConversations || !hasMoreConversations) return;
    setLoadingMoreConversations(true);
    try {
      const { conversations: nextList, hasMore } =
        await getUserConversationsPage(user.id, {
          limit: CONVERSATION_PAGE_SIZE,
          offset: conversations.length,
          unreadOnly: filter === 'unread',
        });
      setConversations((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const merged = [...prev];
        for (const item of nextList) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setHasMoreConversations(hasMore);
    } catch (err) {
      setInboxError(
        err instanceof Error ? err.message : 'Unable to load more conversations.'
      );
    } finally {
      setLoadingMoreConversations(false);
    }
  }, [user, loadingMoreConversations, hasMoreConversations, conversations.length, filter]);

  useEffect(() => {
    void loadInbox(false);
  }, [loadInbox]);

  useEffect(() => {
    if (!user || !inboxSyncSignal || inboxSyncSignal.seq === lastSyncSeqRef.current) {
      return;
    }
    lastSyncSeqRef.current = inboxSyncSignal.seq;
    const meta = inboxSyncSignal.meta;
    // Active thread updates are already handled by subscribeToConversationMessages
    if (
      meta?.conversationId &&
      meta.conversationId === selectedConversationIdRef.current
    ) {
      return;
    }
    void loadInbox(true);
  }, [user, inboxSyncSignal, loadInbox]);

  // Load selected conversation messages & subscribe to real-time updates
  useEffect(() => {
    if (!selectedConversationId || !user) {
      setMessages([]);
      setHasOlderMessages(false);
      oldestCursorRef.current = null;
      loadingOlderRef.current = false;
      return;
    }

    let active = true;
    oldestCursorRef.current = null;
    loadingOlderRef.current = false;

    const clearConversationUnread = (
      convId: string,
      incomingMessage?: DirectMessage
    ) => {
      const prevList = conversationsRef.current;
      let clearedCount = 0;
      const updated = prevList.map((c) => {
        if (c.id !== convId) return c;
        clearedCount = c.unread_count;
        return incomingMessage
          ? {
              ...c,
              last_message: incomingMessage,
              updated_at: incomingMessage.created_at,
              unread_count: 0,
            }
          : { ...c, unread_count: 0 };
      });
      const reordered = incomingMessage
        ? [
            ...updated.filter((c) => c.id === convId),
            ...updated.filter((c) => c.id !== convId),
          ]
        : updated;
      conversationsRef.current = reordered;
      setConversations(reordered);

      const nextTotal = hasMoreConversationsRef.current
        ? Math.max(0, globalUnreadRef.current - clearedCount)
        : reordered.reduce((total, c) => total + c.unread_count, 0);
      globalUnreadRef.current = nextTotal;
      onUnreadCountChange(nextTotal);
    };

    const loadThread = async () => {
      setLoadingThread(true);
      setThreadError(null);
      try {
        const { messages: list, hasMore, nextCursor } =
          await getConversationMessagesPage(selectedConversationId, {
            limit: MESSAGE_PAGE_SIZE,
          });
        if (!active) return;
        setMessages(list);
        setHasOlderMessages(hasMore);
        oldestCursorRef.current = nextCursor;
        await markConversationRead(selectedConversationId, user.id);
        if (!active) return;
        clearConversationUnread(selectedConversationId);
        window.requestAnimationFrame(() => scrollToBottom('auto'));
      } catch (err) {
        if (active) {
          setThreadError(
            err instanceof Error ? err.message : 'Unable to load messages.'
          );
        }
      } finally {
        if (active) setLoadingThread(false);
      }
    };

    void loadThread();

    const unsubscribe = subscribeToConversationMessages(
      selectedConversationId,
      (incoming) => {
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, incoming];
        });
        if (incoming.sender_id !== user.id) {
          void markConversationRead(selectedConversationId, user.id);
          clearConversationUnread(selectedConversationId, incoming);
        } else {
          setConversations((prev) => {
            const updated = prev.map((c) =>
              c.id === selectedConversationId
                ? {
                    ...c,
                    last_message: incoming,
                    updated_at: incoming.created_at,
                  }
                : c
            );
            return [
              ...updated.filter((c) => c.id === selectedConversationId),
              ...updated.filter((c) => c.id !== selectedConversationId),
            ];
          });
        }
        window.requestAnimationFrame(() => scrollToBottom('smooth'));
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [selectedConversationId, user, onUnreadCountChange, scrollToBottom]);

  const handleLoadOlderMessages = useCallback(async () => {
    const cursor = oldestCursorRef.current;
    if (
      !selectedConversationId ||
      loadingOlderRef.current ||
      loadingOlderMessages ||
      !hasOlderMessages ||
      !cursor
    ) {
      return;
    }
    const container = scrollContainerRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;
    const prevScrollTop = container?.scrollTop ?? 0;

    loadingOlderRef.current = true;
    setLoadingOlderMessages(true);
    try {
      const {
        messages: older,
        hasMore,
        nextCursor,
      } = await getConversationMessagesPage(selectedConversationId, {
        limit: MESSAGE_PAGE_SIZE,
        cursor,
      });
      oldestCursorRef.current = nextCursor;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !seen.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setHasOlderMessages(hasMore);
      window.requestAnimationFrame(() => {
        if (!container) return;
        const delta = container.scrollHeight - prevScrollHeight;
        container.scrollTop = prevScrollTop + delta;
      });
    } catch (err) {
      setThreadError(
        err instanceof Error ? err.message : 'Unable to load older messages.'
      );
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlderMessages(false);
    }
  }, [selectedConversationId, loadingOlderMessages, hasOlderMessages]);

  // Keep latest message visible when mobile soft keyboard resizes visualViewport
  useEffect(() => {
    if (!selectedConversationId || !window.visualViewport) return;
    const handleViewportResize = () => {
      window.requestAnimationFrame(() => scrollToBottom('auto'));
    };
    window.visualViewport.addEventListener('resize', handleViewportResize);
    return () => {
      window.visualViewport?.removeEventListener(
        'resize',
        handleViewportResize
      );
    };
  }, [selectedConversationId, scrollToBottom]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedConversationId || !draft.trim() || sending) return;
    setSending(true);
    setThreadError(null);

    try {
      const sent = await sendDirectMessage({
        conversationId: selectedConversationId,
        senderId: user.id,
        content: draft,
      });
      setMessages((prev) => {
        if (prev.some((m) => m.id === sent.id)) return prev;
        return [...prev, sent];
      });
      setConversations((prev) => {
        const updated = prev.map((c) =>
          c.id === selectedConversationId
            ? { ...c, last_message: sent, updated_at: sent.created_at }
            : c
        );
        return [
          ...updated.filter((c) => c.id === selectedConversationId),
          ...updated.filter((c) => c.id !== selectedConversationId),
        ];
      });
      setDraft('');
      window.requestAnimationFrame(() => scrollToBottom('smooth'));
    } catch (err) {
      setThreadError(
        err instanceof Error ? err.message : 'Failed to send message.'
      );
    } finally {
      setSending(false);
    }
  };

  const activeConversation =
    conversations.find((c) => c.id === selectedConversationId) ?? null;

  const filteredConversations =
    filter === 'unread'
      ? conversations.filter((c) => c.unread_count > 0)
      : conversations;

  const presence = activeConversation
    ? formatPresenceLabel(activeConversation.other_user.last_seen_at)
    : null;

  if (!user) {
    return (
      <div className="w-full flex-1 flex flex-col md:h-[100dvh] md:flex-row md:overflow-hidden">
        <div className="w-full md:w-80 lg:w-96 md:border-r md:border-black/[0.06] bg-white flex-1 flex flex-col md:h-full pb-bottom-nav md:pb-0">
          <div className="px-4 pt-4 pb-2 bg-white">
            <h1 className="font-display text-2xl font-bold text-[#111827] tracking-tight">
              Messages
            </h1>

            <div className="mt-3 flex items-center gap-6 border-b border-black/[0.07]">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`relative pb-2.5 text-sm whitespace-nowrap transition-colors ${
                  filter === 'all'
                    ? 'font-display font-bold text-[#111827]'
                    : 'font-medium text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                All
                {filter === 'all' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#D90429] rounded-full" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setFilter('unread')}
                className={`relative pb-2.5 text-sm whitespace-nowrap transition-colors ${
                  filter === 'unread'
                    ? 'font-display font-bold text-[#111827]'
                    : 'font-medium text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Unread
                {filter === 'unread' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#D90429] rounded-full" />
                )}
              </button>
            </div>
          </div>

          <div className="flex-1 flex flex-col items-center justify-center bg-white px-6 py-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-[#F3F4F6] text-[#6B7280] flex items-center justify-center mx-auto">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1.5 max-w-xs mx-auto">
              <h2 className="font-display text-base font-bold text-[#111827]">
                Log in to access your messages
              </h2>
              <p className="text-xs text-[#6B7280] leading-relaxed">
                Private conversations and direct messages are available only to
                signed-in players.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold transition-colors"
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="min-h-[42px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold transition-colors"
              >
                Create Account
              </button>
            </div>
          </div>
        </div>

        <div className="hidden md:flex md:flex-1 items-center justify-center bg-[#F8F9FA] p-8 text-center">
          <div className="space-y-2 max-w-xs">
            <div className="w-12 h-12 rounded-full bg-white border border-black/[0.06] text-[#6B7280] flex items-center justify-center mx-auto">
              <MessageCircle className="w-5 h-5" />
            </div>
            <h2 className="font-display text-base font-bold text-[#111827]">
              Private Messaging
            </h2>
            <p className="text-xs text-[#6B7280]">
              Sign in to message friends and view your private conversations.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full flex-1 flex flex-col md:h-[100dvh] md:flex-row md:overflow-hidden">
      {/* Left Pane: Inbox List (Hidden on mobile when a conversation is open) */}
      <div
        className={`w-full md:w-80 lg:w-96 md:border-r md:border-black/[0.06] bg-white md:h-full pb-bottom-nav md:pb-0 ${
          selectedConversationId ? 'hidden md:flex md:flex-col' : 'flex-1 flex flex-col'
        }`}
      >
        <div className="px-4 pt-4 pb-2 bg-white">
          <h1 className="font-display text-2xl font-bold text-[#111827] tracking-tight">
            Messages
          </h1>

          <div className="mt-3 flex items-center gap-6 border-b border-black/[0.07]">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`relative pb-2.5 text-sm whitespace-nowrap transition-colors ${
                filter === 'all'
                  ? 'font-display font-bold text-[#111827]'
                  : 'font-medium text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              All
              {filter === 'all' && (
                <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#D90429] rounded-full" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`relative pb-2.5 text-sm whitespace-nowrap transition-colors ${
                filter === 'unread'
                  ? 'font-display font-bold text-[#111827]'
                  : 'font-medium text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Unread
              {filter === 'unread' && (
                <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#D90429] rounded-full" />
              )}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-white divide-y divide-black/[0.05]">
          {inboxError && (
            <div className="p-4 text-xs text-[#B91C1C]">{inboxError}</div>
          )}

          {loadingInbox ? (
            <div className="p-4 space-y-3 animate-pulse">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 py-2">
                  <div className="w-12 h-12 rounded-full bg-[#E5E7EB]" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 w-28 bg-[#E5E7EB] rounded" />
                    <div className="h-3 w-44 bg-[#F3F4F6] rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-2">
              <div className="w-11 h-11 rounded-full bg-[#F3F4F6] text-[#6B7280] flex items-center justify-center mx-auto">
                <MessageCircle className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#111827]">
                {filter === 'unread'
                  ? 'No unread conversations'
                  : 'No messages yet'}
              </p>
              <p className="text-xs text-[#6B7280]">
                Open a player&rsquo;s profile or tap Message on the Friends page
                to start a private chat.
              </p>
            </div>
          ) : (
            <>
              {filteredConversations.map((conv) => {
                const isSelected = conv.id === selectedConversationId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => onSelectConversation(conv.id)}
                    className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors ${
                      isSelected
                        ? 'bg-[#D90429]/[0.05]'
                        : 'hover:bg-[#F8F9FA]'
                    }`}
                  >
                    <Avatar
                      src={conv.other_user.avatar_url}
                      name={conv.other_user.username}
                      size="md"
                    />

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-[15px] font-bold text-[#111827] truncate">
                          {conv.other_user.username}
                        </span>
                        <span className="text-xs text-[#6B7280] tabular-nums shrink-0">
                          {conv.last_message
                            ? formatMessageTimestamp(conv.last_message.created_at)
                            : formatMessageTimestamp(conv.updated_at)}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={`text-xs truncate ${
                            conv.unread_count > 0
                              ? 'font-semibold text-[#111827]'
                              : 'text-[#6B7280]'
                          }`}
                        >
                          {conv.last_message
                            ? conv.last_message.sender_id === user?.id
                              ? `You: ${conv.last_message.content}`
                              : conv.last_message.content
                            : 'Start the conversation'}
                        </p>

                        {conv.unread_count > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#D90429] text-white text-[11px] font-bold tabular-nums flex items-center justify-center shrink-0">
                            {conv.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}

              {hasMoreConversations && (
                <div className="p-3 text-center">
                  <button
                    type="button"
                    onClick={() => void handleLoadMoreConversations()}
                    disabled={loadingMoreConversations}
                    className="min-h-[38px] px-4 rounded-xl border border-black/[0.1] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] disabled:opacity-50"
                  >
                    {loadingMoreConversations
                      ? 'Loading...'
                      : 'Load more conversations'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Right Pane / Full Mobile Screen: Private Conversation */}
      {selectedConversationId && activeConversation ? (
        <section
          aria-label={`Conversation with ${activeConversation.other_user.username}`}
          className="fixed vv-overlay z-50 md:static md:inset-auto md:h-full md:z-auto md:flex-1 bg-[#F8F9FA] flex flex-col overflow-hidden"
        >
          {/* Conversation Header */}
          <header className="shrink-0 bg-white border-b border-black/[0.07] pt-safe">
            <div className="h-14 px-2 sm:px-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectConversation(null)}
                aria-label="Back to messages"
                className="md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>

              <button
                type="button"
                onClick={() => onOpenProfile(activeConversation.other_user.id)}
                className="flex items-center gap-3 min-w-0 text-left py-1 px-1.5 rounded-xl hover:bg-[#F3F4F6] transition-colors"
              >
                <Avatar
                  src={activeConversation.other_user.avatar_url}
                  name={activeConversation.other_user.username}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="font-display text-sm font-bold text-[#111827] truncate">
                    {activeConversation.other_user.username}
                  </p>
                  {presence && (
                    <p
                      className={`text-[11px] leading-tight ${
                        presence.isOnline
                          ? 'text-emerald-700 font-medium'
                          : 'text-[#6B7280]'
                      }`}
                    >
                      {presence.label}
                    </p>
                  )}
                </div>
              </button>
            </div>
          </header>

          {/* Scrollable Message Area */}
          <div
            ref={scrollContainerRef}
            onScroll={(e) => {
              if (
                !loadingThread &&
                !loadingOlderRef.current &&
                hasOlderMessages &&
                e.currentTarget.scrollTop <= 100
              ) {
                void handleLoadOlderMessages();
              }
            }}
            className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-2.5"
          >
            {threadError && (
              <p className="text-xs text-[#D90429] text-center py-2">
                {threadError}
              </p>
            )}

            {loadingThread ? (
              <p className="text-sm text-[#6B7280] text-center py-10">
                Loading messages...
              </p>
            ) : messages.length === 0 ? (
              <div className="py-12 text-center space-y-1">
                <p className="text-sm font-medium text-[#111827]">
                  Say hello to {activeConversation.other_user.username}
                </p>
                <p className="text-xs text-[#6B7280]">
                  Messages in this conversation are private and delivered in real
                  time.
                </p>
              </div>
            ) : (
              <>
                {hasOlderMessages && (
                  <div className="pb-2 text-center">
                    <button
                      type="button"
                      onClick={() => void handleLoadOlderMessages()}
                      disabled={loadingOlderMessages}
                      className="min-h-[34px] px-3.5 rounded-full border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                    >
                      {loadingOlderMessages
                        ? 'Loading older messages...'
                        : 'Load older messages'}
                    </button>
                  </div>
                )}

                {messages.map((msg) => {
                  const isMine = msg.sender_id === user?.id;
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[78%] sm:max-w-[68%] rounded-2xl px-3.5 py-2.5 ${
                          isMine
                            ? 'bg-[#D90429] text-white rounded-br-md'
                            : 'bg-white border border-black/[0.06] text-[#111827] rounded-bl-md'
                        }`}
                      >
                        <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                          {msg.content}
                        </p>
                        <p
                          className={`mt-1 text-[10px] tabular-nums text-right ${
                            isMine ? 'text-white/80' : 'text-[#6B7280]'
                          }`}
                        >
                          {formatChatBubbleTime(msg.created_at)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Native-keyboard-friendly Composer Bar */}
          <form
            onSubmit={(e) => void handleSendMessage(e)}
            className="shrink-0 bg-white border-t border-black/[0.07] px-3 sm:px-4 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] flex items-center gap-2.5"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={() => {
                window.setTimeout(() => scrollToBottom('smooth'), 120);
              }}
              placeholder="Message..."
              enterKeyHint="send"
              className="flex-1 min-w-0 min-h-[44px] px-4 rounded-full bg-[#F3F4F6] text-base sm:text-[15px] text-[#111827] placeholder:text-[#6B7280] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D90429]/25"
            />

            <button
              type="submit"
              disabled={!draft.trim() || sending}
              aria-label="Send message"
              className="min-h-[44px] min-w-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      ) : (
        <div className="hidden md:flex md:flex-1 items-center justify-center bg-[#F8F9FA] p-8 text-center">
          <div className="space-y-2 max-w-xs">
            <div className="w-12 h-12 rounded-full bg-white border border-black/[0.06] text-[#6B7280] flex items-center justify-center mx-auto">
              <MessageCircle className="w-5 h-5" />
            </div>
            <h2 className="font-display text-base font-bold text-[#111827]">
              Select a conversation
            </h2>
            <p className="text-xs text-[#6B7280]">
              Choose a player from your inbox to read messages or send a reply.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
