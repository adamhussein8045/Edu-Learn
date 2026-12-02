import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { verifyAuthToken, loadUserById, checkRateLimit, createNotification } from './auth';
import { db } from './db';
import { getSupabaseAdmin, isSupabaseServerEnabled } from './supabase';
import { sanitizeUserContent } from './moderation';
import { computeMessageReceiptSummary } from '../shared/messaging';

interface AuthedSocket extends WebSocket {
  userId?: string;
  userName?: string;
  userRole?: string;
  liveRoomId?: string;
  whiteboardId?: string;
}

const userSockets = new Map<string, Set<AuthedSocket>>();
const whiteboardRooms = new Map<string, Set<AuthedSocket>>();
const liveRooms = new Map<string, Set<AuthedSocket>>();
let activeWss: WebSocketServer | null = null;

export function broadcastToUser(userId: string, event: string, payload: unknown): void {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  const msg = JSON.stringify({ event, payload });
  for (const sock of sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(msg);
    }
  }
}

export function broadcastServerEvent(event: string, payload: unknown, filterRoles?: string[]): void {
  if (!activeWss) return;
  const msg = JSON.stringify({ event, payload });
  for (const client of activeWss.clients) {
    const sock = client as AuthedSocket;
    if (sock.readyState !== WebSocket.OPEN) continue;
    if (filterRoles && (!sock.userRole || !filterRoles.includes(sock.userRole))) continue;
    sock.send(msg);
  }
}

function broadcastToRoom(
  roomMap: Map<string, Set<AuthedSocket>>,
  roomId: string,
  event: string,
  payload: unknown,
  exclude?: AuthedSocket
): void {
  const set = roomMap.get(roomId);
  if (!set) return;
  const msg = JSON.stringify({ event, payload });
  for (const sock of set) {
    if (sock !== exclude && sock.readyState === WebSocket.OPEN) {
      sock.send(msg);
    }
  }
}

async function resolveSocketUser(token: string) {
  const admin = getSupabaseAdmin();
  if (admin) {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) return null;
    const { data: profile } = await admin
      .from('profiles')
      .select('id, full_name, role, account_status, deleted_at')
      .eq('id', data.user.id)
      .maybeSingle();
    if (!profile || profile.deleted_at || profile.account_status !== 'active') return null;
    return {
      id: profile.id as string,
      fullName: profile.full_name as string,
      role: profile.role as string,
    };
  }
  const verified = verifyAuthToken(token);
  if (!verified) return null;
  const user = loadUserById(verified.sub);
  if (!user || user.accountStatus !== 'active') return null;
  return {
    id: user.id,
    fullName: user.fullName,
    role: user.role,
  };
}

export function attachWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  activeWss = wss;

  wss.on('connection', async (ws: AuthedSocket, req) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const token = url.searchParams.get('token');
      if (!token) {
        ws.close(4001, 'Authentication required');
        return;
      }
      const user = await resolveSocketUser(token);
      if (!user) {
        ws.close(4001, 'Invalid or inactive session');
        return;
      }

      ws.userId = user.id;
      ws.userName = user.fullName;
      ws.userRole = user.role;

      if (!userSockets.has(user.id)) {
        userSockets.set(user.id, new Set());
      }
      userSockets.get(user.id)!.add(ws);

      const admin = getSupabaseAdmin();
      if (admin) {
        void admin
          .from('profiles')
          .update({ is_online: true, last_seen_at: new Date().toISOString() })
          .eq('id', user.id);
      } else if (!isSupabaseServerEnabled()) {
        db.prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          user.id
        );
      }

      ws.send(JSON.stringify({ event: 'connected', payload: { userId: user.id } }));

      ws.on('message', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString()) as { event: string; payload?: Record<string, unknown> };
          if (!ws.userId) return;
          void handleWsEvent(ws, parsed.event, parsed.payload || {});
        } catch {
          ws.send(JSON.stringify({ event: 'error', payload: { message: 'Malformed WebSocket message' } }));
        }
      });

      ws.on('close', () => {
        if (ws.userId) {
          const set = userSockets.get(ws.userId);
          if (set) {
            set.delete(ws);
            if (set.size === 0) {
              userSockets.delete(ws.userId);
              if (admin) {
                void admin
                  .from('profiles')
                  .update({ is_online: false, last_seen_at: new Date().toISOString() })
                  .eq('id', ws.userId);
              } else if (!isSupabaseServerEnabled()) {
                db.prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?').run(
                  new Date().toISOString(),
                  ws.userId
                );
              }
            }
          }
        }
        if (ws.whiteboardId) {
          whiteboardRooms.get(ws.whiteboardId)?.delete(ws);
        }
        if (ws.liveRoomId && ws.userId) {
          liveRooms.get(ws.liveRoomId)?.delete(ws);
          broadcastToRoom(liveRooms, ws.liveRoomId, 'live:participant_left', {
            userId: ws.userId,
          });
        }
      });
    } catch {
      ws.close(4000, 'Connection error');
    }
  });

  return wss;
}

