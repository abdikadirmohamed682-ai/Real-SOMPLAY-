import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCheck,
  ChevronLeft,
  ImagePlus,
  Loader2,
  MessageCircle,
  Mic,
  Reply,
  RotateCcw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { DmImageAttachment } from '../components/DmImageAttachment';
import { DmVoicePlayer } from '../components/DmVoicePlayer';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { useDmVoiceRecorder } from '../hooks/useDmVoiceRecorder';
import { useUsersPresence } from '../hooks/useUsersPresence';
import {
  formatChatBubbleTime,
  formatMessageTimestamp,
} from '../lib/formatters';
import {
  formatVoiceDuration,
  getConversationMessagesByIds,
  getConversationMessagesPage,
  getLastSeenMessageId,
  getMessagePreviewText,
  getOtherParticipantsReadState,
  getUnreadMessagesCount,
  getUserConversationsPage,
  isImageDirectMessage,
  isTimestampAtOrAfter,
  isVoiceDirectMessage,
  markConversationRead,
  sendDirectMessage,
  subscribeToConversationMessages,
  subscribeToConversationReadReceipts,
  type InboxUpdateMeta,
  type MessageCursor,
  type ParticipantReadState,
} from '../services/messages';
import {
  createDmImageSignedUrl,
  createDmImageSignedUrls,
  DM_VOICE_MAX_DURATION_MS,
  removeDmImage,
  removeDmMedia,
  uploadDmImage,
  uploadDmVoice,
  validateDmImageFile,
} from '../services/storage';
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
  const { t } = useCustomerI18n();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false);
  const [loadingInbox, setLoadingInbox] = useState(Boolean(user));
  const [inboxError, setInboxError] = useState<string | null>(null);

  // Active thread state
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [otherReadStates, setOtherReadStates] = useState<ParticipantReadState[]>(
    []
  );
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<DirectMessage | null>(null);
  const [referencedMessages, setReferencedMessages] = useState<
    Record<string, DirectMessage>
  >({});
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [selectedImagePreview, setSelectedImagePreview] = useState<
    string | null
  >(null);
  const [signedUrlMap, setSignedUrlMap] = useState<Record<string, string>>({});
  const [loadingSignedPaths, setLoadingSignedPaths] = useState<
    Record<string, boolean>
  >({});

  const voiceRecorder = useDmVoiceRecorder();
  const clearVoiceRef = useRef(voiceRecorder.clearAll);
  clearVoiceRef.current = voiceRecorder.clearAll;

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const selectedImagePreviewRef = useRef<string | null>(null);
  selectedImagePreviewRef.current = selectedImagePreview;
  const fetchedRefIdsRef = useRef<Set<string>>(new Set());
  const requestedSignedPathsRef = useRef<Set<string>>(new Set());
  const highlightTimerRef = useRef<number | null>(null);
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
  const pendingReadAtRef = useRef<string | null>(null);
  const lastMarkedReadAtRef = useRef<string | null>(null);
  const lastReadStateFetchAtRef = useRef<number>(0);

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
            err instanceof Error ? err.message : t('messagesLoadFailed')
          );
        } finally {
          setLoadingInbox(false);
          inboxInFlightRef.current = null;
        }
      })();
      inboxInFlightRef.current = task;
      return task;
    },
    [user, filter, onUnreadCountChange, t]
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
        err instanceof Error ? err.message : t('messagesLoadMoreFailed')
      );
    } finally {
      setLoadingMoreConversations(false);
    }
  }, [user, loadingMoreConversations, hasMoreConversations, conversations.length, filter, t]);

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

  // Load selected conversation messages & subscribe to real-time updates + read receipts
  useEffect(() => {
    if (!selectedConversationId || !user) {
      setMessages([]);
      setOtherReadStates([]);
      setReplyTarget(null);
      setReferencedMessages({});
      setHighlightedMessageId(null);
      setSignedUrlMap({});
      setLoadingSignedPaths({});
      requestedSignedPathsRef.current.clear();
      fetchedRefIdsRef.current.clear();
      if (selectedImagePreviewRef.current) {
        URL.revokeObjectURL(selectedImagePreviewRef.current);
      }
      setSelectedImage(null);
      setSelectedImagePreview(null);
      clearVoiceRef.current();
      setHasOlderMessages(false);
      oldestCursorRef.current = null;
      loadingOlderRef.current = false;
      pendingReadAtRef.current = null;
      lastMarkedReadAtRef.current = null;
      lastReadStateFetchAtRef.current = 0;
      return;
    }

    let active = true;
    oldestCursorRef.current = null;
    loadingOlderRef.current = false;
    pendingReadAtRef.current = null;
    lastMarkedReadAtRef.current = null;
    lastReadStateFetchAtRef.current = 0;
    fetchedRefIdsRef.current.clear();
    requestedSignedPathsRef.current.clear();
    if (selectedImagePreviewRef.current) {
      URL.revokeObjectURL(selectedImagePreviewRef.current);
    }
    setSelectedImage(null);
    setSelectedImagePreview(null);
    clearVoiceRef.current();
    setSignedUrlMap({});
    setLoadingSignedPaths({});
    setOtherReadStates([]);
    setReplyTarget(null);
    setReferencedMessages({});
    setHighlightedMessageId(null);

    const updateConversationPreviewUnread = (
      convId: string,
      incomingMessage: DirectMessage
    ) => {
      const prevList = conversationsRef.current;
      const updated = prevList.map((c) =>
        c.id === convId
          ? {
              ...c,
              last_message: incomingMessage,
              updated_at: incomingMessage.created_at,
              unread_count: c.unread_count + 1,
            }
          : c
      );
      const reordered = [
        ...updated.filter((c) => c.id === convId),
        ...updated.filter((c) => c.id !== convId),
      ];
      conversationsRef.current = reordered;
      setConversations(reordered);

      const nextTotal = hasMoreConversationsRef.current
        ? globalUnreadRef.current + 1
        : reordered.reduce((total, c) => total + c.unread_count, 0);
      globalUnreadRef.current = nextTotal;
      onUnreadCountChange(nextTotal);
    };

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

    const markReadIfVisible = async (
      targetCreatedAt: string,
      incomingMessage?: DirectMessage
    ) => {
      if (document.visibilityState === 'hidden') {
        if (
          !pendingReadAtRef.current ||
          !isTimestampAtOrAfter(pendingReadAtRef.current, targetCreatedAt)
        ) {
          pendingReadAtRef.current = targetCreatedAt;
        }
        if (incomingMessage) {
          updateConversationPreviewUnread(
            selectedConversationId,
            incomingMessage
          );
        }
        return;
      }

      if (
        lastMarkedReadAtRef.current &&
        isTimestampAtOrAfter(lastMarkedReadAtRef.current, targetCreatedAt)
      ) {
        clearConversationUnread(selectedConversationId, incomingMessage);
        return;
      }

      pendingReadAtRef.current = null;
      try {
        await markConversationRead(
          selectedConversationId,
          user.id,
          targetCreatedAt
        );
        if (!active) return;
        lastMarkedReadAtRef.current = targetCreatedAt;
        clearConversationUnread(selectedConversationId, incomingMessage);
      } catch {
        // Keep unread/pending state so returning to tab can retry safely
        if (active) {
          pendingReadAtRef.current = targetCreatedAt;
        }
      }
    };

    const mergeParticipantReadUpdate = (update: ParticipantReadState) => {
      setOtherReadStates((prev) => {
        const idx = prev.findIndex((p) => p.user_id === update.user_id);
        if (idx === -1) {
          return [...prev, update];
        }
        const existing = prev[idx];
        if (
          existing.last_read_at &&
          (!update.last_read_at ||
            isTimestampAtOrAfter(existing.last_read_at, update.last_read_at))
        ) {
          return prev;
        }
        const next = [...prev];
        next[idx] = update;
        return next;
      });
    };

    const loadThread = async () => {
      setLoadingThread(true);
      setThreadError(null);
      try {
        const [pageResult, readStates] = await Promise.all([
          getConversationMessagesPage(selectedConversationId, {
            limit: MESSAGE_PAGE_SIZE,
          }),
          getOtherParticipantsReadState(selectedConversationId, user.id).catch(
            () => [] as ParticipantReadState[]
          ),
        ]);
        if (!active) return;
        const { messages: list, hasMore, nextCursor } = pageResult;
        setMessages(list);
        setOtherReadStates(readStates);
        lastReadStateFetchAtRef.current = Date.now();
        setHasOlderMessages(hasMore);
        oldestCursorRef.current = nextCursor;

        const latestMsg = list.length > 0 ? list[list.length - 1] : null;
        if (latestMsg) {
          await markReadIfVisible(latestMsg.created_at);
        } else {
          clearConversationUnread(selectedConversationId);
        }
        if (!active) return;
        window.requestAnimationFrame(() => scrollToBottom('auto'));
      } catch (err) {
        if (active) {
          setThreadError(
            err instanceof Error ? err.message : t('messagesLoadThreadFailed')
          );
        }
      } finally {
        if (active) setLoadingThread(false);
      }
    };

    void loadThread();

    const handleVisibilityOrFocus = () => {
      if (!active || document.visibilityState === 'hidden') return;
      if (pendingReadAtRef.current) {
        const pendingIso = pendingReadAtRef.current;
        void markReadIfVisible(pendingIso);
      }
      const now = Date.now();
      if (now - lastReadStateFetchAtRef.current >= 5_000) {
        lastReadStateFetchAtRef.current = now;
        void getOtherParticipantsReadState(selectedConversationId, user.id)
          .then((states) => {
            if (active) setOtherReadStates(states);
          })
          .catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    const unsubscribeMessages = subscribeToConversationMessages(
      selectedConversationId,
      (incoming) => {
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, incoming];
        });
        if (incoming.sender_id !== user.id) {
          void markReadIfVisible(incoming.created_at, incoming);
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

    const unsubscribeReadReceipts = subscribeToConversationReadReceipts(
      selectedConversationId,
      user.id,
      mergeParticipantReadUpdate
    );

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      unsubscribeMessages();
      unsubscribeReadReceipts();
    };
  }, [selectedConversationId, user, onUnreadCountChange, scrollToBottom, t]);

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
        err instanceof Error ? err.message : t('messagesLoadOlderFailed')
      );
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlderMessages(false);
    }
  }, [selectedConversationId, loadingOlderMessages, hasOlderMessages, t]);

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

  const handleSelectReply = useCallback(
    (message: DirectMessage) => {
      if (
        !selectedConversationId ||
        message.conversation_id !== selectedConversationId
      ) {
        return;
      }
      setReplyTarget(message);
      window.requestAnimationFrame(() => composerInputRef.current?.focus());
    },
    [selectedConversationId]
  );

  const handleJumpToMessage = useCallback((messageId: string) => {
    const el = document.getElementById(`dm-msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMessageId(messageId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMessageId((current) =>
        current === messageId ? null : current
      );
      highlightTimerRef.current = null;
    }, 1500);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const messageById = useMemo(() => {
    const map = new Map<string, DirectMessage>();
    if (!selectedConversationId) return map;
    for (const msg of Object.values(referencedMessages)) {
      if (msg.conversation_id === selectedConversationId) {
        map.set(msg.id, msg);
      }
    }
    for (const msg of messages) {
      if (msg.conversation_id === selectedConversationId) {
        map.set(msg.id, msg);
      }
    }
    return map;
  }, [messages, referencedMessages, selectedConversationId]);

  useEffect(() => {
    if (!selectedConversationId || !user) return;
    const missingIds: string[] = [];
    for (const msg of messages) {
      const refId = msg.reply_to_message_id;
      if (
        refId &&
        !messageById.has(refId) &&
        !fetchedRefIdsRef.current.has(refId)
      ) {
        fetchedRefIdsRef.current.add(refId);
        missingIds.push(refId);
      }
    }
    if (missingIds.length === 0) return;

    let active = true;
    void getConversationMessagesByIds(selectedConversationId, missingIds)
      .then((fetched) => {
        if (!active || fetched.length === 0) return;
        setReferencedMessages((prev) => {
          const next = { ...prev };
          for (const item of fetched) {
            if (item.conversation_id === selectedConversationId) {
              next[item.id] = item;
            }
          }
          return next;
        });
      })
      .catch(() => {
        // Keep unavailable quote safely rendered as fallback text
      });

    return () => {
      active = false;
    };
  }, [messages, messageById, selectedConversationId, user]);

  useEffect(() => {
    return () => {
      if (selectedImagePreviewRef.current) {
        URL.revokeObjectURL(selectedImagePreviewRef.current);
      }
    };
  }, []);

  const clearSelectedImage = useCallback(() => {
    if (selectedImagePreviewRef.current) {
      URL.revokeObjectURL(selectedImagePreviewRef.current);
    }
    setSelectedImage(null);
    setSelectedImagePreview(null);
    if (imageInputRef.current) {
      imageInputRef.current.value = '';
    }
  }, []);

  const handleSelectImageFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      try {
        validateDmImageFile(file);
      } catch (err) {
        setThreadError(
          err instanceof Error
            ? err.message
            : 'Only JPEG, PNG, WebP, and GIF images up to 5 MB are allowed.'
        );
        return;
      }

      if (selectedImagePreviewRef.current) {
        URL.revokeObjectURL(selectedImagePreviewRef.current);
      }
      clearVoiceRef.current();
      setThreadError(null);
      setSelectedImage(file);
      setSelectedImagePreview(URL.createObjectURL(file));
    },
    []
  );

  // Batch-resolve private signed URLs for all image messages in this conversation
  useEffect(() => {
    if (!selectedConversationId || !user) return;
    const missingPaths: string[] = [];
    for (const msg of messages) {
      const path = msg.media_path;
      if (
        path &&
        !signedUrlMap[path] &&
        !requestedSignedPathsRef.current.has(path)
      ) {
        requestedSignedPathsRef.current.add(path);
        missingPaths.push(path);
      }
    }
    if (missingPaths.length === 0) return;

    let active = true;
    setLoadingSignedPaths((prev) => {
      const next = { ...prev };
      for (const p of missingPaths) {
        next[p] = true;
      }
      return next;
    });

    void createDmImageSignedUrls(missingPaths, selectedConversationId)
      .then((urls) => {
        if (!active) return;
        if (Object.keys(urls).length > 0) {
          setSignedUrlMap((prev) => ({ ...prev, ...urls }));
        }
      })
      .finally(() => {
        if (!active) return;
        setLoadingSignedPaths((prev) => {
          const next = { ...prev };
          for (const p of missingPaths) {
            delete next[p];
          }
          return next;
        });
      });

    return () => {
      active = false;
    };
  }, [messages, selectedConversationId, user, signedUrlMap]);

  const handleRetrySignedUrl = useCallback((storagePath: string) => {
    if (!storagePath) return;
    void createDmImageSignedUrl(storagePath).then((url) => {
      if (!url) return;
      setSignedUrlMap((prev) => ({ ...prev, [storagePath]: url }));
    });
  }, []);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasText = Boolean(draft.trim());
    const hasImage = Boolean(selectedImage);
    if (!user || !selectedConversationId || (!hasText && !hasImage) || sending) {
      return;
    }
    if (replyTarget && replyTarget.conversation_id !== selectedConversationId) {
      setReplyTarget(null);
      setThreadError('Cannot reply to a message from another conversation.');
      return;
    }

    setSending(true);
    setThreadError(null);
    let uploadedMediaPath: string | null = null;

    try {
      let sent: DirectMessage;
      if (selectedImage) {
        const uploaded = await uploadDmImage(
          selectedConversationId,
          user.id,
          selectedImage
        );
        uploadedMediaPath = uploaded.path;

        sent = await sendDirectMessage({
          conversationId: selectedConversationId,
          senderId: user.id,
          content: draft,
          replyToMessageId: replyTarget?.id ?? null,
          messageType: 'image',
          mediaPath: uploaded.path,
          mediaMimeType: uploaded.mimeType,
          mediaSizeBytes: uploaded.sizeBytes,
        });
      } else {
        sent = await sendDirectMessage({
          conversationId: selectedConversationId,
          senderId: user.id,
          content: draft,
          replyToMessageId: replyTarget?.id ?? null,
        });
      }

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
      setReplyTarget(null);
      clearSelectedImage();
      window.requestAnimationFrame(() => scrollToBottom('smooth'));
    } catch (err) {
      if (uploadedMediaPath) {
        // Roll back orphaned Storage object if inserting the message record failed
        void removeDmImage(uploadedMediaPath);
      }

      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const rawMessage = err instanceof Error ? err.message : '';
      if (
        replyTarget &&
        (code === 'PGRST204' ||
          code === '42703' ||
          rawMessage.includes('reply_to_message_id'))
      ) {
        setThreadError(
          'Replies are not enabled in the database yet. Please apply the reply SQL migration first.'
        );
      } else if (
        hasImage &&
        (code === 'PGRST204' ||
          code === '42703' ||
          rawMessage.includes('message_type') ||
          rawMessage.includes('media_path'))
      ) {
        setThreadError(
          'DM image messages are not enabled in the database yet. Please apply the DM images SQL first.'
        );
      } else {
        setThreadError(rawMessage || t('messagesSendFailed'));
      }
    } finally {
      setSending(false);
    }
  };

  const handleSendVoiceMessage = async () => {
    const clip = voiceRecorder.recordedClip;
    if (!user || !selectedConversationId || !clip || sending) {
      return;
    }
    if (replyTarget && replyTarget.conversation_id !== selectedConversationId) {
      setReplyTarget(null);
      voiceRecorder.setError('Cannot reply to a message from another conversation.');
      return;
    }

    setSending(true);
    setThreadError(null);
    voiceRecorder.setError(null);
    let uploadedMediaPath: string | null = null;

    try {
      const uploaded = await uploadDmVoice(
        selectedConversationId,
        user.id,
        clip.blob,
        clip.mimeType,
        clip.durationMs
      );
      uploadedMediaPath = uploaded.path;

      const sent = await sendDirectMessage({
        conversationId: selectedConversationId,
        senderId: user.id,
        replyToMessageId: replyTarget?.id ?? null,
        messageType: 'voice',
        mediaPath: uploaded.path,
        mediaMimeType: uploaded.mimeType,
        mediaSizeBytes: uploaded.sizeBytes,
        mediaDurationMs: uploaded.durationMs,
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
      setReplyTarget(null);
      voiceRecorder.discardClip();
      window.requestAnimationFrame(() => scrollToBottom('smooth'));
    } catch (err) {
      if (uploadedMediaPath) {
        // Roll back orphaned Storage object if inserting the message record failed
        void removeDmMedia(uploadedMediaPath);
      }

      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const rawMessage = err instanceof Error ? err.message : '';
      if (
        replyTarget &&
        (code === 'PGRST204' ||
          code === '42703' ||
          rawMessage.includes('reply_to_message_id'))
      ) {
        voiceRecorder.setError(
          'Replies are not enabled in the database yet. Please apply the reply SQL migration first.'
        );
      } else if (
        code === 'PGRST204' ||
        code === '42703' ||
        code === '23514' ||
        rawMessage.includes('media_duration_ms') ||
        rawMessage.includes('message_type') ||
        rawMessage.includes('media_mime_type')
      ) {
        voiceRecorder.setError(
          'DM voice messages are not enabled in the database yet. Please apply the DM voice SQL first.'
        );
      } else {
        voiceRecorder.setError(rawMessage || t('messagesSendFailed'));
      }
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

  const peerUserIds = useMemo(
    () => conversations.map((c) => c.other_user.id),
    [conversations]
  );
  const { isOnline } = useUsersPresence(peerUserIds, {
    enabled: Boolean(user),
  });

  const activePeerOnline = activeConversation
    ? isOnline(activeConversation.other_user.id)
    : false;

  const lastSeenMessageId = useMemo(
    () =>
      user ? getLastSeenMessageId(messages, user.id, otherReadStates) : null,
    [messages, user, otherReadStates]
  );

  const latestMessage =
    messages.length > 0 ? messages[messages.length - 1] : null;
  const hasUnseenOutgoingLatest = Boolean(
    user &&
      selectedConversationId &&
      latestMessage &&
      latestMessage.sender_id === user.id &&
      lastSeenMessageId !== latestMessage.id
  );

  // Lightweight fallback refresh ONLY while the latest outgoing message is unseen,
  // ensuring Seen still updates even before conversation_participants is added to supabase_realtime.
  useEffect(() => {
    if (!user || !selectedConversationId || !hasUnseenOutgoingLatest) return;

    let active = true;
    const intervalId = window.setInterval(() => {
      if (!active || document.visibilityState === 'hidden') return;
      lastReadStateFetchAtRef.current = Date.now();
      void getOtherParticipantsReadState(selectedConversationId, user.id)
        .then((states) => {
          if (active) setOtherReadStates(states);
        })
        .catch(() => {});
    }, 15_000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [user, selectedConversationId, hasUnseenOutgoingLatest]);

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
                {t('messagesGuestDesc')}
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
              {t('messagesGuestRightDesc')}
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
                  ? t('messagesUnreadEmpty')
                  : t('messagesEmpty')}
              </p>
              <p className="text-xs text-[#6B7280]">
                {t('messagesEmptyHint')}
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
                      isOnline={isOnline(conv.other_user.id)}
                    />

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-[15px] font-bold text-[#111827] flex items-center gap-1 min-w-0">
                          <span className="truncate">
                            {conv.other_user.username}
                          </span>
                          <VerifiedBadge
                            isVerified={conv.other_user.is_verified}
                            size="xs"
                          />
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
                              ? `You: ${getMessagePreviewText(conv.last_message)}`
                              : getMessagePreviewText(conv.last_message)
                            : t('messagesStartConversation')}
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
                  isOnline={activePeerOnline}
                />
                <div className="min-w-0">
                  <p className="font-display text-sm font-bold text-[#111827] flex items-center gap-1 min-w-0">
                    <span className="truncate">
                      {activeConversation.other_user.username}
                    </span>
                    <VerifiedBadge
                      isVerified={activeConversation.other_user.is_verified}
                      size="sm"
                    />
                  </p>
                  <p
                    className={`text-[11px] leading-tight ${
                      activePeerOnline
                        ? 'text-emerald-700 font-medium'
                        : 'text-[#6B7280]'
                    }`}
                  >
                    {activePeerOnline ? 'Online' : 'Offline'}
                  </p>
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
                {t('messagesLoading')}
              </p>
            ) : messages.length === 0 ? (
              <div className="py-12 text-center space-y-1">
                <p className="text-sm font-medium text-[#111827]">
                  {t('messagesSayHello', {
                    username: activeConversation.other_user.username,
                  })}
                </p>
                <p className="text-xs text-[#6B7280]">
                  {t('messagesThreadPrivacyHint')}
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
                  const showSeen = isMine && msg.id === lastSeenMessageId;
                  const quotedMsg = msg.reply_to_message_id
                    ? messageById.get(msg.reply_to_message_id) ?? null
                    : null;
                  const isHighlighted = highlightedMessageId === msg.id;
                  const quotedAuthor = quotedMsg
                    ? quotedMsg.sender_id === user?.id
                      ? 'You'
                      : activeConversation.other_user.username
                    : 'Original message';

                  return (
                    <div
                      key={msg.id}
                      id={`dm-msg-${msg.id}`}
                      className={`group flex items-center gap-1.5 ${
                        isMine ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {isMine && (
                        <button
                          type="button"
                          onClick={() => handleSelectReply(msg)}
                          aria-label="Reply to message"
                          title="Reply"
                          className="min-h-[32px] min-w-[32px] rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-black/[0.06] opacity-75 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 transition-opacity shrink-0"
                        >
                          <Reply className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}

                      <div
                        className={`max-w-[78%] sm:max-w-[68%] flex flex-col ${
                          isMine ? 'items-end' : 'items-start'
                        }`}
                      >
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 transition-shadow ${
                            isMine
                              ? 'bg-[#D90429] text-white rounded-br-md'
                              : 'bg-white border border-black/[0.06] text-[#111827] rounded-bl-md'
                          } ${isHighlighted ? 'ring-2 ring-[#D90429]/45 ring-offset-2' : ''}`}
                        >
                          {msg.reply_to_message_id && (
                            <button
                              type="button"
                              onClick={() => {
                                if (quotedMsg) {
                                  handleJumpToMessage(quotedMsg.id);
                                }
                              }}
                              disabled={!quotedMsg}
                              className={`mb-2 w-full text-left rounded-lg border-l-2 px-2.5 py-1.5 transition-colors ${
                                isMine
                                  ? 'bg-black/15 border-white/80 text-white hover:bg-black/20'
                                  : 'bg-[#F3F4F6] border-[#D90429] text-[#111827] hover:bg-[#E5E7EB]/80'
                              } ${!quotedMsg ? 'cursor-default opacity-80' : ''}`}
                            >
                              <span
                                className={`block text-[11px] font-semibold leading-tight truncate ${
                                  isMine ? 'text-white/95' : 'text-[#D90429]'
                                }`}
                              >
                                {quotedAuthor}
                              </span>
                              <span
                                className={`block text-xs leading-snug truncate mt-0.5 ${
                                  isMine ? 'text-white/80' : 'text-[#4B5563]'
                                }`}
                              >
                                {quotedMsg
                                  ? getMessagePreviewText(quotedMsg)
                                  : 'Message unavailable'}
                              </span>
                            </button>
                          )}

                          {isVoiceDirectMessage(msg) && msg.media_path && (
                            <DmVoicePlayer
                              src={signedUrlMap[msg.media_path] ?? null}
                              durationMs={msg.media_duration_ms ?? null}
                              loading={Boolean(
                                loadingSignedPaths[msg.media_path]
                              )}
                              isMine={isMine}
                              onRetrySignedUrl={() =>
                                handleRetrySignedUrl(msg.media_path!)
                              }
                            />
                          )}

                          {isImageDirectMessage(msg) && msg.media_path && (
                            <div className={msg.content.trim() ? 'mb-2' : ''}>
                              <DmImageAttachment
                                signedUrl={signedUrlMap[msg.media_path] ?? null}
                                loading={Boolean(
                                  loadingSignedPaths[msg.media_path]
                                )}
                                isMine={isMine}
                                alt={
                                  msg.content.trim() || 'Private message photo'
                                }
                                onRetrySignedUrl={() =>
                                  handleRetrySignedUrl(msg.media_path!)
                                }
                              />
                            </div>
                          )}

                          {!isVoiceDirectMessage(msg) && msg.content.trim() && (
                            <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                              {msg.content}
                            </p>
                          )}
                          <p
                            className={`mt-1 text-[10px] tabular-nums text-right ${
                              isMine ? 'text-white/80' : 'text-[#6B7280]'
                            }`}
                          >
                            {formatChatBubbleTime(msg.created_at)}
                          </p>
                        </div>

                        {showSeen && (
                          <span className="mt-1 pr-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#6B7280] leading-none">
                            <CheckCheck
                              className="w-3.5 h-3.5 text-emerald-600 shrink-0"
                              strokeWidth={2.2}
                              aria-hidden="true"
                            />
                            <span>Seen</span>
                          </span>
                        )}
                      </div>

                      {!isMine && (
                        <button
                          type="button"
                          onClick={() => handleSelectReply(msg)}
                          aria-label="Reply to message"
                          title="Reply"
                          className="min-h-[32px] min-w-[32px] rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-black/[0.06] opacity-75 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 transition-opacity shrink-0"
                        >
                          <Reply className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Native-keyboard-friendly Composer Bar */}
          <div className="shrink-0 bg-white border-t border-black/[0.07] pb-[env(safe-area-inset-bottom,0px)]">
            {replyTarget && (
              <div className="px-3 sm:px-4 pt-2.5 pb-1 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1 rounded-xl bg-[#F8F9FA] border-l-2 border-[#D90429] px-3 py-1.5">
                  <p className="text-[11px] font-semibold text-[#D90429] truncate leading-tight">
                    Replying to{' '}
                    {replyTarget.sender_id === user?.id
                      ? 'You'
                      : activeConversation.other_user.username}
                  </p>
                  <p className="text-xs text-[#4B5563] truncate mt-0.5 leading-snug">
                    {getMessagePreviewText(replyTarget)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  aria-label="Cancel reply"
                  className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {selectedImage && selectedImagePreview && (
              <div className="px-3 sm:px-4 pt-2.5 pb-1 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={selectedImagePreview}
                    alt="Selected image preview"
                    className="w-12 h-12 rounded-xl object-cover border border-black/[0.08] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#111827] truncate">
                      {selectedImage.name}
                    </p>
                    <p className="text-[11px] text-[#6B7280] tabular-nums">
                      {(selectedImage.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearSelectedImage}
                  aria-label="Remove selected image"
                  disabled={sending}
                  className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] shrink-0 disabled:opacity-40"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {voiceRecorder.error && (
              <div
                role="alert"
                className="px-3 sm:px-4 pt-2 pb-1 flex items-center justify-between gap-2 text-xs text-[#B91C1C]"
              >
                <span className="min-w-0 leading-snug">
                  {voiceRecorder.error}
                </span>
                <button
                  type="button"
                  onClick={() => voiceRecorder.setError(null)}
                  aria-label="Dismiss voice error"
                  className="min-h-[28px] min-w-[28px] rounded-full flex items-center justify-center text-[#B91C1C]/80 hover:bg-red-50 shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {voiceRecorder.status === 'requesting' ||
            voiceRecorder.status === 'recording' ? (
              <div className="px-3 sm:px-4 py-2.5 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={voiceRecorder.cancelRecording}
                  aria-label="Cancel voice recording"
                  title="Cancel recording"
                  className="min-h-[44px] min-w-[44px] rounded-full bg-[#F3F4F6] hover:bg-red-50 text-[#6B7280] hover:text-[#D90429] flex items-center justify-center transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>

                <div className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-full bg-[#FEF2F2] border border-[#D90429]/20 flex items-center gap-2.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-full bg-[#D90429] shrink-0 ${
                      voiceRecorder.status === 'recording'
                        ? 'animate-pulse'
                        : 'opacity-60'
                    }`}
                    aria-hidden="true"
                  />
                  {voiceRecorder.status === 'requesting' ? (
                    <span className="text-xs font-medium text-[#374151] truncate">
                      Requesting microphone...
                    </span>
                  ) : (
                    <>
                      <span className="text-xs font-mono font-semibold text-[#111827] tabular-nums shrink-0">
                        {formatVoiceDuration(voiceRecorder.elapsedMs)}
                        <span className="text-[#6B7280] font-normal">
                          {' '}
                          / 00:30
                        </span>
                      </span>

                      <div className="flex-1 min-w-0 h-1.5 rounded-full bg-[#D90429]/15 overflow-hidden">
                        <div
                          className="h-full bg-[#D90429] rounded-full transition-[width] duration-100"
                          style={{
                            width: `${Math.min(
                              100,
                              (voiceRecorder.elapsedMs /
                                DM_VOICE_MAX_DURATION_MS) *
                                100
                            )}%`,
                          }}
                        />
                      </div>

                      <div
                        className="hidden sm:flex items-center gap-[2px] h-5 shrink-0"
                        aria-hidden="true"
                      >
                        {[0.45, 0.85, 1, 0.7, 0.5].map((factor, idx) => (
                          <span
                            key={idx}
                            className="w-[3px] rounded-full bg-[#D90429] transition-[height] duration-75"
                            style={{
                              height: `${Math.max(
                                4,
                                Math.round(
                                  4 + voiceRecorder.audioLevel * 16 * factor
                                )
                              )}px`,
                            }}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={voiceRecorder.stopRecording}
                  disabled={voiceRecorder.status !== 'recording'}
                  aria-label="Stop voice recording"
                  title="Stop recording"
                  className="min-h-[44px] min-w-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                >
                  <Square
                    className="w-4 h-4 fill-current"
                    aria-hidden="true"
                  />
                </button>
              </div>
            ) : voiceRecorder.status === 'preview' &&
              voiceRecorder.recordedClip ? (
              <div className="px-3 sm:px-4 py-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={voiceRecorder.discardClip}
                  disabled={sending}
                  aria-label="Delete voice recording"
                  title="Delete"
                  className="min-h-[44px] min-w-[44px] rounded-full bg-[#F3F4F6] hover:bg-red-50 text-[#6B7280] hover:text-[#D90429] flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => void voiceRecorder.startRecording()}
                  disabled={sending}
                  aria-label="Re-record voice message"
                  title="Re-record"
                  className="min-h-[44px] min-w-[44px] rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151] flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </button>

                <div className="flex-1 min-w-0 px-2.5 py-1.5 rounded-full bg-[#F3F4F6]">
                  <DmVoicePlayer
                    src={voiceRecorder.recordedClip.previewUrl}
                    durationMs={voiceRecorder.recordedClip.durationMs}
                    compact
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void handleSendVoiceMessage()}
                  disabled={sending}
                  aria-label="Send voice message"
                  title="Send voice message"
                  className="min-h-[44px] min-w-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                >
                  {sending ? (
                    <Loader2
                      className="w-4 h-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Send className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleSendMessage(e)}
                className="px-3 sm:px-4 py-2.5 flex items-center gap-2"
              >
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleSelectImageFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  disabled={sending}
                  aria-label="Attach image"
                  title="Attach image"
                  className="min-h-[44px] min-w-[44px] rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151] flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                >
                  <ImagePlus className="w-4 h-4" aria-hidden="true" />
                </button>

                <input
                  ref={composerInputRef}
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && replyTarget) {
                      setReplyTarget(null);
                    }
                  }}
                  onFocus={() => {
                    window.setTimeout(() => scrollToBottom('smooth'), 120);
                  }}
                  placeholder={
                    selectedImage
                      ? 'Add a caption (optional)...'
                      : t('messagesPlaceholder')
                  }
                  enterKeyHint="send"
                  className="flex-1 min-w-0 min-h-[44px] px-4 rounded-full bg-[#F3F4F6] text-base sm:text-[15px] text-[#111827] placeholder:text-[#6B7280] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D90429]/25"
                />

                {!draft.trim() && !selectedImage ? (
                  <button
                    type="button"
                    onClick={() => {
                      setThreadError(null);
                      void voiceRecorder.startRecording();
                    }}
                    disabled={sending}
                    aria-label="Record voice message"
                    title="Record voice message (max 30s)"
                    className="min-h-[44px] min-w-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                  >
                    <Mic className="w-4 h-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={(!draft.trim() && !selectedImage) || sending}
                    aria-label="Send message"
                    className="min-h-[44px] min-w-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </form>
            )}
          </div>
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
              {t('messagesSelectThreadHint')}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
