import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db';
import { getSupabaseAdmin } from '../supabase';
import { asyncHandler } from '../asyncHandler';
import {
  requireAuth,
  checkRateLimit,
  createNotification,
  recordAuditLog,
  type AuthedRequest,
} from '../auth';
import {
  generateFriendshipCode,
  hashFriendshipCode,
  isValidFriendshipCode,
  normalizeFriendshipCode,
} from '../../shared/friendshipCode';
import { sanitizeUserContent } from '../moderation';
import { broadcastToUser } from '../ws';
import {
  computeMessageReceiptSummary,
  type ChatConversation,
  type ChatMessage,
  type ChatParticipant,
  type MessageReceiptEntry,
} from '../../shared/messaging';
import {
  handleRouteError,
  sendSmartError,
  sendZodValidationError,
} from '../errorHandler';

export const messagingRouter = Router();

interface RawUserRow {
  id: string;
  full_name: string;
  avatar_url: string | null;
  role: string;
  is_online: boolean | number;
  last_seen_at: string | null;
}

function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === '1';
}

function formatMessageRow(
  row: Record<string, unknown>,
  sender: { full_name?: string; avatar_url?: string | null } | undefined,
  recipientReceipts: Array<{ deliveredAt: string | null; readAt: string | null }>
): ChatMessage {
  const deletedForEveryone = toBool(row.deleted_for_everyone);
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    senderId: String(row.sender_id),
    senderName: sender?.full_name || String(row.sender_name || 'User'),
    senderAvatar: sender?.avatar_url || null,
    body: deletedForEveryone ? '' : String(row.body || ''),
    wasFiltered: toBool(row.was_filtered),
    isEdited: toBool(row.is_edited),
    editedAt: row.edited_at ? String(row.edited_at) : null,
    deletedForEveryone,
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    createdAt: String(row.created_at),
    receiptSummary: computeMessageReceiptSummary(recipientReceipts),
  };
}

// ==========================================
// FRIENDSHIP CODES & FRIENDS (SUPABASE + SQLITE)
// ==========================================
messagingRouter.get(
  '/friends/code',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: row } = await admin
        .from('friendship_codes')
        .select('code_encrypted_or_owner_only, rotated_at')
        .eq('user_id', uid)
        .maybeSingle();

      if (!row) {
        const now = new Date().toISOString();
        for (let i = 0; i < 10; i++) {
          const code = generateFriendshipCode();
          const codeHash = hashFriendshipCode(code);
          const { data: collision } = await admin
            .from('friendship_codes')
            .select('user_id')
            .eq('code_hash', codeHash)
            .maybeSingle();
          if (!collision) {
            const { error: insErr } = await admin.from('friendship_codes').insert({
              user_id: uid,
              code_encrypted_or_owner_only: code,
              code_hash: codeHash,
              rotated_at: now,
            });
            if (insErr) {
              handleRouteError(res, 'friends.code.create', insErr, 'DB_WRITE_FAILED');
              return;
            }
            res.json({ code, rotatedAt: now });
            return;
          }
        }
        sendSmartError(res, 500, 'DB_WRITE_FAILED', {
          overrideAr: 'تعذر إنشاء رمز صداقة فريد حالياً.',
          overrideEn: 'Unable to allocate a unique friendship code right now.',
        });
        return;
      }

      res.json({ code: row.code_encrypted_or_owner_only, rotatedAt: row.rotated_at });
      return;
    }

    const row = db
      .prepare('SELECT code, rotated_at FROM friendship_codes WHERE user_id = ?')
      .get(uid) as { code: string; rotated_at: string } | undefined;

    if (!row) {
      const code = generateFriendshipCode();
      const now = new Date().toISOString();
      db.prepare('INSERT INTO friendship_codes (user_id, code, code_hash, rotated_at) VALUES (?, ?, ?, ?)').run(
        uid,
        code,
        hashFriendshipCode(code),
        now
      );
      res.json({ code, rotatedAt: now });
      return;
    }

    res.json({ code: row.code, rotatedAt: row.rotated_at });
  })
);

messagingRouter.post(
  '/friends/code/regenerate',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    if (!checkRateLimit(`regen_code:${uid}`, 5, 60_000)) {
      sendSmartError(res, 429, 'RATE_LIMITED', { meta: { retryAfterSeconds: 60 } });
      return;
    }
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      for (let i = 0; i < 10; i++) {
        const newCode = generateFriendshipCode();
        const newHash = hashFriendshipCode(newCode);
        const { data: collision } = await admin
          .from('friendship_codes')
          .select('user_id')
          .eq('code_hash', newHash)
          .maybeSingle();
        if (!collision) {
          const { error: upsertErr } = await admin
            .from('friendship_codes')
            .upsert({
              user_id: uid,
              code_encrypted_or_owner_only: newCode,
              code_hash: newHash,
              rotated_at: now,
            });
          if (upsertErr) {
            handleRouteError(res, 'friends.code.regenerate', upsertErr, 'DB_WRITE_FAILED');
            return;
          }
          recordAuditLog(uid, 'friendship_code_regenerated', 'user', uid);
          res.json({ code: newCode, rotatedAt: now });
          return;
        }
      }
      sendSmartError(res, 500, 'DB_WRITE_FAILED', {
        overrideAr: 'تعذر تجديد رمز الصداقة حالياً.',
        overrideEn: 'Unable to regenerate your friendship code right now.',
      });
      return;
    }

    for (let i = 0; i < 10; i++) {
      const newCode = generateFriendshipCode();
      const newHash = hashFriendshipCode(newCode);
      const collision = db.prepare('SELECT 1 FROM friendship_codes WHERE code_hash = ?').get(newHash);
      if (!collision) {
        db.prepare('UPDATE friendship_codes SET code = ?, code_hash = ?, rotated_at = ? WHERE user_id = ?').run(
          newCode,
          newHash,
          now,
          uid
        );
        recordAuditLog(uid, 'friendship_code_regenerated', 'user', uid);
        res.json({ code: newCode, rotatedAt: now });
        return;
      }
    }
    sendSmartError(res, 500, 'DB_WRITE_FAILED', {
      overrideAr: 'تعذر تجديد رمز الصداقة حالياً.',
      overrideEn: 'Unable to regenerate your friendship code right now.',
    });
  })
);

messagingRouter.get(
  '/friends/list',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const admin = getSupabaseAdmin();

    if (admin) {
      const [friendRowsRes, inRes, outRes, blockedRes] = await Promise.all([
        admin.from('friendships').select('user_a, user_b, created_at').or(`user_a.eq.${uid},user_b.eq.${uid}`),
        admin
          .from('friend_requests')
          .select('id, sender_id, created_at, profiles:sender_id(full_name, avatar_url)')
          .eq('receiver_id', uid)
          .eq('status', 'pending')
          .order('created_at', { ascending: false }),
        admin
          .from('friend_requests')
          .select('id, receiver_id, created_at, profiles:receiver_id(full_name, avatar_url)')
          .eq('sender_id', uid)
          .eq('status', 'pending')
          .order('created_at', { ascending: false }),
        admin
          .from('blocked_users')
          .select('blocked_id, created_at, profiles:blocked_id(full_name)')
          .eq('blocker_id', uid),
      ]);

      const friendIds = (friendRowsRes.data || []).map((f) => (f.user_a === uid ? f.user_b : f.user_a));
      let friendProfiles: RawUserRow[] = [];
      if (friendIds.length > 0) {
        const { data: profs } = await admin
          .from('profiles')
          .select('id, full_name, avatar_url, role, is_online, last_seen_at')
          .in('id', friendIds)
          .is('deleted_at', null);
        friendProfiles = (profs || []) as RawUserRow[];
      }
      const friendDateByPeer = new Map<string, string>();
      for (const f of friendRowsRes.data || []) {
        friendDateByPeer.set(f.user_a === uid ? f.user_b : f.user_a, f.created_at);
      }

      const friends = friendProfiles
        .map((p) => ({
          id: p.id,
          full_name: p.full_name,
          avatar_url: p.avatar_url,
          role: p.role,
          is_online: p.is_online ? 1 : 0,
          last_seen_at: p.last_seen_at,
          friended_at: friendDateByPeer.get(p.id) || '',
        }))
        .sort((a, b) => a.full_name.localeCompare(b.full_name));

      const incoming = (inRes.data || []).map((r: Record<string, unknown>) => {
        const p = r.profiles as { full_name?: string; avatar_url?: string | null } | null;
        return {
          id: r.id,
          sender_id: r.sender_id,
          full_name: p?.full_name || 'User',
          avatar_url: p?.avatar_url || null,
          created_at: r.created_at,
        };
      });

      const outgoing = (outRes.data || []).map((r: Record<string, unknown>) => {
        const p = r.profiles as { full_name?: string; avatar_url?: string | null } | null;
        return {
          id: r.id,
          receiver_id: r.receiver_id,
          full_name: p?.full_name || 'User',
          avatar_url: p?.avatar_url || null,
          created_at: r.created_at,
        };
      });

      const blocked = (blockedRes.data || []).map((b: Record<string, unknown>) => {
        const p = b.profiles as { full_name?: string } | null;
        return {
          id: b.blocked_id,
          full_name: p?.full_name || 'User',
          created_at: b.created_at,
        };
      });

      res.json({ friends, incoming, outgoing, blocked });
      return;
    }

    const friends = db
      .prepare(
        `SELECT u.id, u.full_name, u.avatar_url, u.role, u.is_online, u.last_seen_at, f.created_at as friended_at
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
         WHERE (f.user_a = ? OR f.user_b = ?) AND u.deleted_at IS NULL
         ORDER BY u.full_name ASC`
      )
      .all(uid, uid, uid);

    const incoming = db
      .prepare(
        `SELECT fr.id, fr.sender_id, u.full_name, u.avatar_url, fr.created_at
         FROM friend_requests fr
         JOIN users u ON u.id = fr.sender_id
         WHERE fr.receiver_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`
      )
      .all(uid);

    const outgoing = db
      .prepare(
        `SELECT fr.id, fr.receiver_id, u.full_name, u.avatar_url, fr.created_at
         FROM friend_requests fr
         JOIN users u ON u.id = fr.receiver_id
         WHERE fr.sender_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`
      )
      .all(uid);

    const blocked = db
      .prepare(
        `SELECT b.blocked_id as id, u.full_name, b.created_at
         FROM blocked_users b
         JOIN users u ON u.id = b.blocked_id
         WHERE b.blocker_id = ?`
      )
      .all(uid);

    res.json({ friends, incoming, outgoing, blocked });
  })
);