async function handleWsEvent(ws: AuthedSocket, event: string, payload: Record<string, unknown>): Promise<void> {
  const userId = ws.userId!;
  const supabaseMode = isSupabaseServerEnabled();

  if (event === 'chat:send') {
    if (!checkRateLimit(`ws_chat:${userId}`, 30, 60_000)) {
      ws.send(JSON.stringify({ event: 'error', payload: { message: 'Rate limit exceeded for chat' } }));
      return;
    }
    const conversationId = String(payload.conversationId || '');
    const rawBody = String(payload.body || '').trim();
    if (!conversationId || !rawBody || rawBody.length > 2000) return;

    if (supabaseMode) return; // REST /api/messages/:id handles Supabase mode with full persistence

    const member = db
      .prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId);
    if (!member) return;

    const otherMembers = db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?')
      .all(conversationId, userId) as Array<{ user_id: string }>;

    for (const om of otherMembers) {
      const blocked = db
        .prepare(
          'SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
        )
        .get(userId, om.user_id, om.user_id, userId);
      if (blocked) {
        ws.send(JSON.stringify({ event: 'error', payload: { message: 'Messaging unavailable due to block settings' } }));
        return;
      }
    }

    const filtered = await sanitizeUserContent(rawBody);
    const msgId = randomUUID();
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(
        'INSERT INTO messages (id, conversation_id, sender_id, body, was_filtered, is_edited, deleted_for_everyone, created_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?)'
      ).run(msgId, conversationId, userId, filtered.cleanedText, filtered.flagged ? 1 : 0, now);
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conversationId);
      const insRec = db.prepare('INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, NULL, NULL)');
      for (const om of otherMembers) {
        insRec.run(msgId, om.user_id);
      }
    });
    tx();

    const out = {
      id: msgId,
      conversationId,
      senderId: userId,
      senderName: ws.userName || 'User',
      body: filtered.cleanedText,
      wasFiltered: filtered.flagged,
      isEdited: false,
      editedAt: null,
      deletedForEveryone: false,
      deletedAt: null,
      createdAt: now,
      receiptSummary: computeMessageReceiptSummary(otherMembers.map(() => ({ deliveredAt: null, readAt: null }))),
    };

    broadcastToUser(userId, 'chat:message', out);
    for (const om of otherMembers) {
      broadcastToUser(om.user_id, 'chat:message', out);
      createNotification(
        om.user_id,
        'رسالة جديدة',
        'New Message',
        `رسالة جديدة من ${ws.userName}`,
        `New message from ${ws.userName}`
      );
      broadcastToUser(om.user_id, 'notification:new', { from: ws.userName, conversationId });
    }
    return;
  }

  if (event === 'whiteboard:join') {
    const boardId = String(payload.boardId || '');
    if (!boardId) return;
    if (ws.whiteboardId) whiteboardRooms.get(ws.whiteboardId)?.delete(ws);
    ws.whiteboardId = boardId;
    if (!whiteboardRooms.has(boardId)) whiteboardRooms.set(boardId, new Set());
    whiteboardRooms.get(boardId)!.add(ws);
    return;
  }

  if (event === 'whiteboard:delta') {
    const boardId = String(payload.boardId || ws.whiteboardId || '');
    if (!boardId) return;
    broadcastToRoom(whiteboardRooms, boardId, 'whiteboard:delta', {
      boardId,
      senderId: userId,
      action: payload.action,
      pageIndex: payload.pageIndex,
      element: payload.element,
      pages: payload.pages,
    }, ws);
    return;
  }

  if (event === 'live:join') {
    const roomId = String(payload.roomId || '');
    if (!roomId) return;
    if (!supabaseMode) {
      const meeting = db.prepare('SELECT id, host_id FROM live_meetings WHERE id = ?').get(roomId) as
        | { id: string; host_id: string }
        | undefined;
      if (!meeting) return;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO meeting_attendance (meeting_id, user_id, joined_at, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(meeting_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at
      `).run(roomId, userId, now, now);
    }

    if (ws.liveRoomId) liveRooms.get(ws.liveRoomId)?.delete(ws);
    ws.liveRoomId = roomId;
    if (!liveRooms.has(roomId)) liveRooms.set(roomId, new Set());
    liveRooms.get(roomId)!.add(ws);

    const participants = Array.from(liveRooms.get(roomId) || []).map((s) => ({
      userId: s.userId,
      name: s.userName,
      role: s.userRole,
    }));

    broadcastToRoom(liveRooms, roomId, 'live:participants', { roomId, participants });
    return;
  }

  if (event === 'live:signal') {
    const targetUserId = String(payload.targetUserId || '');
    const roomId = String(payload.roomId || ws.liveRoomId || '');
    if (!targetUserId || !roomId) return;
    broadcastToUser(targetUserId, 'live:signal', {
      roomId,
      fromUserId: userId,
      fromName: ws.userName,
      signal: payload.signal,
    });
    return;
  }

  if (event === 'live:chat') {
    const roomId = String(payload.roomId || ws.liveRoomId || '');
    const rawBody = String(payload.body || '').trim();
    if (!roomId || !rawBody || rawBody.length > 1000) return;
    const filtered = await sanitizeUserContent(rawBody);
    broadcastToRoom(liveRooms, roomId, 'live:chat', {
      id: randomUUID(),
      roomId,
      senderId: userId,
      senderName: ws.userName,
      body: filtered.cleanedText,
      createdAt: new Date().toISOString(),
    });
    return;
  }

  if (event === 'live:host_action') {
    const roomId = String(payload.roomId || ws.liveRoomId || '');
    if (!roomId) return;
    if (!supabaseMode) {
      const meeting = db.prepare('SELECT host_id FROM live_meetings WHERE id = ?').get(roomId) as
        | { host_id: string }
        | undefined;
      if (!meeting || (meeting.host_id !== userId && ws.userRole !== 'admin' && ws.userRole !== 'super_admin')) {
        return;
      }
    } else if (!['teacher', 'admin', 'super_admin'].includes(ws.userRole || '')) {
      return;
    }
    broadcastToRoom(liveRooms, roomId, 'live:host_action', {
      roomId,
      action: payload.action,
      targetUserId: payload.targetUserId,
    });
  }
}
