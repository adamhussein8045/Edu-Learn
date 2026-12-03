import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCheck,
  Flag,
  Info,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch, getFriendlyClientError } from '../../lib/api';
import { getSupabaseClient } from '../../lib/supabaseClient';
import { EmptyState, ErrorBanner } from '../common/States';
import { MessageInfoModal } from './MessageInfoModal';
import { NewConversationModal } from './NewConversationModal';
import {
  computeMessageReceiptSummary,
  type ChatConversation,
  type ChatMessage,
  type MessageDeliveryStatus,
  type MessageInfoResponse,
} from '../../shared/messaging';

function StatusTicks({
  status,
  onDarkBubble = false,
  lang,
}: {
  status: MessageDeliveryStatus | null;
  onDarkBubble?: boolean;
  lang: 'ar' | 'en';
}) {
  if (!status) return null;
  const label =
    status === 'read'
      ? lang === 'ar'
        ? 'تمت القراءة'
        : 'Read'
      : status === 'delivered'
      ? lang === 'ar'
        ? 'تم التسليم'
        : 'Delivered'
      : lang === 'ar'
      ? 'تم الإرسال'
      : 'Sent';

  if (status === 'read') {
    return (
      <span title={label} aria-label={label} className="inline-flex items-center">
        <CheckCheck
          className={`w-3.5 h-3.5 ${onDarkBubble ? 'text-cyan-200 drop-shadow-xs' : 'text-[#00A8FF]'}`}
        />
      </span>
    );
  }
  if (status === 'delivered') {
    return (
      <span title={label} aria-label={label} className="inline-flex items-center">
        <CheckCheck className={`w-3.5 h-3.5 ${onDarkBubble ? 'text-white/70' : 'text-slate-400'}`} />
      </span>
    );
  }
  return (
    <span title={label} aria-label={label} className="inline-flex items-center">
      <Check className={`w-3.5 h-3.5 ${onDarkBubble ? 'text-white/70' : 'text-slate-400'}`} />
    </span>
  );
}