messagingRouter.post(
  '/friends/request',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const senderId = req.user!.id;
    if (!checkRateLimit(`friend_req:${senderId}`, 10, 60_000)) {
      sendSmartError(res, 429, 'RATE_LIMITED', { meta: { retryAfterSeconds: 60 } });
      return;
    }

    const schema = z.object({ code: z.string().trim().min(7).max(10) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !isValidFriendshipCode(parsed.data.code)) {
      sendSmartError(res, 400, 'INVALID_FRIENDSHIP_CODE');
      return;
    }

    const normalized = normalizeFriendshipCode(parsed.data.code);
    const codeHash = hashFriendshipCode(normalized);
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: targetRow } = await admin
        .from('friendship_codes')
        .select('user_id')
        .eq('code_hash', codeHash)
        .maybeSingle();
      if (!targetRow) {
        sendSmartError(res, 404, 'NOT_FOUND', {
          overrideAr: 'لا يوجد حساب نشط مرتبط برمز الصداقة هذا.',
          overrideEn: 'No active account was found with that friendship code.',
          hintOverrideAr: 'تأكد من كتابة الرمز الصحيح من 3 أحرف كبيرة و4 أرقام ثم أعد المحاولة.',
          hintOverrideEn: 'Verify the 3-letter, 4-digit friendship code with the recipient and try again.',
        });
        return;
      }
      const targetId = String(targetRow.user_id);
      if (targetId === senderId) {
        sendSmartError(res, 400, 'CANNOT_MODIFY_SELF', {
          overrideAr: 'لا يمكنك إرسال طلب صداقة إلى حسابك الشخصي.',
          overrideEn: 'You cannot send a friend request to yourself.',
          hintOverrideAr: 'اطلب رمز الصداقة الخاص بالمستخدم الآخر لإضافته.',
          hintOverrideEn: 'Enter another user’s friendship code to connect with them.',
        });
        return;
      }

      const { data: blocked } = await admin
        .from('blocked_users')
        .select('blocker_id')
        .or(`and(blocker_id.eq.${senderId},blocked_id.eq.${targetId}),and(blocker_id.eq.${targetId},blocked_id.eq.${senderId})`)
        .limit(1);
      if (blocked && blocked.length > 0) {
        sendSmartError(res, 403, 'USER_BLOCKED');
        return;
      }

      const { data: priv } = await admin
        .from('privacy_settings')
        .select('friend_request_policy')
        .eq('user_id', targetId)
        .maybeSingle();
      if (priv?.friend_request_policy === 'nobody') {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'هذا المستخدم لا يقبل طلبات الصداقة حالياً حسب إعدادات الخصوصية.',
          overrideEn: 'This user is not accepting friend requests based on their privacy settings.',
        });
        return;
      }

      const [a, b] = senderId < targetId ? [senderId, targetId] : [targetId, senderId];
      const { data: alreadyFriends } = await admin
        .from('friendships')
        .select('user_a')
        .eq('user_a', a)
        .eq('user_b', b)
        .maybeSingle();
      if (alreadyFriends) {
        sendSmartError(res, 409, 'CONFLICT', {
          overrideAr: 'أنتما أصدقاء بالفعل.',
          overrideEn: 'You are already friends with this user.',
        });
        return;
      }

      const { data: pending } = await admin
        .from('friend_requests')
        .select('id')
        .eq('status', 'pending')
        .or(`and(sender_id.eq.${senderId},receiver_id.eq.${targetId}),and(sender_id.eq.${targetId},receiver_id.eq.${senderId})`)
        .limit(1);
      if (pending && pending.length > 0) {
        sendSmartError(res, 409, 'CONFLICT', {
          overrideAr: 'يوجد طلب صداقة قيد الانتظار بالفعل بينكما.',
          overrideEn: 'A pending friend request already exists between you and this user.',
        });
        return;
      }

      const reqId = randomUUID();
      const now = new Date().toISOString();
      const { error: reqErr } = await admin.from('friend_requests').insert({
        id: reqId,
        sender_id: senderId,
        receiver_id: targetId,
        status: 'pending',
        created_at: now,
        updated_at: now,
      });
      if (reqErr) {
        handleRouteError(res, 'friends.request.create', reqErr, 'DB_WRITE_FAILED');
        return;
      }

      createNotification(
        targetId,
        'طلب صداقة جديد',
        'New Friend Request',
        `أرسل ${req.user!.fullName} طلب صداقة إليك`,
        `${req.user!.fullName} sent you a friend request`
      );
      broadcastToUser(targetId, 'notification:new', { type: 'friend_request' });
      res.status(201).json({ requestId: reqId });
      return;
    }

    const targetRow = db
      .prepare('SELECT user_id FROM friendship_codes WHERE code_hash = ?')
      .get(codeHash) as { user_id: string } | undefined;

    if (!targetRow) {
      sendSmartError(res, 404, 'NOT_FOUND', {
        overrideAr: 'لا يوجد حساب نشط مرتبط برمز الصداقة هذا.',
        overrideEn: 'No active account was found with that friendship code.',
        hintOverrideAr: 'تأكد من كتابة الرمز الصحيح من 3 أحرف كبيرة و4 أرقام ثم أعد المحاولة.',
        hintOverrideEn: 'Verify the 3-letter, 4-digit friendship code with the recipient and try again.',
      });
      return;
    }

    const targetId = targetRow.user_id;
    if (targetId === senderId) {
      sendSmartError(res, 400, 'CANNOT_MODIFY_SELF', {
        overrideAr: 'لا يمكنك إرسال طلب صداقة إلى حسابك الشخصي.',
        overrideEn: 'You cannot send a friend request to yourself.',
        hintOverrideAr: 'اطلب رمز الصداقة الخاص بالمستخدم الآخر لإضافته.',
        hintOverrideEn: 'Enter another user’s friendship code to connect with them.',
      });
      return;
    }

    const blocked = db
      .prepare('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
      .get(senderId, targetId, targetId, senderId);
    if (blocked) {
      sendSmartError(res, 403, 'USER_BLOCKED');
      return;
    }

    const priv = db
      .prepare('SELECT friend_request_policy FROM privacy_settings WHERE user_id = ?')
      .get(targetId) as { friend_request_policy: string } | undefined;
    if (priv?.friend_request_policy === 'nobody') {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'هذا المستخدم لا يقبل طلبات الصداقة حالياً حسب إعدادات الخصوصية.',
        overrideEn: 'This user is not accepting friend requests based on their privacy settings.',
      });
      return;
    }

    const [a, b] = senderId < targetId ? [senderId, targetId] : [targetId, senderId];
    if (db.prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b)) {
      sendSmartError(res, 409, 'CONFLICT', {
        overrideAr: 'أنتما أصدقاء بالفعل.',
        overrideEn: 'You are already friends with this user.',
      });
      return;
    }

    const existingPending = db
      .prepare("SELECT id FROM friend_requests WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) AND status = 'pending'")
      .get(senderId, targetId, targetId, senderId);
    if (existingPending) {
      sendSmartError(res, 409, 'CONFLICT', {
        overrideAr: 'يوجد طلب صداقة قيد الانتظار بالفعل بينكما.',
        overrideEn: 'A pending friend request already exists between you and this user.',
      });
      return;
    }

    const reqId = randomUUID();
    const now = new Date().toISOString();
    db.prepare("INSERT INTO friend_requests (id, sender_id, receiver_id, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)").run(
      reqId,
      senderId,
      targetId,
      now,
      now
    );

    createNotification(
      targetId,
      'طلب صداقة جديد',
      'New Friend Request',
      `أرسل ${req.user!.fullName} طلب صداقة إليك`,
      `${req.user!.fullName} sent you a friend request`
    );
    broadcastToUser(targetId, 'notification:new', { type: 'friend_request' });
    res.status(201).json({ requestId: reqId });
  })
);

async function ensureDirectConversationSupabase(userA: string, userB: string, now: string): Promise<string> {
  const admin = getSupabaseAdmin()!;
  const { data: myMemberships } = await admin
    .from('conversation_members')
    .select('conversation_id')
    .eq('user_id', userA);
  const myConvIds = (myMemberships || []).map((m) => m.conversation_id as string);

  if (myConvIds.length > 0) {
    const { data: shared } = await admin
      .from('conversation_members')
      .select('conversation_id')
      .eq('user_id', userB)
      .in('conversation_id', myConvIds);

    for (const s of shared || []) {
      const { data: conv } = await admin
        .from('conversations')
        .select('id, type')
        .eq('id', s.conversation_id)
        .maybeSingle();
      if (conv && (!conv.type || conv.type === 'direct')) {
        return conv.id as string;
      }
    }
  }

  const convId = randomUUID();
  const { error: convErr } = await admin.from('conversations').insert({
    id: convId,
    type: 'direct',
    title: '',
    created_by: userA,
    created_at: now,
    updated_at: now,
  });
  if (convErr) {
    // Fallback if migration 0003 columns aren't created yet
    const { error: fallbackErr } = await admin.from('conversations').insert({ id: convId, created_at: now });
    if (fallbackErr) throw fallbackErr;
  }
  const { error: memErr } = await admin.from('conversation_members').insert([
    { conversation_id: convId, user_id: userA, last_read_at: now },
    { conversation_id: convId, user_id: userB, last_read_at: now },
  ]);
  if (memErr) throw memErr;
  return convId;
}

function ensureDirectConversationSqlite(userA: string, userB: string, now: string): string {
  const existing = db
    .prepare(
      `SELECT cm1.conversation_id
       FROM conversation_members cm1
       JOIN conversation_members cm2 ON cm1.conversation_id = cm2.conversation_id
       JOIN conversations c ON c.id = cm1.conversation_id
       WHERE cm1.user_id = ? AND cm2.user_id = ? AND COALESCE(c.type, 'direct') = 'direct'
       LIMIT 1`
    )
    .get(userA, userB) as { conversation_id: string } | undefined;

  if (existing) return existing.conversation_id;

  const convId = randomUUID();
  db.prepare("INSERT INTO conversations (id, type, title, created_by, created_at, updated_at) VALUES (?, 'direct', '', ?, ?, ?)").run(
    convId,
    userA,
    now,
    now
  );
  db.prepare("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, 'member', ?, ?)").run(
    convId,
    userA,
    now,
    now
  );
  db.prepare("INSERT INTO conversation_members (conversation_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, 'member', ?, ?)").run(
    convId,
    userB,
    now,
    now
  );
  return convId;
}

messagingRouter.post(
  '/friends/respond',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      requestId: z.string().min(1),
      action: z.enum(['accept', 'reject', 'cancel']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const uid = req.user!.id;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: fr } = await admin
        .from('friend_requests')
        .select('*')
        .eq('id', parsed.data.requestId)
        .maybeSingle();

      if (!fr || fr.status !== 'pending') {
        sendSmartError(res, 404, 'NOT_FOUND', {
          overrideAr: 'لم يتم العثور على طلب صداقة قيد الانتظار.',
          overrideEn: 'Pending friend request not found.',
        });
        return;
      }

      if (parsed.data.action === 'cancel') {
        if (fr.sender_id !== uid) {
          sendSmartError(res, 403, 'PERMISSION_DENIED', {
            overrideAr: 'يمكن لمُرسل الطلب فقط إلغاء طلب الصداقة.',
            overrideEn: 'Only the sender can cancel this friend request.',
          });
          return;
        }
        const { error: cancelErr } = await admin
          .from('friend_requests')
          .update({ status: 'cancelled', updated_at: now })
          .eq('id', fr.id);
        if (cancelErr) {
          handleRouteError(res, 'friends.respond.cancel', cancelErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ ok: true });
        return;
      }

      if (fr.receiver_id !== uid) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'يمكن لمستلم الطلب فقط قبول أو رفض طلب الصداقة.',
          overrideEn: 'Only the recipient can respond to this friend request.',
        });
        return;
      }

      if (parsed.data.action === 'reject') {
        const { error: rejErr } = await admin
          .from('friend_requests')
          .update({ status: 'rejected', updated_at: now })
          .eq('id', fr.id);
        if (rejErr) {
          handleRouteError(res, 'friends.respond.reject', rejErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ ok: true });
        return;
      }

      const [a, b] = fr.sender_id < fr.receiver_id ? [fr.sender_id, fr.receiver_id] : [fr.receiver_id, fr.sender_id];
      const { error: accErr } = await admin
        .from('friend_requests')
        .update({ status: 'accepted', updated_at: now })
        .eq('id', fr.id);
      if (accErr) {
        handleRouteError(res, 'friends.respond.accept', accErr, 'DB_WRITE_FAILED');
        return;
      }
      const { error: fErr } = await admin.from('friendships').upsert({ user_a: a, user_b: b, created_at: now });
      if (fErr) {
        handleRouteError(res, 'friends.respond.friendship', fErr, 'DB_WRITE_FAILED');
        return;
      }
      const convId = await ensureDirectConversationSupabase(a, b, now);

      createNotification(
        fr.sender_id,
        'تم قبول طلب الصداقة',
        'Friend Request Accepted',
        `قبل ${req.user!.fullName} طلب صداقتك`,
        `${req.user!.fullName} accepted your friend request`
      );
      broadcastToUser(fr.sender_id, 'conversation:updated', { conversationId: convId });
      broadcastToUser(uid, 'conversation:updated', { conversationId: convId });
      res.json({ ok: true, conversationId: convId });
      return;
    }

    const fr = db.prepare('SELECT * FROM friend_requests WHERE id = ?').get(parsed.data.requestId) as
      | { id: string; sender_id: string; receiver_id: string; status: string }
      | undefined;
    if (!fr || fr.status !== 'pending') {
      sendSmartError(res, 404, 'NOT_FOUND', {
        overrideAr: 'لم يتم العثور على طلب صداقة قيد الانتظار.',
        overrideEn: 'Pending friend request not found.',
      });
      return;
    }

    if (parsed.data.action === 'cancel') {
      if (fr.sender_id !== uid) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'يمكن لمُرسل الطلب فقط إلغاء طلب الصداقة.',
          overrideEn: 'Only the sender can cancel this friend request.',
        });
        return;
      }
      db.prepare("UPDATE friend_requests SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, fr.id);
      res.json({ ok: true });
      return;
    }

    if (fr.receiver_id !== uid) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'يمكن لمستلم الطلب فقط قبول أو رفض طلب الصداقة.',
        overrideEn: 'Only the recipient can respond to this friend request.',
      });
      return;
    }

    if (parsed.data.action === 'reject') {
      db.prepare("UPDATE friend_requests SET status = 'rejected', updated_at = ? WHERE id = ?").run(now, fr.id);
      res.json({ ok: true });
      return;
    }

    const [a, b] = fr.sender_id < fr.receiver_id ? [fr.sender_id, fr.receiver_id] : [fr.receiver_id, fr.sender_id];
    let convId = '';
    const tx = db.transaction(() => {
      db.prepare("UPDATE friend_requests SET status = 'accepted', updated_at = ? WHERE id = ?").run(now, fr.id);
      db.prepare('INSERT OR IGNORE INTO friendships (user_a, user_b, created_at) VALUES (?, ?, ?)').run(a, b, now);
      convId = ensureDirectConversationSqlite(a, b, now);
    });
    tx();

    createNotification(
      fr.sender_id,
      'تم قبول طلب الصداقة',
      'Friend Request Accepted',
      `قبل ${req.user!.fullName} طلب صداقتك`,
      `${req.user!.fullName} accepted your friend request`
    );
    broadcastToUser(fr.sender_id, 'conversation:updated', { conversationId: convId });
    broadcastToUser(uid, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true, conversationId: convId });
  })
);

