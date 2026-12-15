import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './AuthContext';
import type { MessageItem, NotificationItem } from '../lib/types';

export interface IncomingCallEvent {
  callId: string;
  conversationId: string | null;
  roomName: string;
  callType: 'audio' | 'video';
  callerId: string;
  callerName: string;
  callerUsername: string;
  callerAvatar: string | null;
}

export interface ActiveCallSession {
  callId: string;
  conversationId: string | null;
  roomName: string;
  callType: 'audio' | 'video';
  peerId: string;
  peerName: string;
  peerAvatar: string | null;
  direction: 'incoming' | 'outgoing';
  status: 'ringing' | 'connecting' | 'connected';
  startedAt?: string; // authoritative call start timestamp from the server
}

type WsListener = (event: string, payload: Record<string, unknown>) => void;

interface RealtimeContextValue {
  connected: boolean;
  typingByConversation: Record<string, string[]>;
  sendTyping: (conversationId: string, isTyping: boolean) => void;
  sendSignal: (payload: Record<string, unknown>) => void;
  subscribe: (fn: WsListener) => () => void;
  incomingCall: IncomingCallEvent | null;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallEvent | null>>;
  activeCall: ActiveCallSession | null;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallSession | null>>;
}

const RealtimeContext = React.createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { user, wsToken } = useAuth();
  const queryClient = useQueryClient();
  const wsRef = React.useRef<WebSocket | null>(null);
  const listenersRef = React.useRef<Set<WsListener>>(new Set());
  const [connected, setConnected] = React.useState(false);
  const [typingByConversation, setTypingByConversation] = React.useState<Record<string, string[]>>({});
  const [incomingCall, setIncomingCall] = React.useState<IncomingCallEvent | null>(null);
  const [activeCall, setActiveCall] = React.useState<ActiveCallSession | null>(null);
  const typingTimeoutsRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  React.useEffect(() => {
    if (!user) {
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
      return;
    }

    let closedByEffect = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByEffect) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const tokenQuery = wsToken ? `?token=${encodeURIComponent(wsToken)}` : '';
      const socket = new WebSocket(`${proto}//${window.location.host}/ws${tokenQuery}`);
      wsRef.current = socket;

      socket.onopen = () => {
        attempt = 0;
        setConnected(true);
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      };

      socket.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
          const { event, payload } = parsed;

          for (const fn of listenersRef.current) {
            fn(event, payload);
          }

          const updateInfiniteMessages = (
            conversationId: string,
            updater: (
              pages: Array<{ messages: MessageItem[]; hasMore: boolean }>
            ) => Array<{ messages: MessageItem[]; hasMore: boolean }>
          ) => {
            queryClient.setQueryData<{
              pages: Array<{ messages: MessageItem[]; hasMore: boolean }>;
              pageParams: unknown[];
            }>(['messages', conversationId], (prev) => {
              if (!prev || !Array.isArray(prev.pages) || prev.pages.length === 0) return prev;
              return { ...prev, pages: updater(prev.pages) };
            });
          };

          if (event === 'message:new') {
            const msg = payload as unknown as MessageItem;
            updateInfiniteMessages(msg.conversation_id, (pages) => {
              const alreadyExists = pages.some((p) => p.messages.some((m) => m.id === msg.id));
              if (alreadyExists) return pages;
              const first = pages[0];
              return [{ ...first, messages: [...first.messages, msg] }, ...pages.slice(1)];
            });
            void queryClient.invalidateQueries({ queryKey: ['conversations'] });
          } else if (event === 'message:updated') {
            const msg = payload as unknown as MessageItem;
            updateInfiniteMessages(msg.conversation_id, (pages) =>
              pages.map((p) => ({
                ...p,
                messages: p.messages.map((m) => (m.id === msg.id ? msg : m)),
              }))
            );
          } else if (event === 'message:deleted') {
            const { id, conversationId } = payload as { id: string; conversationId: string };
            updateInfiniteMessages(conversationId, (pages) =>
              pages.map((p) => ({
                ...p,
                messages: p.messages.map((m) =>
                  m.id === id
                    ? { ...m, is_deleted: true, content: 'This message was deleted', attachments: [], saved_state: null }
                    : m
                ),
              }))
            );
            void queryClient.invalidateQueries({ queryKey: ['saved-messages'] });
          } else if (event === 'message:expired') {
            const { id, conversationId } = payload as { id: string; conversationId: string };
            updateInfiniteMessages(conversationId, (pages) =>
              pages.map((p) => ({
                ...p,
                messages: p.messages.filter((m) => m.id !== id),
              }))
            );
            void queryClient.invalidateQueries({ queryKey: ['conversations'] });
          } else if (event === 'message:saved') {
            const { messageId, conversationId, saved_state } = payload as {
              messageId: string;
              conversationId: string;
              saved_state: MessageItem['saved_state'];
            };
            updateInfiniteMessages(conversationId, (pages) =>
              pages.map((p) => ({
                ...p,
                messages: p.messages.map((m) => (m.id === messageId ? { ...m, saved_state } : m)),
              }))
            );
            void queryClient.invalidateQueries({ queryKey: ['saved-messages'] });
          } else if (event === 'message:reaction') {
            const { messageId, conversationId, reactions } = payload as {
              messageId: string;
              conversationId: string;
              reactions: MessageItem['reactions'];
            };
            updateInfiniteMessages(conversationId, (pages) =>
              pages.map((p) => ({
                ...p,
                messages: p.messages.map((m) => (m.id === messageId ? { ...m, reactions } : m)),
              }))
            );
          } else if (event === 'message:pinned') {
            const { messageId, conversationId, is_pinned } = payload as {
              messageId: string;
              conversationId: string;
              is_pinned: boolean;
            };
            updateInfiniteMessages(conversationId, (pages) =>
              pages.map((p) => ({
                ...p,
                messages: p.messages.map((m) => (m.id === messageId ? { ...m, is_pinned } : m)),
              }))
            );
          } else if (event === 'receipt:update') {
            const { conversationId } = payload as { conversationId: string };
            void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
          } else if (event === 'conversation:updated' || event === 'presence:update') {
            void queryClient.invalidateQueries({ queryKey: ['conversations'] });
          } else if (event === 'follow:changed') {
            void queryClient.invalidateQueries({ queryKey: ['profile'] });
            void queryClient.invalidateQueries({ queryKey: ['follow-list'] });
            void queryClient.invalidateQueries({ queryKey: ['follow-requests'] });
            void queryClient.invalidateQueries({ queryKey: ['profiles-discover'] });
            void queryClient.invalidateQueries({ queryKey: ['global-search'] });
          } else if (event === 'follow:request_updated') {
            void queryClient.invalidateQueries({ queryKey: ['follow-requests'] });
            void queryClient.invalidateQueries({ queryKey: ['profile'] });
            void queryClient.invalidateQueries({ queryKey: ['follow-list'] });
          } else if (event === 'notification:new') {
            const notif = payload as unknown as NotificationItem;
            queryClient.setQueryData<{ notifications: NotificationItem[] }>(['notifications'], (prev) => {
              if (!prev) return { notifications: [notif] };
              if (prev.notifications.some((n) => n.id === notif.id)) return prev;
              return { notifications: [notif, ...prev.notifications] };
            });
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
              new Notification(notif.title, { body: notif.body });
            }
          } else if (event === 'typing:start') {
            const { conversationId, userId } = payload as { conversationId: string; userId: string };
            setTypingByConversation((prev) => {
              const curr = prev[conversationId] || [];
              if (curr.includes(userId)) return prev;
              return { ...prev, [conversationId]: [...curr, userId] };
            });
            const key = `${conversationId}:${userId}`;
            const oldT = typingTimeoutsRef.current.get(key);
            if (oldT) clearTimeout(oldT);
            typingTimeoutsRef.current.set(
              key,
              setTimeout(() => {
                setTypingByConversation((prev) => ({
                  ...prev,
                  [conversationId]: (prev[conversationId] || []).filter((id) => id !== userId),
                }));
              }, 3500)
            );
          } else if (event === 'typing:stop') {
            const { conversationId, userId } = payload as { conversationId: string; userId: string };
            setTypingByConversation((prev) => ({
              ...prev,
              [conversationId]: (prev[conversationId] || []).filter((id) => id !== userId),
            }));
          } else if (event === 'call:incoming') {
            setIncomingCall(payload as unknown as IncomingCallEvent);
          } else if (event === 'call:accepted') {
            const accepted = payload as unknown as { startedAt?: string };
            setActiveCall((prev) => (prev ? { ...prev, status: 'connected', startedAt: accepted.startedAt } : prev));
          } else if (event === 'call:rejected' || event === 'call:ended') {
            setIncomingCall(null);
            setActiveCall(null);
            void queryClient.invalidateQueries({ queryKey: ['calls'] });
          }
        } catch {
          // ignore malformed event
        }
      };

      socket.onclose = () => {
        setConnected(false);
        if (!closedByEffect) {
          const delay = Math.min(8000, 1000 * Math.pow(1.5, attempt++));
          reconnectTimer = setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [user, wsToken, queryClient]);

  const sendTyping = React.useCallback((conversationId: string, isTyping: boolean) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ event: isTyping ? 'typing:start' : 'typing:stop', payload: { conversationId } }));
  }, []);

  const sendSignal = React.useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ event: 'webrtc:signal', payload }));
  }, []);

  const subscribe = React.useCallback((fn: WsListener) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  }, []);

  return (
    <RealtimeContext.Provider
      value={{
        connected,
        typingByConversation,
        sendTyping,
        sendSignal,
        subscribe,
        incomingCall,
        setIncomingCall,
        activeCall,
        setActiveCall,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  const ctx = React.useContext(RealtimeContext);
  if (!ctx) throw new Error('useRealtime must be used within RealtimeProvider');
  return ctx;
}