export function WhatsAppMessagesView() {
  const { user, lang, t, wsConnected, supabaseConnected, addWsListener, notify } = useApp();
  const txt = useCallback((ar: string, en: string) => (lang === 'ar' ? ar : en), [lang]);

  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [convsError, setConvsError] = useState<unknown>(null);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'list' | 'chat'>('list');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [msgsError, setMsgsError] = useState<unknown>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [convFilter, setConvFilter] = useState<'all' | 'unread' | 'groups'>('all');

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [infoOpen, setInfoOpen] = useState(false);
  const [infoLoading, setInfoLoading] = useState(false);
  const [infoData, setInfoData] = useState<MessageInfoResponse | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);

  const [newModalMode, setNewModalMode] = useState<'direct' | 'group' | null>(null);
  const [showGroupMembers, setShowGroupMembers] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  activeConvIdRef.current = activeConvId;

  const isAdminMod = user?.role === 'admin' || user?.role === 'super_admin';

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
    });
  }, []);

  const loadConversations = useCallback(async (autoSelectFirst = false) => {
    setConvsError(null);
    try {
      const res = await apiFetch<{ conversations: ChatConversation[] }>('/api/messages/conversations');
      setConversations(res.conversations || []);
      if (autoSelectFirst && !activeConvIdRef.current && res.conversations?.[0]) {
        setActiveConvId(res.conversations[0].conversationId);
      }
    } catch (err) {
      setConvsError(err);
    } finally {
      setLoadingConvs(false);
    }
  }, []);

  const markConversationReadIfVisible = useCallback(
    async (convId: string, specificMsgIds?: string[]) => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (activeConvIdRef.current !== convId) return;
      try {
        await apiFetch(`/api/messages/${convId}/read`, {
          method: 'POST',
          body: JSON.stringify(specificMsgIds ? { messageIds: specificMsgIds } : {}),
        });
        setConversations((prev) =>
          prev.map((c) => (c.conversationId === convId ? { ...c, unreadCount: 0 } : c))
        );
      } catch {
        // ignore silent background read sync
      }
    },
    []
  );

  const loadMessages = useCallback(
    async (convId: string) => {
      setLoadingMsgs(true);
      setMsgsError(null);
      try {
        const res = await apiFetch<{ messages: ChatMessage[] }>(`/api/messages/${convId}`);
        setMessages(res.messages || []);
        scrollToBottom('auto');

        const unreadFromOthers = (res.messages || []).filter(
          (m) => m.senderId !== user?.id
        );
        if (unreadFromOthers.length > 0 && document.visibilityState === 'visible') {
          await markConversationReadIfVisible(convId);
        }
      } catch (err) {
        setMsgsError(err);
        notify(err, 'error');
      } finally {
        setLoadingMsgs(false);
      }
    },
    [user?.id, markConversationReadIfVisible, notify, scrollToBottom]
  );

  useEffect(() => {
    loadConversations(true);
  }, [loadConversations]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    setEditingMsg(null);
    setSelectedMsgId(null);
    setShowGroupMembers(false);
    loadMessages(activeConvId);
  }, [activeConvId, loadMessages]);

  // Mark messages read when returning focus / tab visibility while a chat is open
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && activeConvIdRef.current) {
        const conv = conversations.find((c) => c.conversationId === activeConvIdRef.current);
        if (conv && conv.unreadCount > 0) {
          void markConversationReadIfVisible(activeConvIdRef.current);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [conversations, markConversationReadIfVisible]);

  // Real-time WebSocket synchronization
  useEffect(() => {
    const unsub = addWsListener((event, payload) => {
      if (event === 'chat:message') {
        const msg = payload as ChatMessage;
        if (msg.senderId !== user?.id) {
          // Always record real delivery to this active recipient session
          void apiFetch(`/api/messages/${msg.conversationId}/delivered`, {
            method: 'POST',
            body: JSON.stringify({ messageIds: [msg.id] }),
          }).catch(() => {});
        }

        if (msg.conversationId === activeConvIdRef.current) {
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          scrollToBottom('smooth');
          if (msg.senderId !== user?.id && document.visibilityState === 'visible') {
            void markConversationReadIfVisible(msg.conversationId, [msg.id]);
          }
        }
        void loadConversations(false);
      } else if (event === 'chat:edited') {
        const ev = payload as {
          id: string;
          conversationId: string;
          body: string;
          wasFiltered: boolean;
          isEdited: boolean;
          editedAt: string;
        };
        if (ev.conversationId === activeConvIdRef.current) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === ev.id
                ? {
                    ...m,
                    body: ev.body,
                    wasFiltered: ev.wasFiltered,
                    isEdited: true,
                    editedAt: ev.editedAt,
                  }
                : m
            )
          );
        }
        void loadConversations(false);
      } else if (event === 'chat:deleted') {
        const ev = payload as { id: string; conversationId: string; scope: 'me' | 'everyone'; deletedAt?: string };
        if (ev.conversationId === activeConvIdRef.current) {
          if (ev.scope === 'me') {
            setMessages((prev) => prev.filter((m) => m.id !== ev.id));
          } else {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === ev.id
                  ? {
                      ...m,
                      body: '',
                      deletedForEveryone: true,
                      deletedAt: ev.deletedAt || new Date().toISOString(),
                    }
                  : m
              )
            );
          }
        }
        void loadConversations(false);
      } else if (event === 'chat:receipt') {
        const ev = payload as {
          type: 'delivered' | 'read';
          conversationId: string;
          userId: string;
          messageIds: string[];
          deliveredAt?: string;
          readAt?: string;
        };
        if (ev.conversationId === activeConvIdRef.current) {
          setMessages((prev) =>
            prev.map((m) => {
              if (!ev.messageIds.includes(m.id) || m.senderId !== user?.id) return m;
              const prevSummary = m.receiptSummary;
              const total = Math.max(prevSummary.totalRecipients, 1);
              if (ev.type === 'read') {
                const nextRead = Math.min(total, prevSummary.readCount + 1);
                const nextDelivered = Math.max(prevSummary.deliveredCount, nextRead);
                return {
                  ...m,
                  receiptSummary: {
                    ...prevSummary,
                    totalRecipients: total,
                    deliveredCount: nextDelivered,
                    readCount: nextRead,
                    deliveredAt: prevSummary.deliveredAt || ev.readAt || null,
                    readAt: nextRead >= total ? ev.readAt || new Date().toISOString() : null,
                    status: nextRead >= total ? 'read' : 'delivered',
                  },
                };
              }
              const nextDelivered = Math.min(total, Math.max(prevSummary.deliveredCount, 1));
              return {
                ...m,
                receiptSummary: {
                  ...prevSummary,
                  totalRecipients: total,
                  deliveredCount: nextDelivered,
                  deliveredAt: prevSummary.deliveredAt || ev.deliveredAt || new Date().toISOString(),
                  status: prevSummary.status === 'read' ? 'read' : 'delivered',
                },
              };
            })
          );
          // Re-sync accurate counts for multi-member group receipts
          void apiFetch<{ messages: ChatMessage[] }>(`/api/messages/${ev.conversationId}`)
            .then((res) => setMessages(res.messages || []))
            .catch(() => {});
        }
        void loadConversations(false);
      } else if (event === 'conversation:updated' || event === 'conversation:read') {
        void loadConversations(false);
      }
    });
    return unsub;
  }, [addWsListener, loadConversations, markConversationReadIfVisible, scrollToBottom, user?.id]);

  // Real-time Supabase Postgres Changes fallback/mirror across instances
  useEffect(() => {
    if (!supabaseConnected || !user) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`edulearn-messages-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages' },
        (payload) => {
          const row = (payload.new || payload.old) as { conversation_id?: string } | undefined;
          if (row?.conversation_id && row.conversation_id === activeConvIdRef.current) {
            void loadMessages(row.conversation_id);
          }
          void loadConversations(false);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'message_receipts' },
        () => {
          if (activeConvIdRef.current) {
            void apiFetch<{ messages: ChatMessage[] }>(`/api/messages/${activeConvIdRef.current}`)
              .then((res) => setMessages(res.messages || []))
              .catch(() => {});
          }
          void loadConversations(false);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations' },
        () => {
          void loadConversations(false);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabaseConnected, user, loadMessages, loadConversations]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.conversationId === activeConvId) || null,
    [conversations, activeConvId]
  );

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (convFilter === 'unread' && c.unreadCount === 0) return false;
      if (convFilter === 'groups' && c.type !== 'group') return false;
      if (!searchTerm.trim()) return true;
      const q = searchTerm.trim().toLowerCase();
      return (
        c.title.toLowerCase().includes(q) ||
        c.peerName.toLowerCase().includes(q) ||
        (c.lastMessage || '').toLowerCase().includes(q)
      );
    });
  }, [conversations, convFilter, searchTerm]);

  const handleSelectConversation = (convId: string) => {
    setActiveConvId(convId);
    setMobilePane('chat');
  };

  const startEditMessage = (msg: ChatMessage) => {
    setEditingMsg(msg);
    setDraft(msg.body);
    setSelectedMsgId(null);
    requestAnimationFrame(() => composerInputRef.current?.focus());
  };

  const cancelEdit = () => {
    setEditingMsg(null);
    setDraft('');
  };

  const handleSubmitMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConvId || !draft.trim() || sending) return;
    const text = draft.trim();
    setSending(true);

    try {
      if (editingMsg) {
        const res = await apiFetch<{
          message: { id: string; body: string; wasFiltered: boolean; isEdited: boolean; editedAt: string };
        }>(`/api/messages/${activeConvId}/${editingMsg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ body: text }),
        });
        setMessages((prev) =>
          prev.map((m) =>
            m.id === editingMsg.id
              ? {
                  ...m,
                  body: res.message.body,
                  wasFiltered: res.message.wasFiltered,
                  isEdited: true,
                  editedAt: res.message.editedAt,
                }
              : m
          )
        );
        setEditingMsg(null);
        setDraft('');
        void loadConversations(false);
        return;
      }

      setDraft('');
      const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/${activeConvId}`, {
        method: 'POST',
        body: JSON.stringify({ body: text }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      scrollToBottom('smooth');
      void loadConversations(false);
    } catch (err) {
      notify(err, 'error');
    } finally {
      setSending(false);
    }
  };

  const handleConfirmDelete = async (scope: 'me' | 'everyone') => {
    if (!deleteTarget || !activeConvId || deleting) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/messages/${activeConvId}/${deleteTarget.id}?scope=${scope}`, {
        method: 'DELETE',
      });
      if (scope === 'me') {
        setMessages((prev) => prev.filter((m) => m.id !== deleteTarget.id));
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === deleteTarget.id
              ? { ...m, body: '', deletedForEveryone: true, deletedAt: new Date().toISOString() }
              : m
          )
        );
      }
      if (editingMsg?.id === deleteTarget.id) {
        cancelEdit();
      }
      setDeleteTarget(null);
      void loadConversations(false);
    } catch (err) {
      notify(err, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const openMessageInfo = async (msg: ChatMessage) => {
    if (!activeConvId) return;
    setInfoOpen(true);
    setInfoLoading(true);
    setInfoError(null);
    setInfoData(null);
    setSelectedMsgId(null);
    try {
      const res = await apiFetch<MessageInfoResponse>(`/api/messages/${activeConvId}/${msg.id}/info`);
      setInfoData(res);
    } catch (err) {
      setInfoError(getFriendlyClientError(err, lang).fullText);
    } finally {
      setInfoLoading(false);
    }
  };

  const handleReportMessage = async (msgId: string) => {
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ targetType: 'message', targetId: msgId, reason: 'Inappropriate message content' }),
      });
      notify(txt('تم الإبلاغ عن الرسالة للمراجعة', 'Message reported for moderation review'), 'success');
      setSelectedMsgId(null);
    } catch (err) {
      notify(err, 'error');
    }
  };

  const formatTimeShort = (iso: string | null) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  const formatDayHeader = (iso: string) => {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return txt('اليوم', 'Today');
    if (d.toDateString() === yesterday.toDateString()) return txt('أمس', 'Yesterday');
    return d.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.messages}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {wsConnected || supabaseConnected
              ? txt('مزامنة فورية للرسائل وإيصالات التسليم والقراءة', 'Real-time messages, delivery & read receipts active')
              : txt('اتصال نشط بالرسائل', 'Active messaging session')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setNewModalMode('direct')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#071A3D] dark:text-white hover:border-[#1769FF]"
          >
            <MessageSquarePlus className="w-4 h-4 text-[#1769FF]" />
            <span>{txt('محادثة جديدة', 'New Chat')}</span>
          </button>
          <button
            type="button"
            onClick={() => setNewModalMode('group')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold hover:bg-[#1254D4]"
          >
            <Users className="w-4 h-4" />
            <span>{txt('مجموعة جديدة', 'New Group')}</span>
          </button>
        </div>
      </div>

      {/* Main Two-Pane WhatsApp Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-13.5rem)] min-h-[540px]">
        {/* Left Conversation Sidebar */}
        <div
          className={`lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden ${
            mobilePane === 'chat' && activeConv ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Search & Filters */}
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={txt('ابحث في المحادثات...', 'Search conversations...')}
                className="w-full ps-9 pe-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
              />
            </div>
            <div className="flex gap-1.5">
              {(
                [
                  { id: 'all', label: txt('الكل', 'All') },
                  { id: 'unread', label: txt('غير المقروءة', 'Unread') },
                  { id: 'groups', label: txt('المجموعات', 'Groups') },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setConvFilter(f.id)}
                  className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                    convFilter === f.id
                      ? 'bg-[#1769FF] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Conversation List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {loadingConvs ? (
              <div className="p-6 text-center text-xs text-slate-500">
                {txt('جاري تحميل المحادثات...', 'Loading conversations...')}
              </div>
            ) : Boolean(convsError) && conversations.length === 0 ? (
              <div className="p-2">
                <ErrorBanner error={convsError} onRetry={() => loadConversations(true)} />
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <MessageSquare className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {txt('لا توجد محادثات مطابقة', 'No conversations yet')}
                </p>
                <p className="text-[11px] text-slate-400">
                  {txt(
                    'ابدأ محادثة مع أصدقائك أو أنشئ مجموعة دراسية.',
                    'Start a direct chat or create a study group.'
                  )}
                </p>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isActive = activeConvId === conv.conversationId;
                const lastMine = conv.lastMessageSenderId === user?.id;
                return (
                  <button
                    key={conv.conversationId}
                    type="button"
                    onClick={() => handleSelectConversation(conv.conversationId)}
                    className={`w-full text-start p-3 rounded-xl flex items-center gap-3 transition-colors ${
                      isActive
                        ? 'bg-[#1769FF]/10 border border-[#1769FF]/25'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 border border-transparent'
                    }`}
                  >
                    <div className="relative w-11 h-11 rounded-full bg-[#1769FF]/15 text-[#1769FF] font-bold text-sm flex items-center justify-center shrink-0">
                      {conv.type === 'group' ? (
                        <Users className="w-5 h-5" />
                      ) : (
                        conv.title.slice(0, 1).toUpperCase()
                      )}
                      {conv.peerOnline && (
                        <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`font-bold text-sm truncate ${isActive ? 'text-[#1769FF]' : 'text-[#071A3D] dark:text-white'}`}>
                          {conv.title}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono-tabular shrink-0">
                          {formatTimeShort(conv.lastMessageAt)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <div className="flex items-center gap-1 min-w-0 text-xs text-slate-500 dark:text-slate-400">
                          {lastMine && !conv.lastMessageDeleted && (
                            <StatusTicks status={conv.lastMessageStatus} lang={lang} />
                          )}
                          <span className={`truncate ${conv.lastMessageDeleted ? 'italic text-slate-400' : ''}`}>
                            {conv.lastMessageDeleted
                              ? txt('تم حذف هذه الرسالة', 'This message was deleted')
                              : conv.lastMessage || txt('ابدأ المحادثة...', 'Start messaging...')}
                          </span>
                        </div>
                        {conv.unreadCount > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#1769FF] text-white text-[11px] font-bold flex items-center justify-center tabular-nums shrink-0">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Conversation Panel */}
        <div
          className={`lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden ${
            mobilePane === 'list' && !activeConv ? 'hidden lg:flex' : !activeConv ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {!activeConv ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <EmptyState
                title={txt('اختر محادثة للبدء', 'Select a conversation')}
                description={txt(
                  'يمكنك إرسال الرسائل الفورية، تعديلها أو حذفها، وعرض إيصالات القراءة والتسليم الدقيقة لكل رسالة.',
                  'Send real-time messages, edit or delete your sent messages, and inspect exact delivery and read receipts.'
                )}
              />
            </div>
          ) : (
            <>
              {/* Active Conversation Header */}
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-[#F5F8FF]/70 dark:bg-slate-900">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobilePane('list')}
                    aria-label={txt('العودة إلى المحادثات', 'Back to conversations')}
                    className="lg:hidden p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    {lang === 'ar' ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
                  </button>

                  <div className="relative w-10 h-10 rounded-full bg-[#1769FF]/15 text-[#1769FF] font-bold flex items-center justify-center shrink-0">
                    {activeConv.type === 'group' ? (
                      <Users className="w-5 h-5" />
                    ) : (
                      activeConv.title.slice(0, 1).toUpperCase()
                    )}
                    {activeConv.peerOnline && (
                      <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
                    )}
                  </div>

                  <div className="min-w-0">
                    <h2 className="font-bold text-sm text-[#071A3D] dark:text-white truncate">{activeConv.title}</h2>
                    <p className="text-[11px] text-slate-500 truncate">
                      {activeConv.type === 'group'
                        ? `${activeConv.participants.length} ${txt('أعضاء', 'members')}`
                        : activeConv.peerOnline
                        ? txt('متصل الآن', 'Online now')
                        : activeConv.peerLastSeenAt
                        ? `${txt('آخر ظهور', 'Last seen')} ${formatTimeShort(activeConv.peerLastSeenAt)}`
                        : txt('غير متصل', 'Offline')}
                    </p>
                  </div>
                </div>

                {activeConv.type === 'group' && (
                  <button
                    type="button"
                    onClick={() => setShowGroupMembers((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-white dark:hover:bg-slate-800"
                  >
                    <Users className="w-3.5 h-3.5 text-[#1769FF]" />
                    <span>{txt('الأعضاء', 'Members')}</span>
                  </button>
                )}
              </div>

              {/* Optional Collapsible Group Participants Strip */}
              {showGroupMembers && activeConv.type === 'group' && (
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 flex flex-wrap gap-2">
                  {activeConv.participants.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                    >
                      <span className={`w-2 h-2 rounded-full ${p.isOnline ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                      <span className="font-medium">{p.fullName}</span>
                      <span className="text-slate-400">({p.role.replace('_', ' ')})</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Messages Feed */}
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-[#F5F8FF]/50 dark:bg-slate-950/30">
                {loadingMsgs ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    {txt('جاري تحميل الرسائل...', 'Loading messages...')}
                  </div>
                ) : Boolean(msgsError) && messages.length === 0 ? (
                  <ErrorBanner error={msgsError} onRetry={() => activeConvId && loadMessages(activeConvId)} />
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    {txt('لا توجد رسائل بعد. أرسل أول رسالة الآن!', 'No messages yet. Say hello!')}
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const isMine = m.senderId === user?.id;
                    const prevMsg = idx > 0 ? messages[idx - 1] : null;
                    const showDayHeader =
                      !prevMsg ||
                      new Date(prevMsg.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
                    const isSelected = selectedMsgId === m.id;
                    const canEdit = isMine && !m.deletedForEveryone;
                    const canViewInfo = isMine || isAdminMod;
                    const canDeleteForEveryone = (isMine || isAdminMod) && !m.deletedForEveryone;

                    return (
                      <React.Fragment key={m.id}>
                        {showDayHeader && (
                          <div className="flex justify-center my-2">
                            <span className="px-3 py-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-medium text-slate-500 shadow-2xs">
                              {formatDayHeader(m.createdAt)}
                            </span>
                          </div>
                        )}

                        <div className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`flex items-end gap-2 max-w-[85%] sm:max-w-[75%] ${
                              isMine ? 'flex-row-reverse' : 'flex-row'
                            }`}
                          >
                            {/* Message Bubble */}
                            <div
                              onClick={() => setSelectedMsgId((prev) => (prev === m.id ? null : m.id))}
                              className={`relative rounded-2xl px-4 py-2.5 text-sm shadow-xs transition-all cursor-pointer ${
                                m.deletedForEveryone
                                  ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                                  : isMine
                                  ? 'bg-[#1769FF] text-white'
                                  : 'bg-white dark:bg-slate-800 text-[#071A3D] dark:text-white border border-slate-200/70 dark:border-slate-700'
                              }`}
                            >
                              {!isMine && activeConv.type === 'group' && (
                                <p className="text-[11px] font-bold text-[#1769FF] dark:text-[#00A8FF] mb-0.5">
                                  {m.senderName}
                                </p>
                              )}

                              {m.deletedForEveryone ? (
                                <p className="inline-flex items-center gap-1.5 italic text-xs">
                                  <Ban className="w-3.5 h-3.5 shrink-0" />
                                  <span>{txt('تم حذف هذه الرسالة', 'This message was deleted')}</span>
                                </p>
                              ) : (
                                <p className="whitespace-pre-wrap break-words leading-relaxed">{m.body}</p>
                              )}

                              <div
                                className={`flex items-center justify-end gap-1.5 mt-1 text-[10px] ${
                                  m.deletedForEveryone
                                    ? 'text-slate-400'
                                    : isMine
                                    ? 'text-white/80'
                                    : 'text-slate-400'
                                }`}
                              >
                                {m.isEdited && !m.deletedForEveryone && (
                                  <span className="italic">{txt('تم التعديل', 'Edited')}</span>
                                )}
                                <span className="font-mono-tabular">{formatTimeShort(m.createdAt)}</span>
                                {isMine && !m.deletedForEveryone && (
                                  <StatusTicks status={m.receiptSummary.status} onDarkBubble lang={lang} />
                                )}
                              </div>
                            </div>

                            {/* Action Toolbar (always accessible on hover, focus, or click) */}
                            <div
                              className={`flex items-center gap-1 shrink-0 transition-opacity ${
                                isSelected ? 'opacity-100' : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100'
                              }`}
                            >
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => startEditMessage(m)}
                                  aria-label={txt(`تعديل الرسالة: ${m.body.slice(0, 20)}`, `Edit message: ${m.body.slice(0, 20)}`)}
                                  title={txt('تعديل', 'Edit')}
                                  className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-[#1769FF] shadow-2xs"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {canViewInfo && (
                                <button
                                  type="button"
                                  onClick={() => openMessageInfo(m)}
                                  aria-label={txt('معلومات الرسالة', 'Message info')}
                                  title={txt('معلومات', 'Info')}
                                  className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-[#00A8FF] shadow-2xs"
                                >
                                  <Info className="w-3.5 h-3.5" />
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setDeleteTarget(m)}
                                aria-label={txt('حذف الرسالة', 'Delete message')}
                                title={canDeleteForEveryone ? txt('حذف', 'Delete') : txt('حذف لدي فقط', 'Delete for me')}
                                className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600 shadow-2xs"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>

                              {!isMine && !m.deletedForEveryone && (
                                <button
                                  type="button"
                                  onClick={() => handleReportMessage(m.id)}
                                  aria-label={txt('الإبلاغ عن الرسالة', 'Report message')}
                                  title={txt('إبلاغ', 'Report')}
                                  className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-amber-600 shadow-2xs"
                                >
                                  <Flag className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Edit Banner */}
              {editingMsg && (
                <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-[#1769FF]/5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex items-center gap-2 text-xs">
                    <Pencil className="w-3.5 h-3.5 text-[#1769FF] shrink-0" />
                    <div className="min-w-0">
                      <p className="font-bold text-[#1769FF]">{txt('تعديل الرسالة', 'Editing message')}</p>
                      <p className="text-slate-500 truncate">{editingMsg.body}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={cancelEdit}
                    aria-label={txt('إلغاء التعديل', 'Cancel edit')}
                    className="p-1 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Message Composer */}
              <form onSubmit={handleSubmitMessage} className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2 bg-white dark:bg-slate-900">
                <input
                  ref={composerInputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={
                    editingMsg
                      ? txt('عدّل رسالتك...', 'Edit your message...')
                      : txt('اكتب رسالتك هنا...', 'Type a message...')
                  }
                  maxLength={2000}
                  className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                />
                <button
                  type="submit"
                  disabled={!draft.trim() || sending}
                  aria-label={editingMsg ? txt('حفظ التعديل', 'Save edit') : txt('إرسال الرسالة', 'Send message')}
                  className="px-4 py-2.5 rounded-xl bg-[#1769FF] text-white inline-flex items-center gap-1.5 text-sm font-semibold disabled:opacity-50 hover:bg-[#1254D4] transition-colors"
                >
                  {editingMsg ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                  <span className="hidden sm:inline">
                    {editingMsg ? txt('حفظ', 'Save') : txt('إرسال', 'Send')}
                  </span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Delete Confirmation Dialog */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label={txt('تأكيد حذف الرسالة', 'Confirm Delete Message')}
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-base text-[#071A3D] dark:text-white">
                  {txt('حذف الرسالة؟', 'Delete message?')}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {deleteTarget.senderId === user?.id && !deleteTarget.deletedForEveryone
                    ? txt(
                        'اختر ما إذا كنت تريد حذف الرسالة لديك فقط أو حذفها لدى الجميع.',
                        'Choose whether to delete this message only for yourself or for everyone in the chat.'
                      )
                    : txt(
                        'سيتم إزالة هذه الرسالة من عرضك الشخصي فقط.',
                        'This message will be removed from your own conversation view.'
                      )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                aria-label={txt('إغلاق', 'Close')}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!deleteTarget.deletedForEveryone && deleteTarget.body && (
              <div className="p-3 rounded-xl bg-[#F5F8FF] dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 line-clamp-3">
                {deleteTarget.body}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-1">
              {(deleteTarget.senderId === user?.id || isAdminMod) && !deleteTarget.deletedForEveryone && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => handleConfirmDelete('everyone')}
                  className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {deleting ? txt('جاري الحذف...', 'Deleting...') : txt('حذف لدى الجميع', 'Delete for everyone')}
                </button>
              )}

              <button
                type="button"
                disabled={deleting}
                onClick={() => handleConfirmDelete('me')}
                className="w-full py-2.5 px-4 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/50 text-xs font-semibold disabled:opacity-50"
              >
                {txt('حذف لدي فقط', 'Delete for me')}
              </button>

              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t.common.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Message Information Modal */}
      <MessageInfoModal
        open={infoOpen}
        loading={infoLoading}
        data={infoData}
        error={infoError}
        onClose={() => setInfoOpen(false)}
      />

      {/* New Direct / Group Conversation Modal */}
      <NewConversationModal
        open={newModalMode !== null}
        mode={newModalMode || 'direct'}
        onClose={() => setNewModalMode(null)}
        onCreated={(convId) => {
          setActiveConvId(convId);
          setMobilePane('chat');
          void loadConversations(false);
        }}
      />
    </div>
  );
}