messagingRouter.delete(
  '/friends/:friendId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const fid = req.params.friendId;
    const [a, b] = uid < fid ? [uid, fid] : [fid, uid];
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error: delErr } = await admin.from('friendships').delete().eq('user_a', a).eq('user_b', b);
      if (delErr) {
        handleRouteError(res, 'friends.remove', delErr, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b);
    }
    res.json({ ok: true });
  })
);

messagingRouter.post(
  '/friends/block',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ targetUserId: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || parsed.data.targetUserId === req.user!.id) {
      sendSmartError(res, 400, parsed.success ? 'CANNOT_MODIFY_SELF' : 'INVALID_INPUT', {
        overrideAr: 'يرجى تحديد حساب مستخدم صالح للحظر.',
        overrideEn: 'Please specify a valid other user account to block.',
      });
      return;
    }
    const uid = req.user!.id;
    const tid = parsed.data.targetUserId;
    const [a, b] = uid < tid ? [uid, tid] : [tid, uid];
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { error: blkErr } = await admin
        .from('blocked_users')
        .upsert({ blocker_id: uid, blocked_id: tid, created_at: now }, { onConflict: 'blocker_id,blocked_id' });
      if (blkErr) {
        handleRouteError(res, 'friends.block', blkErr, 'DB_WRITE_FAILED');
        return;
      }
      const { error: delFriendErr } = await admin.from('friendships').delete().eq('user_a', a).eq('user_b', b);
      if (delFriendErr) {
        handleRouteError(res, 'friends.blockRemoveFriendship', delFriendErr, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      const tx = db.transaction(() => {
        db.prepare('INSERT OR IGNORE INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(uid, tid, now);
        db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b);
      });
      tx();
    }
    res.json({ ok: true });
  })
);

messagingRouter.delete(
  '/friends/block/:targetUserId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error: unblkErr } = await admin
        .from('blocked_users')
        .delete()
        .eq('blocker_id', req.user!.id)
        .eq('blocked_id', req.params.targetUserId);
      if (unblkErr) {
        handleRouteError(res, 'friends.unblock', unblkErr, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?').run(req.user!.id, req.params.targetUserId);
    }
    res.json({ ok: true });
  })
);

messagingRouter.post(
  '/reports',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      targetType: z.enum(['user', 'message', 'project', 'comment']),
      targetId: z.string().min(1),
      reason: z.string().trim().min(5).max(1000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const sanitized = await sanitizeUserContent(parsed.data.reason);
    const id = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { error: repErr } = await admin.from('moderation_reports').insert({
        id,
        reporter_id: req.user!.id,
        target_type: parsed.data.targetType,
        target_id: parsed.data.targetId,
        reason: sanitized.cleanedText,
        status: 'open',
        created_at: now,
      });
      if (repErr) {
        handleRouteError(res, 'reports.create', repErr, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare(
        "INSERT INTO moderation_reports (id, reporter_id, target_type, target_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)"
      ).run(id, req.user!.id, parsed.data.targetType, parsed.data.targetId, sanitized.cleanedText, now);
    }
    res.status(201).json({ ok: true });
  })
);

// ==========================================
// CONTACTS DIRECTORY FOR DIRECT & GROUP CHATS
// ==========================================
messagingRouter.get(
  '/messages/contacts',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const isStaff = ['teacher', 'admin', 'super_admin'].includes(req.user!.role);
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: blockedRows } = await admin
        .from('blocked_users')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${uid},blocked_id.eq.${uid}`);
      const blockedSet = new Set<string>();
      for (const b of blockedRows || []) {
        blockedSet.add(b.blocker_id === uid ? b.blocked_id : b.blocker_id);
      }

      if (isStaff) {
        const { data: users } = await admin
          .from('profiles')
          .select('id, full_name, avatar_url, role, is_online, last_seen_at')
          .eq('account_status', 'active')
          .is('deleted_at', null)
          .neq('id', uid)
          .order('full_name', { ascending: true })
          .limit(100);
        res.json({
          contacts: (users || []).filter((u) => !blockedSet.has(u.id)).map((u) => ({
            id: u.id,
            fullName: u.full_name,
            avatarUrl: u.avatar_url,
            role: u.role,
            isOnline: Boolean(u.is_online),
          })),
        });
        return;
      }

      const { data: friendRows } = await admin
        .from('friendships')
        .select('user_a, user_b')
        .or(`user_a.eq.${uid},user_b.eq.${uid}`);
      const friendIds = (friendRows || [])
        .map((f) => (f.user_a === uid ? f.user_b : f.user_a))
        .filter((id) => !blockedSet.has(id));
      if (friendIds.length === 0) {
        res.json({ contacts: [] });
        return;
      }
      const { data: profs } = await admin
        .from('profiles')
        .select('id, full_name, avatar_url, role, is_online')
        .in('id', friendIds)
        .eq('account_status', 'active')
        .is('deleted_at', null)
        .order('full_name', { ascending: true });
      res.json({
        contacts: (profs || []).map((u) => ({
          id: u.id,
          fullName: u.full_name,
          avatarUrl: u.avatar_url,
          role: u.role,
          isOnline: Boolean(u.is_online),
        })),
      });
      return;
    }

    const blockedRows = db
      .prepare('SELECT blocker_id, blocked_id FROM blocked_users WHERE blocker_id = ? OR blocked_id = ?')
      .all(uid, uid) as Array<{ blocker_id: string; blocked_id: string }>;
    const blockedSet = new Set(blockedRows.map((b) => (b.blocker_id === uid ? b.blocked_id : b.blocker_id)));

    const rows = isStaff
      ? (db
          .prepare(
            "SELECT id, full_name, avatar_url, role, is_online FROM users WHERE id <> ? AND account_status = 'active' AND deleted_at IS NULL ORDER BY full_name ASC LIMIT 100"
          )
          .all(uid) as RawUserRow[])
      : (db
          .prepare(
            `SELECT u.id, u.full_name, u.avatar_url, u.role, u.is_online
             FROM friendships f
             JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
             WHERE (f.user_a = ? OR f.user_b = ?) AND u.account_status = 'active' AND u.deleted_at IS NULL
             ORDER BY u.full_name ASC`
          )
          .all(uid, uid, uid) as RawUserRow[]);

    res.json({
      contacts: rows
        .filter((u) => !blockedSet.has(u.id))
        .map((u) => ({
          id: u.id,
          fullName: u.full_name,
          avatarUrl: u.avatar_url,
          role: u.role,
          isOnline: Boolean(u.is_online),
        })),
    });
  })
);

// ==========================================
// CONVERSATIONS LIST (DIRECT + GROUP) + DELIVERY ACK
// ==========================================
messagingRouter.get(
  '/messages/conversations',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: myMemberships } = await admin
        .from('conversation_members')
        .select('conversation_id, last_read_at, role')
        .eq('user_id', uid);

      const convIds = (myMemberships || []).map((m) => m.conversation_id as string);
      if (convIds.length === 0) {
        res.json({ conversations: [] });
        return;
      }

      const [convsRes, membersRes, msgsRes, blockedRes, friendshipsRes] = await Promise.all([
        admin.from('conversations').select('*').in('id', convIds),
        admin
          .from('conversation_members')
          .select('conversation_id, user_id, role, last_read_at, profiles:user_id(id, full_name, avatar_url, role, is_online, last_seen_at)')
          .in('conversation_id', convIds),
        admin
          .from('messages')
          .select('*')
          .in('conversation_id', convIds)
          .order('created_at', { ascending: false })
          .limit(600),
        admin.from('blocked_users').select('blocker_id, blocked_id').or(`blocker_id.eq.${uid},blocked_id.eq.${uid}`),
        admin.from('friendships').select('user_a, user_b').or(`user_a.eq.${uid},user_b.eq.${uid}`),
      ]);

      const blockedSet = new Set<string>();
      for (const b of blockedRes.data || []) {
        blockedSet.add(b.blocker_id === uid ? b.blocked_id : b.blocker_id);
      }
      const friendSet = new Set<string>();
      for (const f of friendshipsRes.data || []) {
        friendSet.add(f.user_a === uid ? f.user_b : f.user_a);
      }

      const allMsgIds = (msgsRes.data || []).map((m) => String(m.id));
      let receiptsData: Array<Record<string, unknown>> = [];
      if (allMsgIds.length > 0) {
        const recRes = await admin.from('message_receipts').select('*').in('message_id', allMsgIds);
        if (!recRes.error && recRes.data) {
          receiptsData = recRes.data as Array<Record<string, unknown>>;
        }
      }

      // Mark undelivered messages from others as delivered now that user's active session synced conversations
      const msgById = new Map<string, Record<string, unknown>>();
      for (const m of msgsRes.data || []) msgById.set(String(m.id), m as Record<string, unknown>);

      const newlyDeliveredIds: string[] = [];
      const existingMyReceiptSet = new Set<string>();
      for (const r of receiptsData) {
        if (r.user_id === uid) {
          existingMyReceiptSet.add(String(r.message_id));
          if (!r.delivered_at && !r.read_at && !r.deleted_for_user_at) {
            const msg = msgById.get(String(r.message_id));
            if (msg && msg.sender_id !== uid) {
              newlyDeliveredIds.push(String(r.message_id));
              r.delivered_at = now;
            }
          }
        }
      }

      if (newlyDeliveredIds.length > 0) {
        await admin
          .from('message_receipts')
          .update({ delivered_at: now })
          .eq('user_id', uid)
          .in('message_id', newlyDeliveredIds)
          .is('delivered_at', null);

        // Notify affected senders in real time
        const bySenderConv = new Map<string, { senderId: string; convId: string; msgIds: string[] }>();
        for (const mid of newlyDeliveredIds) {
          const msg = msgById.get(mid);
          if (!msg) continue;
          const key = `${msg.sender_id}:${msg.conversation_id}`;
          if (!bySenderConv.has(key)) {
            bySenderConv.set(key, { senderId: String(msg.sender_id), convId: String(msg.conversation_id), msgIds: [] });
          }
          bySenderConv.get(key)!.msgIds.push(mid);
        }
        for (const entry of bySenderConv.values()) {
          broadcastToUser(entry.senderId, 'chat:receipt', {
            type: 'delivered',
            conversationId: entry.convId,
            userId: uid,
            messageIds: entry.msgIds,
            deliveredAt: now,
          });
        }
      }

      const receiptsByMsg = new Map<string, Array<Record<string, unknown>>>();
      for (const r of receiptsData) {
        const mid = String(r.message_id);
        if (!receiptsByMsg.has(mid)) receiptsByMsg.set(mid, []);
        receiptsByMsg.get(mid)!.push(r);
      }

      const membersByConv = new Map<string, ChatParticipant[]>();
      for (const m of membersRes.data || []) {
        const cid = String(m.conversation_id);
        const rawProf = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
        const p = (rawProf as unknown as RawUserRow | null) || null;
        if (!p) continue;
        if (!membersByConv.has(cid)) membersByConv.set(cid, []);
        membersByConv.get(cid)!.push({
          id: p.id,
          fullName: p.full_name,
          avatarUrl: p.avatar_url || null,
          role: p.role,
          memberRole: (m.role as ChatParticipant['memberRole']) || 'member',
          isOnline: Boolean(p.is_online),
          lastSeenAt: p.last_seen_at || null,
        });
      }

      const membershipByConv = new Map<string, { last_read_at: string }>();
      for (const m of myMemberships || []) {
        membershipByConv.set(String(m.conversation_id), { last_read_at: String(m.last_read_at) });
      }

      const isStaff = ['teacher', 'admin', 'super_admin'].includes(req.user!.role);
      const conversations: ChatConversation[] = [];

      for (const conv of convsRes.data || []) {
        const cid = String(conv.id);
        const type: 'direct' | 'group' = conv.type === 'group' ? 'group' : 'direct';
        const participants = membersByConv.get(cid) || [];
        const peers = participants.filter((p) => p.id !== uid);

        if (type === 'direct') {
          const peer = peers[0];
          if (!peer || blockedSet.has(peer.id)) continue;
          if (!isStaff && !friendSet.has(peer.id) && !['admin', 'super_admin', 'teacher'].includes(peer.role)) {
            continue;
          }
        }

        const convMsgs = (msgsRes.data || []).filter((m) => {
          if (String(m.conversation_id) !== cid) return false;
          const myRec = (receiptsByMsg.get(String(m.id)) || []).find((r) => r.user_id === uid);
          return !myRec?.deleted_for_user_at;
        });

        const latest = convMsgs[0] as Record<string, unknown> | undefined;
        let lastMessageStatus: ChatConversation['lastMessageStatus'] = null;
        if (latest && latest.sender_id === uid) {
          const otherRecs = (receiptsByMsg.get(String(latest.id)) || [])
            .filter((r) => r.user_id !== uid)
            .map((r) => ({
              deliveredAt: r.delivered_at ? String(r.delivered_at) : null,
              readAt: r.read_at ? String(r.read_at) : null,
            }));
          lastMessageStatus = computeMessageReceiptSummary(otherRecs).status;
        }

        const myLastRead = membershipByConv.get(cid)?.last_read_at || conv.created_at;
        let unreadCount = 0;
        for (const m of convMsgs) {
          if (m.sender_id === uid) continue;
          const recList = receiptsByMsg.get(String(m.id)) || [];
          const myRec = recList.find((r) => r.user_id === uid);
          if (myRec) {
            if (!myRec.read_at && !myRec.deleted_for_user_at) unreadCount++;
          } else if (String(m.created_at) > myLastRead) {
            unreadCount++;
          }
        }

        const peer = peers[0] || null;
        conversations.push({
          conversationId: cid,
          type,
          title: type === 'group' ? String(conv.title || 'Group Chat') : peer?.fullName || 'Chat',
          avatarUrl: type === 'group' ? (conv.avatar_url ? String(conv.avatar_url) : null) : peer?.avatarUrl || null,
          peerId: type === 'direct' ? peer?.id || null : null,
          peerName: type === 'group' ? String(conv.title || 'Group Chat') : peer?.fullName || 'Chat',
          peerAvatar: type === 'direct' ? peer?.avatarUrl || null : null,
          peerOnline: type === 'direct' ? Boolean(peer?.isOnline) : peers.some((p) => p.isOnline),
          peerLastSeenAt: type === 'direct' ? peer?.lastSeenAt || null : null,
          participants,
          lastMessage: latest ? (toBool(latest.deleted_for_everyone) ? null : String(latest.body || '')) : null,
          lastMessageDeleted: latest ? toBool(latest.deleted_for_everyone) : false,
          lastMessageEdited: latest ? toBool(latest.is_edited) : false,
          lastMessageSenderId: latest ? String(latest.sender_id) : null,
          lastMessageAt: latest ? String(latest.created_at) : null,
          lastMessageStatus,
          unreadCount,
        });
      }

      conversations.sort((a, b) => {
        const ta = a.lastMessageAt || '';
        const tb = b.lastMessageAt || '';
        return tb.localeCompare(ta);
      });

      res.json({ conversations });
      return;
    }

    // SQLite mode
    const convRows = db
      .prepare(
        `SELECT c.*, cm.last_read_at
         FROM conversations c
         JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
         ORDER BY COALESCE(NULLIF(c.updated_at, ''), c.created_at) DESC`
      )
      .all(uid) as Array<Record<string, unknown>>;

    if (convRows.length === 0) {
      res.json({ conversations: [] });
      return;
    }

    const blockedRows = db
      .prepare('SELECT blocker_id, blocked_id FROM blocked_users WHERE blocker_id = ? OR blocked_id = ?')
      .all(uid, uid) as Array<{ blocker_id: string; blocked_id: string }>;
    const blockedSet = new Set(blockedRows.map((b) => (b.blocker_id === uid ? b.blocked_id : b.blocker_id)));

    const friendRows = db
      .prepare('SELECT user_a, user_b FROM friendships WHERE user_a = ? OR user_b = ?')
      .all(uid, uid) as Array<{ user_a: string; user_b: string }>;
    const friendSet = new Set(friendRows.map((f) => (f.user_a === uid ? f.user_b : f.user_a)));
    const isStaff = ['teacher', 'admin', 'super_admin'].includes(req.user!.role);

    // Mark undelivered messages from others as delivered now that active session loaded inbox
    const undelivered = db
      .prepare(
        `SELECT mr.message_id, m.sender_id, m.conversation_id
         FROM message_receipts mr
         JOIN messages m ON m.id = mr.message_id
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         WHERE mr.user_id = ? AND m.sender_id <> ? AND mr.delivered_at IS NULL AND mr.deleted_for_user_at IS NULL`
      )
      .all(uid, uid, uid) as Array<{ message_id: string; sender_id: string; conversation_id: string }>;

    if (undelivered.length > 0) {
      const updStmt = db.prepare('UPDATE message_receipts SET delivered_at = ? WHERE message_id = ? AND user_id = ? AND delivered_at IS NULL');
      const bySenderConv = new Map<string, { senderId: string; convId: string; msgIds: string[] }>();
      const tx = db.transaction(() => {
        for (const item of undelivered) {
          updStmt.run(now, item.message_id, uid);
          const key = `${item.sender_id}:${item.conversation_id}`;
          if (!bySenderConv.has(key)) {
            bySenderConv.set(key, { senderId: item.sender_id, convId: item.conversation_id, msgIds: [] });
          }
          bySenderConv.get(key)!.msgIds.push(item.message_id);
        }
      });
      tx();
      for (const entry of bySenderConv.values()) {
        broadcastToUser(entry.senderId, 'chat:receipt', {
          type: 'delivered',
          conversationId: entry.convId,
          userId: uid,
          messageIds: entry.msgIds,
          deliveredAt: now,
        });
      }
    }

    const conversations: ChatConversation[] = [];
    for (const conv of convRows) {
      const cid = String(conv.id);
      const type: 'direct' | 'group' = conv.type === 'group' ? 'group' : 'direct';

      const members = db
        .prepare(
          `SELECT u.id, u.full_name, u.avatar_url, u.role, u.is_online, u.last_seen_at, cm.role as member_role
           FROM conversation_members cm
           JOIN users u ON u.id = cm.user_id
           WHERE cm.conversation_id = ? AND u.deleted_at IS NULL`
        )
        .all(cid) as Array<RawUserRow & { member_role: string }>;

      const participants: ChatParticipant[] = members.map((m) => ({
        id: m.id,
        fullName: m.full_name,
        avatarUrl: m.avatar_url,
        role: m.role,
        memberRole: (m.member_role as ChatParticipant['memberRole']) || 'member',
        isOnline: Boolean(m.is_online),
        lastSeenAt: m.last_seen_at,
      }));
      const peers = participants.filter((p) => p.id !== uid);

      if (type === 'direct') {
        const peer = peers[0];
        if (!peer || blockedSet.has(peer.id)) continue;
        if (!isStaff && !friendSet.has(peer.id) && !['admin', 'super_admin', 'teacher'].includes(peer.role)) {
          continue;
        }
      }

      const latest = db
        .prepare(
          `SELECT m.*
           FROM messages m
           LEFT JOIN message_receipts mr ON mr.message_id = m.id AND mr.user_id = ?
           WHERE m.conversation_id = ? AND mr.deleted_for_user_at IS NULL
           ORDER BY m.created_at DESC LIMIT 1`
        )
        .get(uid, cid) as Record<string, unknown> | undefined;

      let lastMessageStatus: ChatConversation['lastMessageStatus'] = null;
      if (latest && latest.sender_id === uid) {
        const recs = db
          .prepare('SELECT delivered_at, read_at FROM message_receipts WHERE message_id = ? AND user_id <> ?')
          .all(String(latest.id), uid) as Array<{ delivered_at: string | null; read_at: string | null }>;
        lastMessageStatus = computeMessageReceiptSummary(
          recs.map((r) => ({ deliveredAt: r.delivered_at, readAt: r.read_at }))
        ).status;
      }

      const unreadRow = db
        .prepare(
          `SELECT COUNT(*) as c
           FROM messages m
           LEFT JOIN message_receipts mr ON mr.message_id = m.id AND mr.user_id = ?
           WHERE m.conversation_id = ? AND m.sender_id <> ?
             AND mr.deleted_for_user_at IS NULL
             AND (
               (mr.message_id IS NOT NULL AND mr.read_at IS NULL)
               OR (mr.message_id IS NULL AND m.created_at > ?)
             )`
        )
        .get(uid, cid, uid, String(conv.last_read_at || conv.created_at)) as { c: number };

      const peer = peers[0] || null;
      conversations.push({
        conversationId: cid,
        type,
        title: type === 'group' ? String(conv.title || 'Group Chat') : peer?.fullName || 'Chat',
        avatarUrl: type === 'group' ? (conv.avatar_url ? String(conv.avatar_url) : null) : peer?.avatarUrl || null,
        peerId: type === 'direct' ? peer?.id || null : null,
        peerName: type === 'group' ? String(conv.title || 'Group Chat') : peer?.fullName || 'Chat',
        peerAvatar: type === 'direct' ? peer?.avatarUrl || null : null,
        peerOnline: type === 'direct' ? Boolean(peer?.isOnline) : peers.some((p) => p.isOnline),
        peerLastSeenAt: type === 'direct' ? peer?.lastSeenAt || null : null,
        participants,
        lastMessage: latest ? (toBool(latest.deleted_for_everyone) ? null : String(latest.body || '')) : null,
        lastMessageDeleted: latest ? toBool(latest.deleted_for_everyone) : false,
        lastMessageEdited: latest ? toBool(latest.is_edited) : false,
        lastMessageSenderId: latest ? String(latest.sender_id) : null,
        lastMessageAt: latest ? String(latest.created_at) : null,
        lastMessageStatus,
        unreadCount: unreadRow.c || 0,
      });
    }

    conversations.sort((a, b) => (b.lastMessageAt || '').localeCompare(a.lastMessageAt || ''));
    res.json({ conversations });
  })
);

// ==========================================
// CREATE / OPEN DIRECT OR GROUP CONVERSATIONS
// ==========================================
messagingRouter.post(
  '/messages/conversations/direct',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ peerId: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || parsed.data.peerId === req.user!.id) {
      sendSmartError(res, 400, 'INVALID_INPUT', {
        overrideAr: 'يرجى اختيار مستخدم صالح لبدء المحادثة.',
        overrideEn: 'Please select a valid recipient to start a conversation.',
      });
      return;
    }

    const uid = req.user!.id;
    const peerId = parsed.data.peerId;
    const isStaff = ['teacher', 'admin', 'super_admin'].includes(req.user!.role);
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: blocked } = await admin
        .from('blocked_users')
        .select('blocker_id')
        .or(`and(blocker_id.eq.${uid},blocked_id.eq.${peerId}),and(blocker_id.eq.${peerId},blocked_id.eq.${uid})`)
        .limit(1);
      if (blocked && blocked.length > 0) {
        sendSmartError(res, 403, 'USER_BLOCKED');
        return;
      }

      const [a, b] = uid < peerId ? [uid, peerId] : [peerId, uid];
      if (!isStaff) {
        const [{ data: friend }, { data: peerProf }] = await Promise.all([
          admin.from('friendships').select('user_a').eq('user_a', a).eq('user_b', b).maybeSingle(),
          admin.from('profiles').select('role').eq('id', peerId).maybeSingle(),
        ]);
        if (!friend && !['admin', 'super_admin', 'teacher'].includes(String(peerProf?.role || ''))) {
          sendSmartError(res, 403, 'FRIENDSHIP_REQUIRED');
          return;
        }
      }

      const convId = await ensureDirectConversationSupabase(a, b, now);
      broadcastToUser(uid, 'conversation:updated', { conversationId: convId });
      broadcastToUser(peerId, 'conversation:updated', { conversationId: convId });
      res.status(201).json({ conversationId: convId });
      return;
    }

    const blocked = db
      .prepare('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
      .get(uid, peerId, peerId, uid);
    if (blocked) {
      sendSmartError(res, 403, 'USER_BLOCKED');
      return;
    }

    const [a, b] = uid < peerId ? [uid, peerId] : [peerId, uid];
    if (!isStaff) {
      const isFriend = db.prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b);
      const peerRow = db.prepare('SELECT role FROM users WHERE id = ?').get(peerId) as { role: string } | undefined;
      if (!isFriend && !['admin', 'super_admin', 'teacher'].includes(peerRow?.role || '')) {
        sendSmartError(res, 403, 'FRIENDSHIP_REQUIRED');
        return;
      }
    }

    const convId = ensureDirectConversationSqlite(a, b, now);
    broadcastToUser(uid, 'conversation:updated', { conversationId: convId });
    broadcastToUser(peerId, 'conversation:updated', { conversationId: convId });
    res.status(201).json({ conversationId: convId });
  })
);

messagingRouter.post(
  '/messages/conversations/group',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().trim().min(2).max(100),
      memberIds: z.array(z.string().min(1)).min(1).max(50),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const uid = req.user!.id;
    const uniqueMembers = Array.from(new Set(parsed.data.memberIds.filter((id) => id !== uid)));
    if (uniqueMembers.length === 0) {
      sendSmartError(res, 400, 'VALIDATION_ERROR', {
        overrideAr: 'يرجى اختيار مشارك واحد آخر على الأقل لإنشاء المجموعة.',
        overrideEn: 'Please select at least one other participant to create a group chat.',
      });
      return;
    }

    const sanitizedTitle = (await sanitizeUserContent(parsed.data.title)).cleanedText;
    const isStaff = ['teacher', 'admin', 'super_admin'].includes(req.user!.role);
    const now = new Date().toISOString();
    const convId = randomUUID();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: blocked } = await admin
        .from('blocked_users')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${uid},blocked_id.eq.${uid}`);
      const blockedSet = new Set<string>();
      for (const b of blocked || []) blockedSet.add(b.blocker_id === uid ? b.blocked_id : b.blocker_id);

      for (const mid of uniqueMembers) {
        if (blockedSet.has(mid)) {
          sendSmartError(res, 403, 'USER_BLOCKED', {
            overrideAr: 'لا يمكن إضافة مستخدم محظور إلى محادثة جماعية.',
            overrideEn: 'Cannot add blocked users to a group conversation.',
          });
          return;
        }
      }

      if (!isStaff) {
        const { data: friendRows } = await admin
          .from('friendships')
          .select('user_a, user_b')
          .or(`user_a.eq.${uid},user_b.eq.${uid}`);
        const friendSet = new Set((friendRows || []).map((f) => (f.user_a === uid ? f.user_b : f.user_a)));
        for (const mid of uniqueMembers) {
          if (!friendSet.has(mid)) {
            sendSmartError(res, 403, 'FRIENDSHIP_REQUIRED', {
              overrideAr: 'يمكنك إضافة الأصدقاء المعتمدين فقط إلى محادثة جماعية.',
              overrideEn: 'You can only add accepted friends to a group chat.',
            });
            return;
          }
        }
      }

      const { error: convErr } = await admin.from('conversations').insert({
        id: convId,
        type: 'group',
        title: sanitizedTitle,
        created_by: uid,
        created_at: now,
        updated_at: now,
      });
      if (convErr) {
        handleRouteError(res, 'messages.createGroup', convErr, 'DB_WRITE_FAILED');
        return;
      }

      const { error: memErr } = await admin.from('conversation_members').insert([
        { conversation_id: convId, user_id: uid, role: 'owner', joined_at: now, last_read_at: now },
        ...uniqueMembers.map((mid) => ({
          conversation_id: convId,
          user_id: mid,
          role: 'member',
          joined_at: now,
          last_read_at: now,
        })),
      ]);
      if (memErr) {
        handleRouteError(res, 'messages.createGroupMembers', memErr, 'DB_WRITE_FAILED');
        return;
      }

      for (const m of [uid, ...uniqueMembers]) {
        broadcastToUser(m, 'conversation:updated', { conversationId: convId });
      }
      res.status(201).json({ conversationId: convId, title: sanitizedTitle });
      return;
    }

    for (const mid of uniqueMembers) {
      const blocked = db
        .prepare('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
        .get(uid, mid, mid, uid);
      if (blocked) {
        sendSmartError(res, 403, 'USER_BLOCKED', {
          overrideAr: 'لا يمكن إضافة مستخدم محظور إلى محادثة جماعية.',
          overrideEn: 'Cannot add blocked users to a group conversation.',
        });
        return;
      }
      if (!isStaff) {
        const [a, b] = uid < mid ? [uid, mid] : [mid, uid];
        if (!db.prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b)) {
          sendSmartError(res, 403, 'FRIENDSHIP_REQUIRED', {
            overrideAr: 'يمكنك إضافة الأصدقاء المعتمدين فقط إلى محادثة جماعية.',
            overrideEn: 'You can only add accepted friends to a group chat.',
          });
          return;
        }
      }
    }

    const tx = db.transaction(() => {
      db.prepare("INSERT INTO conversations (id, type, title, created_by, created_at, updated_at) VALUES (?, 'group', ?, ?, ?, ?)").run(
        convId,
        sanitizedTitle,
        uid,
        now,
        now
      );
      const insMem = db.prepare(
        'INSERT INTO conversation_members (conversation_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, ?)'
      );
      insMem.run(convId, uid, 'owner', now, now);
      for (const mid of uniqueMembers) {
        insMem.run(convId, mid, 'member', now, now);
      }
    });
    tx();

    for (const m of [uid, ...uniqueMembers]) {
      broadcastToUser(m, 'conversation:updated', { conversationId: convId });
    }
    res.status(201).json({ conversationId: convId, title: sanitizedTitle });
  })
);

// ==========================================
// CONVERSATION MESSAGES, RECEIPTS, EDIT, DELETE & INFO PANEL
// ==========================================
messagingRouter.get(
  '/messages/:conversationId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const convId = req.params.conversationId;
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 80));
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: member } = await admin
        .from('conversation_members')
        .select('user_id')
        .eq('conversation_id', convId)
        .eq('user_id', uid)
        .maybeSingle();
      if (!member) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'لست مشاركاً في هذه المحادثة.',
          overrideEn: 'You are not a participant in this conversation.',
        });
        return;
      }

      const { data: rawMsgs } = await admin
        .from('messages')
        .select('*, profiles:sender_id(full_name, avatar_url)')
        .eq('conversation_id', convId)
        .order('created_at', { ascending: false })
        .limit(limit);

      const orderedMsgs = ((rawMsgs || []) as Array<Record<string, unknown>>).reverse();
      const msgIds = orderedMsgs.map((m) => String(m.id));
      let receiptsData: Array<Record<string, unknown>> = [];
      if (msgIds.length > 0) {
        const recRes = await admin.from('message_receipts').select('*').in('message_id', msgIds);
        if (!recRes.error && recRes.data) {
          receiptsData = recRes.data as Array<Record<string, unknown>>;
        }
      }

      // Mark undelivered messages from others as delivered now that recipient fetched conversation
      const toDeliverIds: string[] = [];
      for (const r of receiptsData) {
        if (r.user_id === uid && !r.delivered_at && !r.read_at && !r.deleted_for_user_at) {
          const msg = orderedMsgs.find((m) => String(m.id) === String(r.message_id));
          if (msg && msg.sender_id !== uid) {
            toDeliverIds.push(String(r.message_id));
            r.delivered_at = now;
          }
        }
      }
      if (toDeliverIds.length > 0) {
        await admin
          .from('message_receipts')
          .update({ delivered_at: now })
          .eq('user_id', uid)
          .in('message_id', toDeliverIds)
          .is('delivered_at', null);

        const bySender = new Map<string, string[]>();
        for (const mid of toDeliverIds) {
          const msg = orderedMsgs.find((m) => String(m.id) === mid);
          if (!msg) continue;
          const sid = String(msg.sender_id);
          if (!bySender.has(sid)) bySender.set(sid, []);
          bySender.get(sid)!.push(mid);
        }
        for (const [senderId, ids] of bySender.entries()) {
          broadcastToUser(senderId, 'chat:receipt', {
            type: 'delivered',
            conversationId: convId,
            userId: uid,
            messageIds: ids,
            deliveredAt: now,
          });
        }
      }

      const receiptsByMsg = new Map<string, Array<Record<string, unknown>>>();
      for (const r of receiptsData) {
        const mid = String(r.message_id);
        if (!receiptsByMsg.has(mid)) receiptsByMsg.set(mid, []);
        receiptsByMsg.get(mid)!.push(r);
      }

      const messages: ChatMessage[] = [];
      for (const m of orderedMsgs) {
        const mid = String(m.id);
        const msgReceipts = receiptsByMsg.get(mid) || [];
        const myRec = msgReceipts.find((r) => r.user_id === uid);
        if (myRec?.deleted_for_user_at) continue;

        const senderId = String(m.sender_id);
        const recipientRecs = msgReceipts
          .filter((r) => r.user_id !== senderId)
          .map((r) => ({
            deliveredAt: r.delivered_at ? String(r.delivered_at) : null,
            readAt: r.read_at ? String(r.read_at) : null,
          }));
        const sender = m.profiles as { full_name?: string; avatar_url?: string | null } | undefined;
        messages.push(formatMessageRow(m, sender, recipientRecs));
      }

      res.json({ messages });
      return;
    }

    const member = db
      .prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(convId, uid);
    if (!member) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'لست مشاركاً في هذه المحادثة.',
        overrideEn: 'You are not a participant in this conversation.',
      });
      return;
    }

    const rawMsgs = (
      db
        .prepare(
          `SELECT m.*, u.full_name as sender_name, u.avatar_url as sender_avatar
           FROM messages m
           JOIN users u ON u.id = m.sender_id
           LEFT JOIN message_receipts mr_self ON mr_self.message_id = m.id AND mr_self.user_id = ?
           WHERE m.conversation_id = ? AND mr_self.deleted_for_user_at IS NULL
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(uid, convId, limit) as Array<Record<string, unknown>>
    ).reverse();

    // Mark undelivered messages from others as delivered now
    const toDeliver = db
      .prepare(
        `SELECT mr.message_id, m.sender_id
         FROM message_receipts mr
         JOIN messages m ON m.id = mr.message_id
         WHERE m.conversation_id = ? AND mr.user_id = ? AND m.sender_id <> ?
           AND mr.delivered_at IS NULL AND mr.deleted_for_user_at IS NULL`
      )
      .all(convId, uid, uid) as Array<{ message_id: string; sender_id: string }>;

    if (toDeliver.length > 0) {
      const upd = db.prepare('UPDATE message_receipts SET delivered_at = ? WHERE message_id = ? AND user_id = ? AND delivered_at IS NULL');
      const bySender = new Map<string, string[]>();
      const tx = db.transaction(() => {
        for (const item of toDeliver) {
          upd.run(now, item.message_id, uid);
          if (!bySender.has(item.sender_id)) bySender.set(item.sender_id, []);
          bySender.get(item.sender_id)!.push(item.message_id);
        }
      });
      tx();
      for (const [senderId, ids] of bySender.entries()) {
        broadcastToUser(senderId, 'chat:receipt', {
          type: 'delivered',
          conversationId: convId,
          userId: uid,
          messageIds: ids,
          deliveredAt: now,
        });
      }
    }

    const msgIds = rawMsgs.map((m) => String(m.id));
    const receiptsByMsg = new Map<string, Array<{ userId: string; deliveredAt: string | null; readAt: string | null }>>();
    if (msgIds.length > 0) {
      const placeholders = msgIds.map(() => '?').join(',');
      const recRows = db
        .prepare(`SELECT message_id, user_id, delivered_at, read_at FROM message_receipts WHERE message_id IN (${placeholders})`)
        .all(...msgIds) as Array<{ message_id: string; user_id: string; delivered_at: string | null; read_at: string | null }>;
      for (const r of recRows) {
        if (!receiptsByMsg.has(r.message_id)) receiptsByMsg.set(r.message_id, []);
        receiptsByMsg.get(r.message_id)!.push({
          userId: r.user_id,
          deliveredAt: r.delivered_at,
          readAt: r.read_at,
        });
      }
    }

    const messages = rawMsgs.map((m) => {
      const senderId = String(m.sender_id);
      const recs = (receiptsByMsg.get(String(m.id)) || []).filter((r) => r.userId !== senderId);
      return formatMessageRow(
        m,
        { full_name: String(m.sender_name || ''), avatar_url: (m.sender_avatar as string | null) || null },
        recs
      );
    });

    res.json({ messages });
  })
);

// Recipient session acknowledges real delivery upon receiving message via WS or Realtime
messagingRouter.post(
  '/messages/:conversationId/delivered',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const convId = req.params.conversationId;
    const schema = z.object({ messageIds: z.array(z.string()).optional() });
    const parsed = schema.safeParse(req.body || {});
    const targetIds = parsed.success ? parsed.data.messageIds : undefined;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: member } = await admin
        .from('conversation_members')
        .select('user_id')
        .eq('conversation_id', convId)
        .eq('user_id', uid)
        .maybeSingle();
      if (!member) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'لست مشاركاً في هذه المحادثة.',
          overrideEn: 'You are not a participant in this conversation.',
        });
        return;
      }

      let q = admin.from('messages').select('id, sender_id').eq('conversation_id', convId).neq('sender_id', uid);
      if (targetIds && targetIds.length > 0) q = q.in('id', targetIds);
      const { data: msgs } = await q;
      const ids = (msgs || []).map((m) => String(m.id));
      if (ids.length === 0) {
        res.json({ ok: true, updatedIds: [] });
        return;
      }

      const { data: pending } = await admin
        .from('message_receipts')
        .select('message_id')
        .eq('user_id', uid)
        .in('message_id', ids)
        .is('delivered_at', null);

      const pendingIds = (pending || []).map((p) => String(p.message_id));
      if (pendingIds.length > 0) {
        await admin
          .from('message_receipts')
          .update({ delivered_at: now })
          .eq('user_id', uid)
          .in('message_id', pendingIds)
          .is('delivered_at', null);

        const bySender = new Map<string, string[]>();
        for (const pid of pendingIds) {
          const msg = (msgs || []).find((m) => String(m.id) === pid);
          if (!msg) continue;
          const sid = String(msg.sender_id);
          if (!bySender.has(sid)) bySender.set(sid, []);
          bySender.get(sid)!.push(pid);
        }
        for (const [senderId, sIds] of bySender.entries()) {
          broadcastToUser(senderId, 'chat:receipt', {
            type: 'delivered',
            conversationId: convId,
            userId: uid,
            messageIds: sIds,
            deliveredAt: now,
          });
        }
      }

      res.json({ ok: true, updatedIds: pendingIds });
      return;
    }

    const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(convId, uid);
    if (!member) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'لست مشاركاً في هذه المحادثة.',
        overrideEn: 'You are not a participant in this conversation.',
      });
      return;
    }

    const rows = db
      .prepare(
        `SELECT mr.message_id, m.sender_id
         FROM message_receipts mr
         JOIN messages m ON m.id = mr.message_id
         WHERE m.conversation_id = ? AND mr.user_id = ? AND m.sender_id <> ? AND mr.delivered_at IS NULL`
      )
      .all(convId, uid, uid) as Array<{ message_id: string; sender_id: string }>;

    const filtered = targetIds && targetIds.length > 0 ? rows.filter((r) => targetIds.includes(r.message_id)) : rows;
    if (filtered.length > 0) {
      const upd = db.prepare('UPDATE message_receipts SET delivered_at = ? WHERE message_id = ? AND user_id = ? AND delivered_at IS NULL');
      const bySender = new Map<string, string[]>();
      const tx = db.transaction(() => {
        for (const r of filtered) {
          upd.run(now, r.message_id, uid);
          if (!bySender.has(r.sender_id)) bySender.set(r.sender_id, []);
          bySender.get(r.sender_id)!.push(r.message_id);
        }
      });
      tx();
      for (const [senderId, sIds] of bySender.entries()) {
        broadcastToUser(senderId, 'chat:receipt', {
          type: 'delivered',
          conversationId: convId,
          userId: uid,
          messageIds: sIds,
          deliveredAt: now,
        });
      }
    }
    res.json({ ok: true, updatedIds: filtered.map((r) => r.message_id) });
  })
);

// Explicit Read Receipt — called ONLY when recipient actually opens the conversation and views messages
messagingRouter.post(
  '/messages/:conversationId/read',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const convId = req.params.conversationId;
    const schema = z.object({ messageIds: z.array(z.string()).optional() });
    const parsed = schema.safeParse(req.body || {});
    const targetIds = parsed.success ? parsed.data.messageIds : undefined;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const { data: member } = await admin
        .from('conversation_members')
        .select('user_id')
        .eq('conversation_id', convId)
        .eq('user_id', uid)
        .maybeSingle();
      if (!member) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'لست مشاركاً في هذه المحادثة.',
          overrideEn: 'You are not a participant in this conversation.',
        });
        return;
      }

      const { error: memUpdErr } = await admin
        .from('conversation_members')
        .update({ last_read_at: now })
        .eq('conversation_id', convId)
        .eq('user_id', uid);
      if (memUpdErr) {
        handleRouteError(res, 'messages.readUpdateMember', memUpdErr, 'DB_WRITE_FAILED');
        return;
      }

      let msgQuery = admin.from('messages').select('id, sender_id').eq('conversation_id', convId).neq('sender_id', uid);
      if (targetIds && targetIds.length > 0) msgQuery = msgQuery.in('id', targetIds);
      const { data: msgs } = await msgQuery;
      const msgIds = (msgs || []).map((m) => String(m.id));
      if (msgIds.length === 0) {
        broadcastToUser(uid, 'conversation:read', { conversationId: convId, readAt: now });
        res.json({ ok: true, readMessageIds: [] });
        return;
      }

      const { data: existingRecs } = await admin
        .from('message_receipts')
        .select('message_id, delivered_at, read_at, deleted_for_user_at')
        .eq('user_id', uid)
        .in('message_id', msgIds);

      const recByMsgId = new Map((existingRecs || []).map((r) => [String(r.message_id), r]));
      const unreadIds: string[] = [];
      const upsertRows: Array<{ message_id: string; user_id: string; delivered_at: string; read_at: string }> = [];

      for (const m of msgs || []) {
        const mid = String(m.id);
        const existing = recByMsgId.get(mid);
        if (existing?.deleted_for_user_at || existing?.read_at) continue;
        unreadIds.push(mid);
        upsertRows.push({
          message_id: mid,
          user_id: uid,
          delivered_at: existing?.delivered_at ? String(existing.delivered_at) : now,
          read_at: now,
        });
      }

      if (upsertRows.length > 0) {
        const { error: recErr } = await admin.from('message_receipts').upsert(upsertRows, { onConflict: 'message_id,user_id' });
        if (recErr) {
          handleRouteError(res, 'messages.readUpsertReceipts', recErr, 'DB_WRITE_FAILED');
          return;
        }
        const bySender = new Map<string, string[]>();
        for (const mid of unreadIds) {
          const msg = (msgs || []).find((m) => String(m.id) === mid);
          if (!msg) continue;
          const sid = String(msg.sender_id);
          if (!bySender.has(sid)) bySender.set(sid, []);
          bySender.get(sid)!.push(mid);
        }
        for (const [senderId, sIds] of bySender.entries()) {
          broadcastToUser(senderId, 'chat:receipt', {
            type: 'read',
            conversationId: convId,
            userId: uid,
            messageIds: sIds,
            readAt: now,
          });
        }
      }

      broadcastToUser(uid, 'conversation:read', { conversationId: convId, readAt: now });
      res.json({ ok: true, readMessageIds: unreadIds, readAt: now });
      return;
    }

    const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(convId, uid);
    if (!member) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'لست مشاركاً في هذه المحادثة.',
        overrideEn: 'You are not a participant in this conversation.',
      });
      return;
    }

    db.prepare('UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?').run(
      now,
      convId,
      uid
    );

    const candidateMsgs = db
      .prepare(
        `SELECT m.id, m.sender_id, mr.delivered_at, mr.read_at, mr.deleted_for_user_at
         FROM messages m
         LEFT JOIN message_receipts mr ON mr.message_id = m.id AND mr.user_id = ?
         WHERE m.conversation_id = ? AND m.sender_id <> ?`
      )
      .all(uid, convId, uid) as Array<{
      id: string;
      sender_id: string;
      delivered_at: string | null;
      read_at: string | null;
      deleted_for_user_at: string | null;
    }>;

    const toMark = candidateMsgs.filter((m) => {
      if (m.deleted_for_user_at || m.read_at) return false;
      if (targetIds && targetIds.length > 0) return targetIds.includes(m.id);
      return true;
    });

    if (toMark.length > 0) {
      const upsert = db.prepare(`
        INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(message_id, user_id) DO UPDATE SET
          delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at),
          read_at = excluded.read_at
      `);
      const bySender = new Map<string, string[]>();
      const tx = db.transaction(() => {
        for (const m of toMark) {
          upsert.run(m.id, uid, m.delivered_at || now, now);
          if (!bySender.has(m.sender_id)) bySender.set(m.sender_id, []);
          bySender.get(m.sender_id)!.push(m.id);
        }
      });
      tx();

      for (const [senderId, sIds] of bySender.entries()) {
        broadcastToUser(senderId, 'chat:receipt', {
          type: 'read',
          conversationId: convId,
          userId: uid,
          messageIds: sIds,
          readAt: now,
        });
      }
    }

    broadcastToUser(uid, 'conversation:read', { conversationId: convId, readAt: now });
    res.json({ ok: true, readMessageIds: toMark.map((m) => m.id), readAt: now });
  })
);

// Send Message
messagingRouter.post(
  '/messages/:conversationId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    if (!checkRateLimit(`rest_chat:${uid}`, 40, 60_000)) {
      sendSmartError(res, 429, 'RATE_LIMITED', { meta: { retryAfterSeconds: 60 } });
      return;
    }

    const convId = req.params.conversationId;
    const schema = z.object({ body: z.string().trim().min(1).max(2000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error, 'EMPTY_MESSAGE');
      return;
    }

    const sanitized = await sanitizeUserContent(parsed.data.body);
    const msgId = randomUUID();
    const now = new Date().toISOString();
    const isStaff = ['teacher', 'admin', 'super_admin'].includes(req.user!.role);
    const admin = getSupabaseAdmin();

    if (admin) {
      const [{ data: conv }, { data: members }] = await Promise.all([
        admin.from('conversations').select('*').eq('id', convId).maybeSingle(),
        admin.from('conversation_members').select('user_id').eq('conversation_id', convId),
      ]);
      const memberIds = (members || []).map((m) => String(m.user_id));
      if (!conv || !memberIds.includes(uid)) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'لست مشاركاً في هذه المحادثة.',
          overrideEn: 'You are not a participant in this conversation.',
        });
        return;
      }
      const peerIds = memberIds.filter((id) => id !== uid);

      const { data: blocked } = await admin
        .from('blocked_users')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${uid},blocked_id.eq.${uid}`);
      const blockedSet = new Set((blocked || []).map((b) => (b.blocker_id === uid ? b.blocked_id : b.blocker_id)));
      for (const pid of peerIds) {
        if (blockedSet.has(pid)) {
          sendSmartError(res, 403, 'USER_BLOCKED');
          return;
        }
      }

      if ((!conv.type || conv.type === 'direct') && peerIds.length === 1 && !isStaff) {
        const pid = peerIds[0];
        const [a, b] = uid < pid ? [uid, pid] : [pid, uid];
        const [{ data: friend }, { data: peerProf }] = await Promise.all([
          admin.from('friendships').select('user_a').eq('user_a', a).eq('user_b', b).maybeSingle(),
          admin.from('profiles').select('role').eq('id', pid).maybeSingle(),
        ]);
        if (!friend && !['admin', 'super_admin', 'teacher'].includes(String(peerProf?.role || ''))) {
          sendSmartError(res, 403, 'FRIENDSHIP_REQUIRED');
          return;
        }
      }

      const { error: insErr } = await admin.from('messages').insert({
        id: msgId,
        conversation_id: convId,
        sender_id: uid,
        body: sanitized.cleanedText,
        was_filtered: sanitized.flagged,
        is_edited: false,
        deleted_for_everyone: false,
        created_at: now,
      });
      if (insErr) {
        // Fallback insert if 0003 columns aren't applied yet
        const { error: basicErr } = await admin.from('messages').insert({
          id: msgId,
          conversation_id: convId,
          sender_id: uid,
          body: sanitized.cleanedText,
          was_filtered: sanitized.flagged,
          created_at: now,
        });
        if (basicErr) {
          handleRouteError(res, 'messages.send', basicErr, 'DB_WRITE_FAILED');
          return;
        }
      }

      const { error: convUpdErr } = await admin.from('conversations').update({ updated_at: now }).eq('id', convId);
      if (convUpdErr) {
        handleRouteError(res, 'messages.sendUpdateConv', convUpdErr, 'DB_WRITE_FAILED');
        return;
      }
      if (peerIds.length > 0) {
        const { error: recInsErr } = await admin.from('message_receipts').insert(
          peerIds.map((pid) => ({
            message_id: msgId,
            user_id: pid,
            delivered_at: null,
            read_at: null,
          }))
        );
        if (recInsErr) {
          handleRouteError(res, 'messages.sendInsertReceipts', recInsErr, 'DB_WRITE_FAILED');
          return;
        }
      }

      const out: ChatMessage = {
        id: msgId,
        conversationId: convId,
        senderId: uid,
        senderName: req.user!.fullName,
        senderAvatar: req.user!.avatarUrl,
        body: sanitized.cleanedText,
        wasFiltered: sanitized.flagged,
        isEdited: false,
        editedAt: null,
        deletedForEveryone: false,
        deletedAt: null,
        createdAt: now,
        receiptSummary: computeMessageReceiptSummary(peerIds.map(() => ({ deliveredAt: null, readAt: null }))),
      };

      broadcastToUser(uid, 'chat:message', out);
      for (const pid of peerIds) {
        broadcastToUser(pid, 'chat:message', out);
        createNotification(
          pid,
          'رسالة جديدة',
          'New Message',
          `رسالة جديدة من ${req.user!.fullName}`,
          `New message from ${req.user!.fullName}`
        );
        broadcastToUser(pid, 'notification:new', { type: 'chat_message', conversationId: convId });
      }
      res.status(201).json({ message: out });
      return;
    }

    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId) as Record<string, unknown> | undefined;
    const members = db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
      .all(convId) as Array<{ user_id: string }>;
    const memberIds = members.map((m) => m.user_id);

    if (!conv || !memberIds.includes(uid)) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'لست مشاركاً في هذه المحادثة.',
        overrideEn: 'You are not a participant in this conversation.',
      });
      return;
    }

    const peerIds = memberIds.filter((id) => id !== uid);
    for (const pid of peerIds) {
      const blocked = db
        .prepare('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
        .get(uid, pid, pid, uid);
      if (blocked) {
        sendSmartError(res, 403, 'USER_BLOCKED');
        return;
      }
      if ((conv.type || 'direct') === 'direct' && !isStaff) {
        const [a, b] = uid < pid ? [uid, pid] : [pid, uid];
        const isFriend = db.prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b);
        const peerRow = db.prepare('SELECT role FROM users WHERE id = ?').get(pid) as { role: string } | undefined;
        if (!isFriend && !['admin', 'super_admin', 'teacher'].includes(peerRow?.role || '')) {
          sendSmartError(res, 403, 'FRIENDSHIP_REQUIRED');
          return;
        }
      }
    }

    const tx = db.transaction(() => {
      db.prepare(
        'INSERT INTO messages (id, conversation_id, sender_id, body, was_filtered, is_edited, deleted_for_everyone, created_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?)'
      ).run(msgId, convId, uid, sanitized.cleanedText, sanitized.flagged ? 1 : 0, now);

      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, convId);

      const insRec = db.prepare('INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, NULL, NULL)');
      for (const pid of peerIds) {
        insRec.run(msgId, pid);
      }
    });
    tx();

    const out: ChatMessage = {
      id: msgId,
      conversationId: convId,
      senderId: uid,
      senderName: req.user!.fullName,
      senderAvatar: req.user!.avatarUrl,
      body: sanitized.cleanedText,
      wasFiltered: sanitized.flagged,
      isEdited: false,
      editedAt: null,
      deletedForEveryone: false,
      deletedAt: null,
      createdAt: now,
      receiptSummary: computeMessageReceiptSummary(peerIds.map(() => ({ deliveredAt: null, readAt: null }))),
    };

    broadcastToUser(uid, 'chat:message', out);
    for (const pid of peerIds) {
      broadcastToUser(pid, 'chat:message', out);
      createNotification(
        pid,
        'رسالة جديدة',
        'New Message',
        `رسالة جديدة من ${req.user!.fullName}`,
        `New message from ${req.user!.fullName}`
      );
      broadcastToUser(pid, 'notification:new', { type: 'chat_message', conversationId: convId });
    }
    res.status(201).json({ message: out });
  })
);

// Edit Own Sent Message (All authenticated roles)
messagingRouter.patch(
  '/messages/:conversationId/:messageId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const { conversationId, messageId } = req.params;
    const schema = z.object({ body: z.string().trim().min(1).max(2000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error, 'EMPTY_MESSAGE');
      return;
    }

    const sanitized = await sanitizeUserContent(parsed.data.body);
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const [{ data: member }, { data: msg }, { data: members }] = await Promise.all([
        admin.from('conversation_members').select('user_id').eq('conversation_id', conversationId).eq('user_id', uid).maybeSingle(),
        admin.from('messages').select('*').eq('id', messageId).eq('conversation_id', conversationId).maybeSingle(),
        admin.from('conversation_members').select('user_id').eq('conversation_id', conversationId),
      ]);

      if (!member) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'لست مشاركاً في هذه المحادثة.',
          overrideEn: 'You are not a participant in this conversation.',
        });
        return;
      }
      if (!msg) {
        sendSmartError(res, 404, 'NOT_FOUND', {
          overrideAr: 'الرسالة المطلوبة غير موجودة.',
          overrideEn: 'Message not found.',
        });
        return;
      }
      if (msg.sender_id !== uid) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'يمكنك تعديل رسائلك الخاصة فقط.',
          overrideEn: 'You can only edit your own messages.',
        });
        return;
      }
      if (msg.deleted_for_everyone) {
        sendSmartError(res, 409, 'CONFLICT', {
          overrideAr: 'لا يمكن تعديل رسالة تم حذفها للجميع.',
          overrideEn: 'Deleted messages cannot be edited.',
        });
        return;
      }

      const prevHistory = Array.isArray(msg.edit_history_json) ? msg.edit_history_json : [];
      const nextHistory = [...prevHistory, { body: msg.body, editedAt: now }].slice(-20);

      const { error } = await admin
        .from('messages')
        .update({
          body: sanitized.cleanedText,
          was_filtered: Boolean(msg.was_filtered) || sanitized.flagged,
          is_edited: true,
          edited_at: now,
          edit_history_json: nextHistory,
        })
        .eq('id', messageId);

      if (error) {
        handleRouteError(res, 'messages.edit', error, 'DB_WRITE_FAILED');
        return;
      }

      const eventPayload = {
        id: messageId,
        conversationId,
        body: sanitized.cleanedText,
        wasFiltered: Boolean(msg.was_filtered) || sanitized.flagged,
        isEdited: true,
        editedAt: now,
      };
      for (const m of members || []) {
        broadcastToUser(String(m.user_id), 'chat:edited', eventPayload);
      }

      res.json({ message: eventPayload });
      return;
    }

    const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(conversationId, uid);
    if (!member) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'لست مشاركاً في هذه المحادثة.',
        overrideEn: 'You are not a participant in this conversation.',
      });
      return;
    }

    const msg = db.prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?').get(messageId, conversationId) as
      | Record<string, unknown>
      | undefined;
    if (!msg) {
      sendSmartError(res, 404, 'NOT_FOUND', {
        overrideAr: 'الرسالة المطلوبة غير موجودة.',
        overrideEn: 'Message not found.',
      });
      return;
    }
    if (msg.sender_id !== uid) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'يمكنك تعديل رسائلك الخاصة فقط.',
        overrideEn: 'You can only edit your own messages.',
      });
      return;
    }
    if (toBool(msg.deleted_for_everyone)) {
      sendSmartError(res, 409, 'CONFLICT', {
        overrideAr: 'لا يمكن تعديل رسالة تم حذفها للجميع.',
        overrideEn: 'Deleted messages cannot be edited.',
      });
      return;
    }

    let prevHistory: Array<{ body: string; editedAt: string }> = [];
    try {
      prevHistory = JSON.parse(String(msg.edit_history_json || '[]'));
    } catch {
      prevHistory = [];
    }
    const nextHistory = [...prevHistory, { body: String(msg.body || ''), editedAt: now }].slice(-20);

    db.prepare(
      'UPDATE messages SET body = ?, was_filtered = ?, is_edited = 1, edited_at = ?, edit_history_json = ? WHERE id = ?'
    ).run(
      sanitized.cleanedText,
      toBool(msg.was_filtered) || sanitized.flagged ? 1 : 0,
      now,
      JSON.stringify(nextHistory),
      messageId
    );

    const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?').all(conversationId) as Array<{
      user_id: string;
    }>;
    const eventPayload = {
      id: messageId,
      conversationId,
      body: sanitized.cleanedText,
      wasFiltered: toBool(msg.was_filtered) || sanitized.flagged,
      isEdited: true,
      editedAt: now,
    };
    for (const m of members) {
      broadcastToUser(m.user_id, 'chat:edited', eventPayload);
    }

    res.json({ message: eventPayload });
  })
);

// Delete Message ("me" = Delete for yourself, "everyone" = Delete for everyone)
messagingRouter.delete(
  '/messages/:conversationId/:messageId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const { conversationId, messageId } = req.params;
    const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';
    const now = new Date().toISOString();
    const isAdminMod = req.user!.role === 'admin' || req.user!.role === 'super_admin';
    const admin = getSupabaseAdmin();

    if (admin) {
      const [{ data: member }, { data: msg }, { data: members }] = await Promise.all([
        admin.from('conversation_members').select('user_id').eq('conversation_id', conversationId).eq('user_id', uid).maybeSingle(),
        admin.from('messages').select('*').eq('id', messageId).eq('conversation_id', conversationId).maybeSingle(),
        admin.from('conversation_members').select('user_id').eq('conversation_id', conversationId),
      ]);

      if (!member && !isAdminMod) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'لست مشاركاً في هذه المحادثة.',
          overrideEn: 'You are not a participant in this conversation.',
        });
        return;
      }
      if (!msg) {
        sendSmartError(res, 404, 'NOT_FOUND', {
          overrideAr: 'الرسالة المطلوبة غير موجودة.',
          overrideEn: 'Message not found.',
        });
        return;
      }

      if (scope === 'me') {
        const { error: delMeErr } = await admin.from('message_receipts').upsert(
          {
            message_id: messageId,
            user_id: uid,
            deleted_for_user_at: now,
          },
          { onConflict: 'message_id,user_id' }
        );
        if (delMeErr) {
          handleRouteError(res, 'messages.deleteMe', delMeErr, 'DB_WRITE_FAILED');
          return;
        }
        broadcastToUser(uid, 'chat:deleted', { id: messageId, conversationId, scope: 'me' });
        res.json({ ok: true, scope: 'me' });
        return;
      }

      if (msg.sender_id !== uid && !isAdminMod) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'يمكنك حذف رسائلك الخاصة للجميع فقط.',
          overrideEn: 'You can only delete your own messages for everyone.',
        });
        return;
      }

      const { error: delAllErr } = await admin
        .from('messages')
        .update({
          body: '',
          deleted_for_everyone: true,
          deleted_at: now,
          deleted_by: uid,
        })
        .eq('id', messageId);
      if (delAllErr) {
        handleRouteError(res, 'messages.deleteEveryone', delAllErr, 'DB_WRITE_FAILED');
        return;
      }

      if (msg.sender_id !== uid && isAdminMod) {
        recordAuditLog(uid, 'message_moderated_deleted_for_everyone', 'message', messageId, { conversationId });
      }

      const payload = { id: messageId, conversationId, scope: 'everyone', deletedAt: now, deletedBy: uid };
      for (const m of members || []) {
        broadcastToUser(String(m.user_id), 'chat:deleted', payload);
      }
      res.json({ ok: true, scope: 'everyone', deletedAt: now });
      return;
    }

    const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(conversationId, uid);
    if (!member && !isAdminMod) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'لست مشاركاً في هذه المحادثة.',
        overrideEn: 'You are not a participant in this conversation.',
      });
      return;
    }

    const msg = db.prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?').get(messageId, conversationId) as
      | Record<string, unknown>
      | undefined;
    if (!msg) {
      sendSmartError(res, 404, 'NOT_FOUND', {
        overrideAr: 'الرسالة المطلوبة غير موجودة.',
        overrideEn: 'Message not found.',
      });
      return;
    }

    if (scope === 'me') {
      db.prepare(`
        INSERT INTO message_receipts (message_id, user_id, deleted_for_user_at)
        VALUES (?, ?, ?)
        ON CONFLICT(message_id, user_id) DO UPDATE SET deleted_for_user_at = excluded.deleted_for_user_at
      `).run(messageId, uid, now);
      broadcastToUser(uid, 'chat:deleted', { id: messageId, conversationId, scope: 'me' });
      res.json({ ok: true, scope: 'me' });
      return;
    }

    if (msg.sender_id !== uid && !isAdminMod) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'يمكنك حذف رسائلك الخاصة للجميع فقط.',
        overrideEn: 'You can only delete your own messages for everyone.',
      });
      return;
    }

    db.prepare('UPDATE messages SET body = ?, deleted_for_everyone = 1, deleted_at = ?, deleted_by = ? WHERE id = ?').run(
      '',
      now,
      uid,
      messageId
    );
    if (msg.sender_id !== uid && isAdminMod) {
      recordAuditLog(uid, 'message_moderated_deleted_for_everyone', 'message', messageId, { conversationId });
    }

    const members = db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?').all(conversationId) as Array<{
      user_id: string;
    }>;
    const payload = { id: messageId, conversationId, scope: 'everyone', deletedAt: now, deletedBy: uid };
    for (const m of members) {
      broadcastToUser(m.user_id, 'chat:deleted', payload);
    }
    res.json({ ok: true, scope: 'everyone', deletedAt: now });
  })
);

// Message Information Panel (Detailed Per-Recipient Delivery & Read Receipts)
messagingRouter.get(
  '/messages/:conversationId/:messageId/info',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const { conversationId, messageId } = req.params;
    const isAdminMod = req.user!.role === 'admin' || req.user!.role === 'super_admin';
    const admin = getSupabaseAdmin();

    if (admin) {
      const [{ data: member }, { data: conv }, { data: msg }, { data: members }] = await Promise.all([
        admin.from('conversation_members').select('user_id').eq('conversation_id', conversationId).eq('user_id', uid).maybeSingle(),
        admin.from('conversations').select('*').eq('id', conversationId).maybeSingle(),
        admin
          .from('messages')
          .select('*, profiles:sender_id(full_name, avatar_url)')
          .eq('id', messageId)
          .eq('conversation_id', conversationId)
          .maybeSingle(),
        admin
          .from('conversation_members')
          .select('user_id, profiles:user_id(id, full_name, avatar_url, role)')
          .eq('conversation_id', conversationId),
      ]);

      if (!member && !isAdminMod) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'لست مشاركاً في هذه المحادثة.',
          overrideEn: 'You are not a participant in this conversation.',
        });
        return;
      }
      if (!msg || !conv) {
        sendSmartError(res, 404, 'NOT_FOUND', {
          overrideAr: 'الرسالة المطلوبة غير موجودة.',
          overrideEn: 'Message not found.',
        });
        return;
      }
      if (msg.sender_id !== uid && !isAdminMod) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'تفاصيل التسليم والقراءة متاحة لمرسل الرسالة فقط.',
          overrideEn: 'Message delivery and read info is only available to the sender.',
        });
        return;
      }

      const { data: recRows } = await admin.from('message_receipts').select('*').eq('message_id', messageId);
      const recMap = new Map((recRows || []).map((r) => [String(r.user_id), r]));

      const receipts: MessageReceiptEntry[] = [];
      for (const m of members || []) {
        const pid = String(m.user_id);
        if (pid === String(msg.sender_id)) continue;
        const p = m.profiles as { full_name?: string; avatar_url?: string | null; role?: string } | null;
        const r = recMap.get(pid);
        receipts.push({
          userId: pid,
          fullName: p?.full_name || 'User',
          avatarUrl: p?.avatar_url || null,
          role: p?.role || 'student',
          deliveredAt: r?.delivered_at ? String(r.delivered_at) : null,
          readAt: r?.read_at ? String(r.read_at) : null,
        });
      }

      const formattedMsg = formatMessageRow(
        msg as Record<string, unknown>,
        msg.profiles as { full_name?: string; avatar_url?: string | null } | undefined,
        receipts
      );

      res.json({
        message: formattedMsg,
        conversationType: conv.type === 'group' ? 'group' : 'direct',
        conversationTitle: conv.type === 'group' ? String(conv.title || 'Group Chat') : receipts[0]?.fullName || 'Direct Chat',
        receipts,
      });
      return;
    }

    const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(conversationId, uid);
    if (!member && !isAdminMod) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'لست مشاركاً في هذه المحادثة.',
        overrideEn: 'You are not a participant in this conversation.',
      });
      return;
    }

    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId) as Record<string, unknown> | undefined;
    const msg = db
      .prepare(
        `SELECT m.*, u.full_name as sender_name, u.avatar_url as sender_avatar
         FROM messages m JOIN users u ON u.id = m.sender_id
         WHERE m.id = ? AND m.conversation_id = ?`
      )
      .get(messageId, conversationId) as Record<string, unknown> | undefined;

    if (!msg || !conv) {
      sendSmartError(res, 404, 'NOT_FOUND', {
        overrideAr: 'الرسالة المطلوبة غير موجودة.',
        overrideEn: 'Message not found.',
      });
      return;
    }
    if (msg.sender_id !== uid && !isAdminMod) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'تفاصيل التسليم والقراءة متاحة لمرسل الرسالة فقط.',
        overrideEn: 'Message delivery and read info is only available to the sender.',
      });
      return;
    }

    const memberUsers = db
      .prepare(
        `SELECT u.id, u.full_name, u.avatar_url, u.role
         FROM conversation_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.conversation_id = ? AND cm.user_id <> ?`
      )
      .all(conversationId, String(msg.sender_id)) as Array<{ id: string; full_name: string; avatar_url: string | null; role: string }>;

    const recRows = db
      .prepare('SELECT user_id, delivered_at, read_at FROM message_receipts WHERE message_id = ?')
      .all(messageId) as Array<{ user_id: string; delivered_at: string | null; read_at: string | null }>;
    const recMap = new Map(recRows.map((r) => [r.user_id, r]));

    const receipts: MessageReceiptEntry[] = memberUsers.map((u) => {
      const r = recMap.get(u.id);
      return {
        userId: u.id,
        fullName: u.full_name,
        avatarUrl: u.avatar_url,
        role: u.role,
        deliveredAt: r?.delivered_at || null,
        readAt: r?.read_at || null,
      };
    });

    const formattedMsg = formatMessageRow(
      msg,
      { full_name: String(msg.sender_name || ''), avatar_url: (msg.sender_avatar as string | null) || null },
      receipts
    );

    res.json({
      message: formattedMsg,
      conversationType: conv.type === 'group' ? 'group' : 'direct',
      conversationTitle: conv.type === 'group' ? String(conv.title || 'Group Chat') : receipts[0]?.fullName || 'Direct Chat',
      receipts,
    });
  })
);
