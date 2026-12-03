import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db';
import {
  getSupabaseAdmin,
  uploadMediaBuffer,
  removeMediaFromStorage,
} from '../supabase';
import {
  requireAuth,
  requireRoles,
  hashPassword,
  recordAuditLog,
  createNotification,
  type AuthedRequest,
} from '../auth';
import { asyncHandler } from '../asyncHandler';
import { broadcastServerEvent } from '../ws';
import { getDefaultPrivacySettings } from '../../shared/privacy';
import { generateFriendshipCode, hashFriendshipCode } from '../../shared/friendshipCode';
import { sanitizeUserContent } from '../moderation';
import { UPLOAD_POLICIES } from '../../shared/errorCatalog';
import {
  handleRouteError,
  logServerError,
  sendSmartError,
  sendZodValidationError,
  UnsupportedUploadTypeError,
  wrapMulterUpload,
} from '../errorHandler';
import { isUuid } from '../../shared/authHelpers';

export const superAdminCmsRouter = Router();
superAdminCmsRouter.use(requireAuth, requireRoles('super_admin'));

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOAD_POLICIES.ADMIN_MEDIA.maxBytes },
  fileFilter: (_req, file, cb) => {
    if (UPLOAD_POLICIES.ADMIN_MEDIA.acceptedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new UnsupportedUploadTypeError(UPLOAD_POLICIES.ADMIN_MEDIA));
    }
  },
});

async function saveRevision(entityType: string, entityId: string, snapshot: unknown, editedBy: string): Promise<void> {
  const admin = getSupabaseAdmin();
  if (admin) {
    const { error } = await admin.from('content_revisions').insert({
      entity_type: entityType,
      entity_id: entityId,
      snapshot_json: snapshot,
      edited_by: editedBy,
      created_at: new Date().toISOString(),
    });
    if (error) {
      logServerError('superAdmin:saveRevision', error, undefined, 'warn');
    }
    return;
  }
  db.prepare(
    'INSERT INTO content_revisions (id, entity_type, entity_id, snapshot_json, edited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(randomUUID(), entityType, entityId, JSON.stringify(snapshot), editedBy, new Date().toISOString());
}

// ==========================================
// 1. LIVE SUPER ADMIN ANALYTICS & AUDIT LOGS
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/analytics',
  asyncHandler(async (_req, res) => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      const [
        totalUsersRes,
        activeUsersRes,
        inactiveUsersRes,
        suspendedUsersRes,
        newRegsRes,
        totalCoursesRes,
        publishedCoursesRes,
        pendingCoursesRes,
        totalLessonsRes,
        totalEnrollmentsRes,
        totalReviewsRes,
        openTicketsRes,
        mediaCountRes,
        auditLogsRes,
      ] = await Promise.all([
        admin.from('profiles').select('id', { count: 'exact', head: true }).is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).eq('account_status', 'active').is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).eq('account_status', 'inactive').is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).eq('account_status', 'suspended').is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).gte('created_at', sevenDaysAgo).is('deleted_at', null),
        admin.from('courses').select('id', { count: 'exact', head: true }).is('deleted_at', null),
        admin.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'approved').is('deleted_at', null),
        admin.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'pending_review').is('deleted_at', null),
        admin.from('lessons').select('id', { count: 'exact', head: true }).is('deleted_at', null),
        admin.from('enrollments').select('id', { count: 'exact', head: true }),
        admin.from('course_reviews').select('id', { count: 'exact', head: true }),
        admin.from('support_tickets').select('id', { count: 'exact', head: true }).eq('status', 'open'),
        admin.from('media_assets').select('id', { count: 'exact', head: true }).is('deleted_at', null),
        admin
          .from('audit_logs')
          .select('id, actor_id, action, target_type, target_id, details_json, created_at, profiles:actor_id(full_name, email)')
          .order('created_at', { ascending: false })
          .limit(100),
      ]);

      const analyticsErr = totalUsersRes.error || totalCoursesRes.error || auditLogsRes.error;
      if (analyticsErr) {
        handleRouteError(res, 'superAdmin:analytics', analyticsErr, 'DB_READ_FAILED');
        return;
      }

      const auditLogs = (auditLogsRes.data || []).map((row: Record<string, unknown>) => {
        const actor = row.profiles as { full_name?: string; email?: string } | null;
        return {
          ...row,
          actor_name: actor?.full_name || null,
          actor_email: actor?.email || null,
        };
      });

      res.json({
        supabaseConnected: true,
        metrics: {
          totalUsers: totalUsersRes.count || 0,
          activeUsers: activeUsersRes.count || 0,
          inactiveUsers: inactiveUsersRes.count || 0,
          suspendedUsers: suspendedUsersRes.count || 0,
          newRegistrations7d: newRegsRes.count || 0,
          totalCourses: totalCoursesRes.count || 0,
          publishedCourses: publishedCoursesRes.count || 0,
          pendingCourses: pendingCoursesRes.count || 0,
          totalLessons: totalLessonsRes.count || 0,
          totalEnrollments: totalEnrollmentsRes.count || 0,
          totalReviews: totalReviewsRes.count || 0,
          openTickets: openTicketsRes.count || 0,
          totalMediaAssets: mediaCountRes.count || 0,
        },
        auditLogs,
      });
      return;
    }

    const qCount = (sql: string, ...args: unknown[]) =>
      (db.prepare(sql).get(...args) as { c: number }).c;

    const auditLogs = db
      .prepare(
        `SELECT al.*, u.full_name as actor_name, u.email as actor_email
         FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_id
         ORDER BY al.created_at DESC LIMIT 100`
      )
      .all();

    res.json({
      supabaseConnected: false,
      metrics: {
        totalUsers: qCount('SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL'),
        activeUsers: qCount("SELECT COUNT(*) as c FROM users WHERE account_status = 'active' AND deleted_at IS NULL"),
        inactiveUsers: qCount("SELECT COUNT(*) as c FROM users WHERE account_status = 'inactive' AND deleted_at IS NULL"),
        suspendedUsers: qCount("SELECT COUNT(*) as c FROM users WHERE account_status = 'suspended' AND deleted_at IS NULL"),
        newRegistrations7d: qCount('SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND deleted_at IS NULL', sevenDaysAgo),
        totalCourses: qCount('SELECT COUNT(*) as c FROM courses WHERE deleted_at IS NULL'),
        publishedCourses: qCount("SELECT COUNT(*) as c FROM courses WHERE status = 'approved' AND deleted_at IS NULL"),
        pendingCourses: qCount("SELECT COUNT(*) as c FROM courses WHERE status = 'pending_review' AND deleted_at IS NULL"),
        totalLessons: qCount('SELECT COUNT(*) as c FROM lessons WHERE deleted_at IS NULL'),
        totalEnrollments: qCount('SELECT COUNT(*) as c FROM enrollments'),
        totalReviews: qCount('SELECT COUNT(*) as c FROM course_reviews'),
        openTickets: qCount("SELECT COUNT(*) as c FROM support_tickets WHERE status = 'open'"),
        totalMediaAssets: qCount('SELECT COUNT(*) as c FROM media_assets WHERE deleted_at IS NULL'),
      },
      auditLogs,
    });
  })
);

// ==========================================
// 2. COMPLETE USER MANAGEMENT
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/users',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const role = String(req.query.role || '').trim();
    const status = String(req.query.status || '').trim();
    const sortFieldRaw = String(req.query.sort || 'created_at');
    const sortDir = String(req.query.dir || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc';
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize) || 12));
    const allowedSortFields = new Set(['created_at', 'full_name', 'email', 'role', 'account_status', 'xp_total', 'last_sign_in_at']);
    const sortField = allowedSortFields.has(sortFieldRaw) ? sortFieldRaw : 'created_at';
    const offset = (page - 1) * pageSize;

    const admin = getSupabaseAdmin();
    if (admin) {
      let query = admin
        .from('profiles')
        .select('id, email, full_name, role, account_type_label, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, last_sign_in_at, created_at', { count: 'exact' })
        .is('deleted_at', null);

      if (role && role !== 'all') query = query.eq('role', role);
      if (status && status !== 'all') query = query.eq('account_status', status);
      if (q) {
        query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
      }

      query = query.order(sortField, { ascending: sortDir === 'asc' }).range(offset, offset + pageSize - 1);
      const { data: users, count, error } = await query;
      if (error) {
        handleRouteError(res, 'superAdmin:users:list', error, 'DB_READ_FAILED');
        return;
      }

      const [totRes, actRes, suspRes, reg7Res] = await Promise.all([
        admin.from('profiles').select('id', { count: 'exact', head: true }).is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).eq('account_status', 'active').is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).eq('account_status', 'suspended').is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString()).is('deleted_at', null),
      ]);

      res.json({
        users: users || [],
        total: count || 0,
        page,
        pageSize,
        stats: {
          totalUsers: totRes.count || 0,
          activeUsers: actRes.count || 0,
          suspendedUsers: suspRes.count || 0,
          newRegistrations7d: reg7Res.count || 0,
        },
      });
      return;
    }

    let whereSql = 'WHERE deleted_at IS NULL';
    const params: unknown[] = [];
    if (role && role !== 'all') {
      whereSql += ' AND role = ?';
      params.push(role);
    }
    if (status && status !== 'all') {
      whereSql += ' AND account_status = ?';
      params.push(status);
    }
    if (q) {
      whereSql += ' AND (LOWER(full_name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(id) LIKE ?)';
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }

    const total = (db.prepare(`SELECT COUNT(*) as c FROM users ${whereSql}`).get(...params) as { c: number }).c;
    const users = db
      .prepare(
        `SELECT id, email, full_name, role, account_type_label, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, last_sign_in_at, created_at
         FROM users ${whereSql}
         ORDER BY ${sortField} ${sortDir.toUpperCase()}
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset);

    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString();
    res.json({
      users,
      total,
      page,
      pageSize,
      stats: {
        totalUsers: (db.prepare('SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL').get() as { c: number }).c,
        activeUsers: (db.prepare("SELECT COUNT(*) as c FROM users WHERE account_status = 'active' AND deleted_at IS NULL").get() as { c: number }).c,
        suspendedUsers: (db.prepare("SELECT COUNT(*) as c FROM users WHERE account_status = 'suspended' AND deleted_at IS NULL").get() as { c: number }).c,
        newRegistrations7d: (db.prepare('SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND deleted_at IS NULL').get(sevenDaysAgo) as { c: number }).c,
      },
    });
  })
);

superAdminCmsRouter.get(
  '/super-admin/users/:id',
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(userId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: user, error } = await admin
        .from('profiles')
        .select('id, email, full_name, role, account_type_label, avatar_url, bio, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, last_sign_in_at, created_at, updated_at')
        .eq('id', userId)
        .maybeSingle();
      if (error) {
        handleRouteError(res, 'superAdmin:users:detail', error, 'DB_READ_FAILED');
        return;
      }
      if (!user) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const [enrCount, courseCount, logs] = await Promise.all([
        admin.from('enrollments').select('id', { count: 'exact', head: true }).eq('student_id', userId),
        admin.from('courses').select('id', { count: 'exact', head: true }).eq('teacher_id', userId),
        admin.from('audit_logs').select('*').or(`actor_id.eq.${userId},target_id.eq.${userId}`).order('created_at', { ascending: false }).limit(20),
      ]);
      res.json({
        user,
        enrollmentsCount: enrCount.count || 0,
        coursesCreatedCount: courseCount.count || 0,
        auditLogs: logs.data || [],
      });
      return;
    }

    const user = db
      .prepare('SELECT id, email, full_name, role, account_type_label, avatar_url, bio, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, last_sign_in_at, created_at, updated_at FROM users WHERE id = ?')
      .get(userId);
    if (!user) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    const enrollmentsCount = (db.prepare('SELECT COUNT(*) as c FROM enrollments WHERE student_id = ?').get(userId) as { c: number }).c;
    const coursesCreatedCount = (db.prepare('SELECT COUNT(*) as c FROM courses WHERE teacher_id = ?').get(userId) as { c: number }).c;
    const auditLogs = db.prepare('SELECT * FROM audit_logs WHERE actor_id = ? OR target_id = ? ORDER BY created_at DESC LIMIT 20').all(userId, userId);
    res.json({ user, enrollmentsCount, coursesCreatedCount, auditLogs });
  })
);

superAdminCmsRouter.post(
  '/super-admin/users',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      fullName: z.string().min(2).max(100),
      email: z.string().email(),
      password: z.string().min(8).max(128),
      role: z.enum(['student', 'teacher', 'parent', 'teaching_assistant', 'admin', 'super_admin']),
      accountTypeLabel: z.enum(['child', 'student', 'teacher', 'engineer', 'other_professional']).optional(),
      accountStatus: z.enum(['active', 'inactive', 'suspended']).default('active'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const emailLower = parsed.data.email.trim().toLowerCase();
    const fullName = (await sanitizeUserContent(parsed.data.fullName.trim())).cleanedText;
    const label = parsed.data.accountTypeLabel || (parsed.data.role === 'teacher' ? 'teacher' : parsed.data.role === 'student' ? 'student' : 'other_professional');
    const teacherStatus = parsed.data.role === 'teacher' ? 'approved' : 'none';
    const now = new Date().toISOString();

    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email: emailLower,
        password: parsed.data.password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (createErr || !created.user) {
        handleRouteError(res, 'superAdmin:users:create', createErr || new Error('Create user failed'), 'DB_WRITE_FAILED');
        return;
      }
      const userId = created.user.id;
      const rollbackAuthUser = async () => {
        try {
          await admin.auth.admin.deleteUser(userId);
        } catch (rollbackErr) {
          logServerError('superAdmin:users:rollbackDeleteUser', rollbackErr, undefined, 'warn');
        }
      };

      const priv = getDefaultPrivacySettings(userId, label);
      const { error: profErr } = await admin.from('profiles').insert({
        id: userId,
        email: emailLower,
        full_name: fullName,
        role: parsed.data.role,
        account_type_label: label,
        bio: '',
        teacher_status: teacherStatus,
        account_status: parsed.data.accountStatus,
        email_verified: true,
        xp_total: 0,
        is_online: false,
        last_seen_at: now,
        created_at: now,
        updated_at: now,
      });
      if (profErr) {
        await rollbackAuthUser();
        handleRouteError(res, 'superAdmin:users:insertProfile', profErr, 'DB_WRITE_FAILED');
        return;
      }

      const { error: roleErr } = await admin
        .from('user_roles')
        .upsert({ user_id: userId, role: parsed.data.role, assigned_by: req.user!.id }, { onConflict: 'user_id,role' });
      if (roleErr) {
        await rollbackAuthUser();
        handleRouteError(res, 'superAdmin:users:upsertRole', roleErr, 'DB_WRITE_FAILED');
        return;
      }

      const { error: privErr } = await admin.from('privacy_settings').upsert(
        {
          user_id: userId,
          profile_photo_visibility: priv.profilePhotoVisibility,
          biography_visibility: priv.biographyVisibility,
          friends_list_visibility: priv.friendsListVisibility,
          account_type_visibility: priv.accountTypeVisibility,
          online_status_visibility: priv.onlineStatusVisibility,
          last_seen_visibility: priv.lastSeenVisibility,
          discoverability: priv.discoverability,
          friend_request_policy: priv.friendRequestPolicy,
          updated_at: now,
        },
        { onConflict: 'user_id' }
      );
      if (privErr) {
        await rollbackAuthUser();
        handleRouteError(res, 'superAdmin:users:upsertPrivacy', privErr, 'DB_WRITE_FAILED');
        return;
      }

      const code = generateFriendshipCode();
      const { error: codeErr } = await admin.from('friendship_codes').upsert(
        {
          user_id: userId,
          code_encrypted_or_owner_only: code,
          code_hash: hashFriendshipCode(code),
          rotated_at: now,
        },
        { onConflict: 'user_id' }
      );
      if (codeErr) {
        await rollbackAuthUser();
        handleRouteError(res, 'superAdmin:users:upsertCode', codeErr, 'DB_WRITE_FAILED');
        return;
      }

      recordAuditLog(req.user!.id, 'super_admin_created_user', 'user', userId, { email: emailLower, role: parsed.data.role });
      broadcastServerEvent('admin:refresh', { type: 'user_created', userId }, ['admin', 'super_admin']);
      res.status(201).json({ id: userId, email: emailLower });
      return;
    }

    if (db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower)) {
      sendSmartError(res, 409, 'EMAIL_ALREADY_EXISTS');
      return;
    }
    const id = randomUUID();
    const priv = getDefaultPrivacySettings(id, label);
    const code = generateFriendshipCode();
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, password_hash, full_name, role, account_type_label, bio, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, 1, 0, 0, ?, ?, ?)
      `).run(id, emailLower, hashPassword(parsed.data.password), fullName, parsed.data.role, label, teacherStatus, parsed.data.accountStatus, now, now, now);

      db.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
        randomUUID(),
        id,
        parsed.data.role,
        req.user!.id,
        now
      );
      db.prepare(`
        INSERT INTO privacy_settings (user_id, profile_photo_visibility, biography_visibility, friends_list_visibility, account_type_visibility, online_status_visibility, last_seen_visibility, discoverability, friend_request_policy, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, priv.profilePhotoVisibility, priv.biographyVisibility, priv.friendsListVisibility, priv.accountTypeVisibility, priv.onlineStatusVisibility, priv.lastSeenVisibility, priv.discoverability, priv.friendRequestPolicy, now);

      db.prepare('INSERT INTO friendship_codes (user_id, code, code_hash, rotated_at) VALUES (?, ?, ?, ?)').run(
        id,
        code,
        hashFriendshipCode(code),
        now
      );
    });
    tx();
    recordAuditLog(req.user!.id, 'super_admin_created_user', 'user', id, { email: emailLower, role: parsed.data.role });
    broadcastServerEvent('admin:refresh', { type: 'user_created', userId: id }, ['admin', 'super_admin']);
    res.status(201).json({ id, email: emailLower });
  })
);

superAdminCmsRouter.patch(
  '/super-admin/users/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const targetId = req.params.id;
    const schema = z.object({
      fullName: z.string().min(2).max(100).optional(),
      role: z.enum(['student', 'teacher', 'parent', 'teaching_assistant', 'admin', 'super_admin']).optional(),
      accountTypeLabel: z.enum(['child', 'student', 'teacher', 'engineer', 'other_professional']).optional(),
      accountStatus: z.enum(['active', 'inactive', 'suspended']).optional(),
      teacherStatus: z.enum(['none', 'pending', 'approved', 'rejected']).optional(),
      bio: z.string().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    if (targetId === req.user!.id) {
      if (parsed.data.accountStatus && parsed.data.accountStatus !== 'active') {
        sendSmartError(res, 400, 'CANNOT_MODIFY_SELF');
        return;
      }
      if (parsed.data.role && parsed.data.role !== 'super_admin') {
        sendSmartError(res, 400, 'CANNOT_MODIFY_SELF');
        return;
      }
    }

    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      if (!isUuid(targetId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: existing, error: findErr } = await admin.from('profiles').select('*').eq('id', targetId).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'superAdmin:users:find', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!existing) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }

      if (existing.role === 'super_admin' && ((parsed.data.role && parsed.data.role !== 'super_admin') || (parsed.data.accountStatus && parsed.data.accountStatus !== 'active'))) {
        const { count } = await admin
          .from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('role', 'super_admin')
          .eq('account_status', 'active')
          .is('deleted_at', null);
        if ((count || 0) <= 1) {
          sendSmartError(res, 400, 'LAST_SUPER_ADMIN');
          return;
        }
      }

      const cleanFullName = parsed.data.fullName !== undefined ? (await sanitizeUserContent(parsed.data.fullName.trim())).cleanedText : undefined;
      const cleanBio = parsed.data.bio !== undefined ? (await sanitizeUserContent(parsed.data.bio.trim())).cleanedText : undefined;

      const updates: Record<string, unknown> = { updated_at: now };
      if (cleanFullName !== undefined) updates.full_name = cleanFullName;
      if (parsed.data.role !== undefined) updates.role = parsed.data.role;
      if (parsed.data.accountTypeLabel !== undefined) updates.account_type_label = parsed.data.accountTypeLabel;
      if (parsed.data.accountStatus !== undefined) updates.account_status = parsed.data.accountStatus;
      if (parsed.data.teacherStatus !== undefined) updates.teacher_status = parsed.data.teacherStatus;
      if (cleanBio !== undefined) updates.bio = cleanBio;

      const { error } = await admin.from('profiles').update(updates).eq('id', targetId);
      if (error) {
        handleRouteError(res, 'superAdmin:users:update', error, 'DB_WRITE_FAILED');
        return;
      }
      if (parsed.data.role) {
        const { error: roleErr } = await admin
          .from('user_roles')
          .upsert({ user_id: targetId, role: parsed.data.role, assigned_by: req.user!.id }, { onConflict: 'user_id,role' });
        if (roleErr) {
          handleRouteError(res, 'superAdmin:users:updateRole', roleErr, 'DB_WRITE_FAILED');
          return;
        }
      }
      if (parsed.data.accountStatus) {
        const { error: banErr } = await admin.auth.admin.updateUserById(targetId, {
          ban_duration: parsed.data.accountStatus === 'active' ? 'none' : '876000h',
        });
        if (banErr) {
          handleRouteError(res, 'superAdmin:users:updateBan', banErr, 'DB_WRITE_FAILED');
          return;
        }
      }

      recordAuditLog(req.user!.id, 'super_admin_updated_user', 'user', targetId, updates);
      broadcastServerEvent('admin:refresh', { type: 'user_updated', userId: targetId }, ['admin', 'super_admin']);
      res.json({ ok: true });
      return;
    }

    const existing = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(targetId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    if (existing.role === 'super_admin' && ((parsed.data.role && parsed.data.role !== 'super_admin') || (parsed.data.accountStatus && parsed.data.accountStatus !== 'active'))) {
      const activeSuperCount = (
        db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'super_admin' AND account_status = 'active' AND deleted_at IS NULL").get() as { c: number }
      ).c;
      if (activeSuperCount <= 1) {
        sendSmartError(res, 400, 'LAST_SUPER_ADMIN');
        return;
      }
    }

    const cleanFullNameLocal = parsed.data.fullName !== undefined ? (await sanitizeUserContent(parsed.data.fullName.trim())).cleanedText : null;
    const cleanBioLocal = parsed.data.bio !== undefined ? (await sanitizeUserContent(parsed.data.bio.trim())).cleanedText : null;

    db.prepare(`
      UPDATE users SET
        full_name = COALESCE(?, full_name),
        role = COALESCE(?, role),
        account_type_label = COALESCE(?, account_type_label),
        account_status = COALESCE(?, account_status),
        teacher_status = COALESCE(?, teacher_status),
        bio = COALESCE(?, bio),
        updated_at = ?
      WHERE id = ?
    `).run(
      cleanFullNameLocal,
      parsed.data.role ?? null,
      parsed.data.accountTypeLabel ?? null,
      parsed.data.accountStatus ?? null,
      parsed.data.teacherStatus ?? null,
      cleanBioLocal,
      now,
      targetId
    );
    if (parsed.data.role) {
      db.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
        randomUUID(),
        targetId,
        parsed.data.role,
        req.user!.id,
        now
      );
    }
    if (parsed.data.accountStatus && parsed.data.accountStatus !== existing.account_status) {
      createNotification(
        targetId,
        'تحديث حالة الحساب',
        'Account Status Update',
        `تم تغيير حالة حسابك إلى: ${parsed.data.accountStatus}`,
        `Your account status has been updated to: ${parsed.data.accountStatus}`
      );
    }

    recordAuditLog(req.user!.id, 'super_admin_updated_user', 'user', targetId, parsed.data);
    broadcastServerEvent('admin:refresh', { type: 'user_updated', userId: targetId }, ['admin', 'super_admin']);
    res.json({ ok: true });
  })
);

superAdminCmsRouter.delete(
  '/super-admin/users/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const targetId = req.params.id;
    if (targetId === req.user!.id) {
      sendSmartError(res, 400, 'CANNOT_MODIFY_SELF');
      return;
    }

    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(targetId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: existing, error: findErr } = await admin.from('profiles').select('id, email, role').eq('id', targetId).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'superAdmin:users:deleteFind', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!existing) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      if (existing.role === 'super_admin') {
        const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'super_admin').is('deleted_at', null);
        if ((count || 0) <= 1) {
          sendSmartError(res, 400, 'LAST_SUPER_ADMIN');
          return;
        }
      }
      const { error: authDelErr } = await admin.auth.admin.deleteUser(targetId);
      if (authDelErr) {
        handleRouteError(res, 'superAdmin:users:delete', authDelErr, 'DB_WRITE_FAILED');
        return;
      }
      const { error: profDelErr } = await admin.from('profiles').delete().eq('id', targetId);
      if (profDelErr) {
        handleRouteError(res, 'superAdmin:users:deleteProfile', profDelErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'super_admin_deleted_user', 'user', targetId, { email: existing.email });
      broadcastServerEvent('admin:refresh', { type: 'user_deleted', userId: targetId }, ['admin', 'super_admin']);
      res.json({ ok: true });
      return;
    }

    const existing = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(targetId) as
      | { id: string; email: string; role: string }
      | undefined;
    if (!existing) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    if (existing.role === 'super_admin') {
      const superCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'super_admin' AND deleted_at IS NULL").get() as { c: number }).c;
      if (superCount <= 1) {
        sendSmartError(res, 400, 'LAST_SUPER_ADMIN');
        return;
      }
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    recordAuditLog(req.user!.id, 'super_admin_deleted_user', 'user', targetId, { email: existing.email });
    broadcastServerEvent('admin:refresh', { type: 'user_deleted', userId: targetId }, ['admin', 'super_admin']);
    res.json({ ok: true });
  })
);

// ==========================================
// 3. WEBSITE BRANDING & APPEARANCE (site_settings)
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/site-settings',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin.from('site_settings').select('*').eq('id', 'default').maybeSingle();
      if (error) {
        handleRouteError(res, 'superAdmin:siteSettings:get', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ settings: data });
      return;
    }
    const settings = db.prepare("SELECT * FROM site_settings WHERE id = 'default'").get();
    res.json({ settings });
  })
);

superAdminCmsRouter.put(
  '/super-admin/site-settings',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      siteName: z.string().min(1).max(80),
      siteDescriptionAr: z.string().max(600),
      siteDescriptionEn: z.string().max(600),
      sloganAr: z.string().max(250),
      sloganEn: z.string().max(250),
      logoUrl: z.string().min(1).max(1000),
      logoWidth: z.number().int().min(20).max(240),
      logoHeight: z.number().int().min(20).max(240),
      faviconUrl: z.string().min(1).max(1000),
      primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      navyColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      defaultTheme: z.enum(['light', 'dark']),
      fontAr: z.string().min(2).max(80),
      fontEn: z.string().min(2).max(80),
      footerTextAr: z.string().max(400),
      footerTextEn: z.string().max(400),
      copyrightAr: z.string().max(300),
      copyrightEn: z.string().max(300),
      registrationEnabled: z.boolean(),
      maintenanceMode: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: prev } = await admin.from('site_settings').select('*').eq('id', 'default').maybeSingle();
      if (prev) await saveRevision('site_settings', 'default', prev, req.user!.id);

      const { error } = await admin.from('site_settings').upsert({
        id: 'default',
        site_name: d.siteName.trim(),
        site_description_ar: d.siteDescriptionAr.trim(),
        site_description_en: d.siteDescriptionEn.trim(),
        slogan_ar: d.sloganAr.trim(),
        slogan_en: d.sloganEn.trim(),
        logo_url: d.logoUrl.trim(),
        logo_width: d.logoWidth,
        logo_height: d.logoHeight,
        favicon_url: d.faviconUrl.trim(),
        primary_color: d.primaryColor,
        secondary_color: d.secondaryColor,
        accent_color: d.accentColor,
        navy_color: d.navyColor,
        default_theme: d.defaultTheme,
        font_ar: d.fontAr.trim(),
        font_en: d.fontEn.trim(),
        footer_text_ar: d.footerTextAr.trim(),
        footer_text_en: d.footerTextEn.trim(),
        copyright_ar: d.copyrightAr.trim(),
        copyright_en: d.copyrightEn.trim(),
        registration_enabled: d.registrationEnabled,
        maintenance_mode: d.maintenanceMode,
        updated_by: req.user!.id,
        updated_at: now,
      });
      if (error) {
        handleRouteError(res, 'superAdmin:siteSettings:update', error, 'DB_WRITE_FAILED');
        return;
      }
      const { error: platErr } = await admin
        .from('platform_settings')
        .upsert({ key: 'registration_enabled', value_json: d.registrationEnabled, updated_at: now }, { onConflict: 'key' });
      if (platErr) {
        handleRouteError(res, 'superAdmin:siteSettings:platformSync', platErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'site_settings_updated', 'site_settings', 'default');
      broadcastServerEvent('cms:updated', { type: 'site_settings' });
      res.json({ ok: true });
      return;
    }

    const prev = db.prepare("SELECT * FROM site_settings WHERE id = 'default'").get();
    if (prev) await saveRevision('site_settings', 'default', prev, req.user!.id);

    db.prepare(`
      INSERT INTO site_settings (
        id, site_name, site_description_ar, site_description_en, slogan_ar, slogan_en,
        logo_url, logo_width, logo_height, favicon_url,
        primary_color, secondary_color, accent_color, navy_color,
        default_theme, font_ar, font_en,
        footer_text_ar, footer_text_en, copyright_ar, copyright_en,
        registration_enabled, maintenance_mode, updated_by, updated_at
      ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        site_name = excluded.site_name,
        site_description_ar = excluded.site_description_ar,
        site_description_en = excluded.site_description_en,
        slogan_ar = excluded.slogan_ar,
        slogan_en = excluded.slogan_en,
        logo_url = excluded.logo_url,
        logo_width = excluded.logo_width,
        logo_height = excluded.logo_height,
        favicon_url = excluded.favicon_url,
        primary_color = excluded.primary_color,
        secondary_color = excluded.secondary_color,
        accent_color = excluded.accent_color,
        navy_color = excluded.navy_color,
        default_theme = excluded.default_theme,
        font_ar = excluded.font_ar,
        font_en = excluded.font_en,
        footer_text_ar = excluded.footer_text_ar,
        footer_text_en = excluded.footer_text_en,
        copyright_ar = excluded.copyright_ar,
        copyright_en = excluded.copyright_en,
        registration_enabled = excluded.registration_enabled,
        maintenance_mode = excluded.maintenance_mode,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(
      d.siteName.trim(),
      d.siteDescriptionAr.trim(),
      d.siteDescriptionEn.trim(),
      d.sloganAr.trim(),
      d.sloganEn.trim(),
      d.logoUrl.trim(),
      d.logoWidth,
      d.logoHeight,
      d.faviconUrl.trim(),
      d.primaryColor,
      d.secondaryColor,
      d.accentColor,
      d.navyColor,
      d.defaultTheme,
      d.fontAr.trim(),
      d.fontEn.trim(),
      d.footerTextAr.trim(),
      d.footerTextEn.trim(),
      d.copyrightAr.trim(),
      d.copyrightEn.trim(),
      d.registrationEnabled ? 1 : 0,
      d.maintenanceMode ? 1 : 0,
      req.user!.id,
      now
    );
    db.prepare(
      'INSERT INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
    ).run('registration_enabled', JSON.stringify(d.registrationEnabled), now);

    recordAuditLog(req.user!.id, 'site_settings_updated', 'site_settings', 'default');
    broadcastServerEvent('cms:updated', { type: 'site_settings' });
    res.json({ ok: true });
  })
);

// ==========================================
// 4. SUPABASE STORAGE MEDIA LIBRARY
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/media',
  asyncHandler(async (req, res) => {
    const folder = String(req.query.folder || '').trim();
    const admin = getSupabaseAdmin();
    if (admin) {
      let q = admin.from('media_assets').select('*').is('deleted_at', null).order('created_at', { ascending: false });
      if (folder && folder !== 'all') q = q.eq('folder', folder);
      const { data, error } = await q;
      if (error) {
        handleRouteError(res, 'superAdmin:media:list', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ assets: data || [] });
      return;
    }
    const assets = folder && folder !== 'all'
      ? db.prepare('SELECT * FROM media_assets WHERE deleted_at IS NULL AND folder = ? ORDER BY created_at DESC').all(folder)
      : db.prepare('SELECT * FROM media_assets WHERE deleted_at IS NULL ORDER BY created_at DESC').all();
    res.json({ assets });
  })
);

superAdminCmsRouter.post(
  '/super-admin/media/upload',
  wrapMulterUpload(mediaUpload.single('file'), UPLOAD_POLICIES.ADMIN_MEDIA),
  asyncHandler(async (req: AuthedRequest, res) => {
    const mediaMeta = {
      maxSizeMb: UPLOAD_POLICIES.ADMIN_MEDIA.maxSizeMb,
      acceptedFormatsAr: UPLOAD_POLICIES.ADMIN_MEDIA.acceptedFormatsAr,
      acceptedFormatsEn: UPLOAD_POLICIES.ADMIN_MEDIA.acceptedFormatsEn,
      isImageOnly: UPLOAD_POLICIES.ADMIN_MEDIA.isImageOnly,
    };
    if (!req.file) {
      sendSmartError(res, 400, 'NO_FILE_SELECTED', { meta: mediaMeta });
      return;
    }
    const folder = String(req.body.folder || 'general').replace(/[^a-z0-9_-]/gi, '') || 'general';
    const altAr = String(req.body.altAr || '').trim();
    const altEn = String(req.body.altEn || '').trim();

    const uploaded = await uploadMediaBuffer({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype,
      originalName: req.file.originalname,
      folder,
    });

    const id = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('media_assets')
        .insert({
          id,
          file_name: req.file.originalname,
          file_url: uploaded.fileUrl,
          storage_path: uploaded.storagePath,
          mime_type: req.file.mimetype,
          size_bytes: req.file.size,
          folder,
          alt_ar: altAr,
          alt_en: altEn,
          uploaded_by: req.user!.id,
          created_at: now,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:media:upload', error, 'UPLOAD_FAILED', mediaMeta);
        return;
      }
      recordAuditLog(req.user!.id, 'media_uploaded', 'media_asset', id, { folder, fileName: req.file.originalname });
      res.status(201).json({ asset: data });
      return;
    }

    db.prepare(`
      INSERT INTO media_assets (id, file_name, file_url, storage_path, mime_type, size_bytes, folder, alt_ar, alt_en, uploaded_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.file.originalname, uploaded.fileUrl, uploaded.storagePath, req.file.mimetype, req.file.size, folder, altAr, altEn, req.user!.id, now);
    const asset = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id);
    recordAuditLog(req.user!.id, 'media_uploaded', 'media_asset', id, { folder, fileName: req.file.originalname });
    res.status(201).json({ asset });
  })
);

superAdminCmsRouter.delete(
  '/super-admin/media/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = req.params.id;
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: asset, error: findErr } = await admin.from('media_assets').select('*').eq('id', id).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'superAdmin:media:find', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!asset) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      await removeMediaFromStorage(asset.storage_path);
      const { error: delErr } = await admin.from('media_assets').delete().eq('id', id);
      if (delErr) {
        handleRouteError(res, 'superAdmin:media:delete', delErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'media_deleted', 'media_asset', id, { fileName: asset.file_name });
      res.json({ ok: true });
      return;
    }
    const asset = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id) as { storage_path: string; file_name: string } | undefined;
    if (!asset) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    await removeMediaFromStorage(asset.storage_path);
    db.prepare('DELETE FROM media_assets WHERE id = ?').run(id);
    recordAuditLog(req.user!.id, 'media_deleted', 'media_asset', id, { fileName: asset.file_name });
    res.json({ ok: true });
  })
);

// ==========================================
// 5. PAGES BUILDER (site_pages)
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/pages',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin.from('site_pages').select('*').order('sort_order', { ascending: true });
      if (error) {
        handleRouteError(res, 'superAdmin:pages:list', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ pages: data || [] });
      return;
    }
    res.json({ pages: db.prepare('SELECT * FROM site_pages ORDER BY sort_order ASC').all() });
  })
);

superAdminCmsRouter.post(
  '/super-admin/pages',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      slug: z.string().min(2).max(60).regex(/^[a-z0-9-]+$/),
      titleAr: z.string().min(1).max(120),
      titleEn: z.string().min(1).max(120),
      descriptionAr: z.string().max(500).default(''),
      descriptionEn: z.string().max(500).default(''),
      isVisible: z.boolean().default(true),
      sortOrder: z.number().int().min(1).max(500).default(10),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error, 'INVALID_SLUG');
      return;
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('site_pages')
        .insert({
          id,
          slug: parsed.data.slug,
          title_ar: parsed.data.titleAr.trim(),
          title_en: parsed.data.titleEn.trim(),
          description_ar: parsed.data.descriptionAr.trim(),
          description_en: parsed.data.descriptionEn.trim(),
          is_system: false,
          is_visible: parsed.data.isVisible,
          sort_order: parsed.data.sortOrder,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:pages:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'page_created', 'site_page', id, { slug: parsed.data.slug });
      broadcastServerEvent('cms:updated', { type: 'pages' });
      res.status(201).json({ page: data });
      return;
    }
    db.prepare(`
      INSERT INTO site_pages (id, slug, title_ar, title_en, description_ar, description_en, is_system, is_visible, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      id,
      parsed.data.slug,
      parsed.data.titleAr.trim(),
      parsed.data.titleEn.trim(),
      parsed.data.descriptionAr.trim(),
      parsed.data.descriptionEn.trim(),
      parsed.data.isVisible ? 1 : 0,
      parsed.data.sortOrder,
      now,
      now
    );
    const page = db.prepare('SELECT * FROM site_pages WHERE id = ?').get(id);
    recordAuditLog(req.user!.id, 'page_created', 'site_page', id, { slug: parsed.data.slug });
    broadcastServerEvent('cms:updated', { type: 'pages' });
    res.status(201).json({ page });
  })
);

superAdminCmsRouter.put(
  '/super-admin/pages/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      titleAr: z.string().min(1).max(120),
      titleEn: z.string().min(1).max(120),
      descriptionAr: z.string().max(500).default(''),
      descriptionEn: z.string().max(500).default(''),
      isVisible: z.boolean(),
      sortOrder: z.number().int().min(1).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: prev } = await admin.from('site_pages').select('*').eq('id', req.params.id).maybeSingle();
      if (prev) await saveRevision('site_page', req.params.id, prev, req.user!.id);
      const { error } = await admin
        .from('site_pages')
        .update({
          title_ar: parsed.data.titleAr.trim(),
          title_en: parsed.data.titleEn.trim(),
          description_ar: parsed.data.descriptionAr.trim(),
          description_en: parsed.data.descriptionEn.trim(),
          is_visible: parsed.data.isVisible,
          sort_order: parsed.data.sortOrder,
          updated_at: now,
        })
        .eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:pages:update', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'page_updated', 'site_page', req.params.id);
      broadcastServerEvent('cms:updated', { type: 'pages' });
      res.json({ ok: true });
      return;
    }
    const prev = db.prepare('SELECT * FROM site_pages WHERE id = ?').get(req.params.id);
    if (prev) await saveRevision('site_page', req.params.id, prev, req.user!.id);
    db.prepare(`
      UPDATE site_pages SET title_ar = ?, title_en = ?, description_ar = ?, description_en = ?, is_visible = ?, sort_order = ?, updated_at = ? WHERE id = ?
    `).run(
      parsed.data.titleAr.trim(),
      parsed.data.titleEn.trim(),
      parsed.data.descriptionAr.trim(),
      parsed.data.descriptionEn.trim(),
      parsed.data.isVisible ? 1 : 0,
      parsed.data.sortOrder,
      now,
      req.params.id
    );
    recordAuditLog(req.user!.id, 'page_updated', 'site_page', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'pages' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.delete(
  '/super-admin/pages/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: page, error: findErr } = await admin.from('site_pages').select('*').eq('id', req.params.id).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'superAdmin:pages:deleteFind', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!page) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      if (page.is_system) {
        sendSmartError(res, 400, 'CONFLICT', {
          overrideAr: 'لا يمكن حذف صفحات النظام الأساسية، يمكنك إخفاؤها بدلاً من ذلك.',
          overrideEn: 'Core system pages cannot be deleted; you can hide them instead.',
        });
        return;
      }
      await saveRevision('site_page', req.params.id, page, req.user!.id);
      const { error: delErr } = await admin.from('site_pages').update({ deleted_at: now, updated_at: now }).eq('id', req.params.id);
      if (delErr) {
        handleRouteError(res, 'superAdmin:pages:delete', delErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'page_soft_deleted', 'site_page', req.params.id);
      broadcastServerEvent('cms:updated', { type: 'pages' });
      res.json({ ok: true });
      return;
    }
    const page = db.prepare('SELECT * FROM site_pages WHERE id = ?').get(req.params.id) as { is_system: number } | undefined;
    if (!page) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    if (page.is_system) {
      sendSmartError(res, 400, 'CONFLICT', {
        overrideAr: 'لا يمكن حذف صفحات النظام الأساسية، يمكنك إخفاؤها بدلاً من ذلك.',
        overrideEn: 'Core system pages cannot be deleted; you can hide them instead.',
      });
      return;
    }
    await saveRevision('site_page', req.params.id, page, req.user!.id);
    db.prepare('UPDATE site_pages SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, req.params.id);
    recordAuditLog(req.user!.id, 'page_soft_deleted', 'site_page', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'pages' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.post(
  '/super-admin/pages/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('site_pages').update({ deleted_at: null, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:pages:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE site_pages SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'page_restored', 'site_page', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'pages' });
    res.json({ ok: true });
  })
);

// ==========================================
// 6. WEBSITE SECTIONS BUILDER (site_sections)
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/sections',
  asyncHandler(async (req, res) => {
    const pageSlug = String(req.query.pageSlug || '').trim();
    const admin = getSupabaseAdmin();
    if (admin) {
      let q = admin.from('site_sections').select('*').order('sort_order', { ascending: true });
      if (pageSlug) q = q.eq('page_slug', pageSlug);
      const { data, error } = await q;
      if (error) {
        handleRouteError(res, 'superAdmin:sections:list', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ sections: data || [] });
      return;
    }
    const sections = pageSlug
      ? db.prepare('SELECT * FROM site_sections WHERE page_slug = ? ORDER BY sort_order ASC').all(pageSlug)
      : db.prepare('SELECT * FROM site_sections ORDER BY page_slug ASC, sort_order ASC').all();
    res.json({ sections });
  })
);

superAdminCmsRouter.post(
  '/super-admin/sections',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      pageSlug: z.string().min(1).max(60).default('home'),
      sectionKey: z.string().min(2).max(60).regex(/^[a-z0-9_-]+$/),
      sectionType: z.string().min(2).max(40).default('custom_text_image'),
      titleAr: z.string().max(200).default(''),
      titleEn: z.string().max(200).default(''),
      subtitleAr: z.string().max(500).default(''),
      subtitleEn: z.string().max(500).default(''),
      bodyAr: z.string().max(4000).default(''),
      bodyEn: z.string().max(4000).default(''),
      ctaLabelAr: z.string().max(80).default(''),
      ctaLabelEn: z.string().max(80).default(''),
      ctaHref: z.string().max(250).default(''),
      backgroundStyle: z.enum(['default', 'tinted', 'navy', 'card']).default('default'),
      layoutVariant: z.enum(['split', 'centered', 'grid', 'banner']).default('split'),
      imageUrl: z.string().max(1000).nullable().optional(),
      sortOrder: z.number().int().min(1).max(500).default(10),
      isVisible: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const id = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('site_sections')
        .insert({
          id,
          page_slug: d.pageSlug,
          section_key: d.sectionKey,
          section_type: d.sectionType,
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          subtitle_ar: d.subtitleAr.trim(),
          subtitle_en: d.subtitleEn.trim(),
          body_ar: d.bodyAr.trim(),
          body_en: d.bodyEn.trim(),
          cta_label_ar: d.ctaLabelAr.trim(),
          cta_label_en: d.ctaLabelEn.trim(),
          cta_href: d.ctaHref.trim(),
          background_style: d.backgroundStyle,
          layout_variant: d.layoutVariant,
          image_url: d.imageUrl || null,
          sort_order: d.sortOrder,
          is_visible: d.isVisible,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:sections:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'section_created', 'site_section', id, { key: d.sectionKey });
      broadcastServerEvent('cms:updated', { type: 'sections' });
      res.status(201).json({ section: data });
      return;
    }
    db.prepare(`
      INSERT INTO site_sections (
        id, page_slug, section_key, section_type, title_ar, title_en, subtitle_ar, subtitle_en,
        body_ar, body_en, cta_label_ar, cta_label_en, cta_href, background_style, layout_variant,
        image_url, sort_order, is_visible, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, d.pageSlug, d.sectionKey, d.sectionType, d.titleAr.trim(), d.titleEn.trim(),
      d.subtitleAr.trim(), d.subtitleEn.trim(), d.bodyAr.trim(), d.bodyEn.trim(),
      d.ctaLabelAr.trim(), d.ctaLabelEn.trim(), d.ctaHref.trim(), d.backgroundStyle, d.layoutVariant,
      d.imageUrl || null, d.sortOrder, d.isVisible ? 1 : 0, now, now
    );
    const section = db.prepare('SELECT * FROM site_sections WHERE id = ?').get(id);
    recordAuditLog(req.user!.id, 'section_created', 'site_section', id, { key: d.sectionKey });
    broadcastServerEvent('cms:updated', { type: 'sections' });
    res.status(201).json({ section });
  })
);

superAdminCmsRouter.put(
  '/super-admin/sections/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      titleAr: z.string().max(200),
      titleEn: z.string().max(200),
      subtitleAr: z.string().max(500).default(''),
      subtitleEn: z.string().max(500).default(''),
      bodyAr: z.string().max(4000).default(''),
      bodyEn: z.string().max(4000).default(''),
      ctaLabelAr: z.string().max(80).default(''),
      ctaLabelEn: z.string().max(80).default(''),
      ctaHref: z.string().max(250).default(''),
      backgroundStyle: z.enum(['default', 'tinted', 'navy', 'card']).default('default'),
      layoutVariant: z.enum(['split', 'centered', 'grid', 'banner']).default('split'),
      imageUrl: z.string().max(1000).nullable().optional(),
      sortOrder: z.number().int().min(1).max(500),
      isVisible: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: prev } = await admin.from('site_sections').select('*').eq('id', req.params.id).maybeSingle();
      if (prev) await saveRevision('site_section', req.params.id, prev, req.user!.id);
      const { error } = await admin
        .from('site_sections')
        .update({
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          subtitle_ar: d.subtitleAr.trim(),
          subtitle_en: d.subtitleEn.trim(),
          body_ar: d.bodyAr.trim(),
          body_en: d.bodyEn.trim(),
          cta_label_ar: d.ctaLabelAr.trim(),
          cta_label_en: d.ctaLabelEn.trim(),
          cta_href: d.ctaHref.trim(),
          background_style: d.backgroundStyle,
          layout_variant: d.layoutVariant,
          image_url: d.imageUrl ?? null,
          sort_order: d.sortOrder,
          is_visible: d.isVisible,
          updated_at: now,
        })
        .eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:sections:update', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'section_updated', 'site_section', req.params.id);
      broadcastServerEvent('cms:updated', { type: 'sections' });
      res.json({ ok: true });
      return;
    }
    const prev = db.prepare('SELECT * FROM site_sections WHERE id = ?').get(req.params.id);
    if (prev) await saveRevision('site_section', req.params.id, prev, req.user!.id);
    db.prepare(`
      UPDATE site_sections SET
        title_ar = ?, title_en = ?, subtitle_ar = ?, subtitle_en = ?,
        body_ar = ?, body_en = ?, cta_label_ar = ?, cta_label_en = ?, cta_href = ?,
        background_style = ?, layout_variant = ?, image_url = ?, sort_order = ?, is_visible = ?, updated_at = ?
      WHERE id = ?
    `).run(
      d.titleAr.trim(), d.titleEn.trim(), d.subtitleAr.trim(), d.subtitleEn.trim(),
      d.bodyAr.trim(), d.bodyEn.trim(), d.ctaLabelAr.trim(), d.ctaLabelEn.trim(), d.ctaHref.trim(),
      d.backgroundStyle, d.layoutVariant, d.imageUrl ?? null, d.sortOrder, d.isVisible ? 1 : 0, now, req.params.id
    );
    recordAuditLog(req.user!.id, 'section_updated', 'site_section', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'sections' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.post(
  '/super-admin/sections/reorder',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ orderedIds: z.array(z.string().min(1)).min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      for (let i = 0; i < parsed.data.orderedIds.length; i++) {
        const sid = parsed.data.orderedIds[i];
        if (!isUuid(sid)) continue;
        const { error } = await admin.from('site_sections').update({ sort_order: i + 1, updated_at: now }).eq('id', sid);
        if (error) {
          handleRouteError(res, 'superAdmin:sections:reorder', error, 'DB_WRITE_FAILED');
          return;
        }
      }
    } else {
      const tx = db.transaction(() => {
        const stmt = db.prepare('UPDATE site_sections SET sort_order = ?, updated_at = ? WHERE id = ?');
        parsed.data.orderedIds.forEach((id, idx) => stmt.run(idx + 1, now, id));
      });
      tx();
    }
    recordAuditLog(req.user!.id, 'sections_reordered', 'site_section', null, { count: parsed.data.orderedIds.length });
    broadcastServerEvent('cms:updated', { type: 'sections' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.delete(
  '/super-admin/sections/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: prev } = await admin.from('site_sections').select('*').eq('id', req.params.id).maybeSingle();
      if (prev) await saveRevision('site_section', req.params.id, prev, req.user!.id);
      const { error } = await admin.from('site_sections').update({ deleted_at: now, is_visible: false, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:sections:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      const prev = db.prepare('SELECT * FROM site_sections WHERE id = ?').get(req.params.id);
      if (prev) await saveRevision('site_section', req.params.id, prev, req.user!.id);
      db.prepare('UPDATE site_sections SET deleted_at = ?, is_visible = 0, updated_at = ? WHERE id = ?').run(now, now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'section_soft_deleted', 'site_section', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'sections' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.post(
  '/super-admin/sections/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('site_sections').update({ deleted_at: null, is_visible: true, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:sections:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE site_sections SET deleted_at = NULL, is_visible = 1, updated_at = ? WHERE id = ?').run(now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'section_restored', 'site_section', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'sections' });
    res.json({ ok: true });
  })
);

// ==========================================
// 7. GRANULAR CONTENT (site_content) & FAQ
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/content',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin.from('site_content').select('*').order('group_name', { ascending: true });
      if (error) {
        handleRouteError(res, 'superAdmin:content:list', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ items: data || [] });
      return;
    }
    res.json({ items: db.prepare('SELECT * FROM site_content ORDER BY group_name ASC, content_key ASC').all() });
  })
);

superAdminCmsRouter.put(
  '/super-admin/content/:key',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      groupName: z.string().min(1).max(60).default('general'),
      elementType: z.enum(['heading', 'paragraph', 'button', 'label', 'icon', 'image']).default('label'),
      valueAr: z.string().max(4000),
      valueEn: z.string().max(4000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const key = req.params.key.trim();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: prev } = await admin.from('site_content').select('*').eq('content_key', key).maybeSingle();
      if (prev) await saveRevision('site_content', key, prev, req.user!.id);
      const { error } = await admin.from('site_content').upsert(
        {
          content_key: key,
          group_name: parsed.data.groupName,
          element_type: parsed.data.elementType,
          value_ar: parsed.data.valueAr,
          value_en: parsed.data.valueEn,
          deleted_at: null,
          updated_at: now,
        },
        { onConflict: 'content_key' }
      );
      if (error) {
        handleRouteError(res, 'superAdmin:content:upsert', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'content_updated', 'site_content', key);
      broadcastServerEvent('cms:updated', { type: 'content' });
      res.json({ ok: true });
      return;
    }
    const prev = db.prepare('SELECT * FROM site_content WHERE content_key = ?').get(key);
    if (prev) await saveRevision('site_content', key, prev, req.user!.id);
    db.prepare(`
      INSERT INTO site_content (id, content_key, group_name, element_type, value_ar, value_en, deleted_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
      ON CONFLICT(content_key) DO UPDATE SET
        group_name = excluded.group_name,
        element_type = excluded.element_type,
        value_ar = excluded.value_ar,
        value_en = excluded.value_en,
        deleted_at = NULL,
        updated_at = excluded.updated_at
    `).run(randomUUID(), key, parsed.data.groupName, parsed.data.elementType, parsed.data.valueAr, parsed.data.valueEn, now);
    recordAuditLog(req.user!.id, 'content_updated', 'site_content', key);
    broadcastServerEvent('cms:updated', { type: 'content' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.delete(
  '/super-admin/content/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('site_content').update({ deleted_at: now, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:content:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE site_content SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'content_soft_deleted', 'site_content', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'content' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.post(
  '/super-admin/content/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('site_content').update({ deleted_at: null, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:content:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE site_content SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, req.params.id);
    }
    broadcastServerEvent('cms:updated', { type: 'content' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.put(
  '/super-admin/faq',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      items: z.array(
        z.object({
          id: z.string().min(1),
          qAr: z.string().min(1).max(300),
          aAr: z.string().min(1).max(2000),
          qEn: z.string().min(1).max(300),
          aEn: z.string().min(1).max(2000),
        })
      ),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const payload = { items: parsed.data.items };
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error } = await admin.from('site_content').upsert(
        {
          content_key: 'faq.items_json',
          group_name: 'faq',
          element_type: 'label',
          value_ar: JSON.stringify(payload),
          value_en: JSON.stringify(payload),
          updated_at: now,
        },
        { onConflict: 'content_key' }
      );
      if (error) {
        handleRouteError(res, 'superAdmin:faq:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare("UPDATE cms_pages SET status = 'published', draft_content_json = ?, published_content_json = ?, updated_at = ? WHERE slug = 'faq'").run(
        JSON.stringify(payload),
        JSON.stringify(payload),
        now
      );
    }
    recordAuditLog(req.user!.id, 'faq_updated', 'faq', 'faq', { count: parsed.data.items.length });
    broadcastServerEvent('cms:updated', { type: 'faq' });
    res.json({ ok: true });
  })
);

// ==========================================
// 8. NAVIGATION ITEMS CRUD
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/navigation',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin.from('navigation_items').select('*').order('sort_order', { ascending: true });
      if (error) {
        handleRouteError(res, 'superAdmin:navigation:list', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ items: data || [] });
      return;
    }
    res.json({ items: db.prepare('SELECT * FROM navigation_items ORDER BY location ASC, sort_order ASC').all() });
  })
);

superAdminCmsRouter.post(
  '/super-admin/navigation',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      location: z.enum(['header', 'footer_platform', 'footer_support']).default('header'),
      labelAr: z.string().min(1).max(80),
      labelEn: z.string().min(1).max(80),
      href: z.string().min(1).max(300),
      iconName: z.string().max(40).default(''),
      sortOrder: z.number().int().min(1).max(200).default(10),
      isVisible: z.boolean().default(true),
      openInNewTab: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const d = parsed.data;
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('navigation_items')
        .insert({
          id,
          location: d.location,
          label_ar: d.labelAr.trim(),
          label_en: d.labelEn.trim(),
          href: d.href.trim(),
          icon_name: d.iconName.trim(),
          sort_order: d.sortOrder,
          is_visible: d.isVisible,
          open_in_new_tab: d.openInNewTab,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:navigation:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'nav_item_created', 'navigation_item', id);
      broadcastServerEvent('cms:updated', { type: 'navigation' });
      res.status(201).json({ item: data });
      return;
    }
    db.prepare(`
      INSERT INTO navigation_items (id, location, label_ar, label_en, href, icon_name, sort_order, is_visible, open_in_new_tab, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, d.location, d.labelAr.trim(), d.labelEn.trim(), d.href.trim(), d.iconName.trim(), d.sortOrder, d.isVisible ? 1 : 0, d.openInNewTab ? 1 : 0, now, now);
    const item = db.prepare('SELECT * FROM navigation_items WHERE id = ?').get(id);
    recordAuditLog(req.user!.id, 'nav_item_created', 'navigation_item', id);
    broadcastServerEvent('cms:updated', { type: 'navigation' });
    res.status(201).json({ item });
  })
);

superAdminCmsRouter.put(
  '/super-admin/navigation/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      location: z.enum(['header', 'footer_platform', 'footer_support']),
      labelAr: z.string().min(1).max(80),
      labelEn: z.string().min(1).max(80),
      href: z.string().min(1).max(300),
      iconName: z.string().max(40).default(''),
      sortOrder: z.number().int().min(1).max(200),
      isVisible: z.boolean(),
      openInNewTab: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin
        .from('navigation_items')
        .update({
          location: d.location,
          label_ar: d.labelAr.trim(),
          label_en: d.labelEn.trim(),
          href: d.href.trim(),
          icon_name: d.iconName.trim(),
          sort_order: d.sortOrder,
          is_visible: d.isVisible,
          open_in_new_tab: d.openInNewTab,
          updated_at: now,
        })
        .eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:navigation:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare(`
        UPDATE navigation_items SET location = ?, label_ar = ?, label_en = ?, href = ?, icon_name = ?, sort_order = ?, is_visible = ?, open_in_new_tab = ?, updated_at = ? WHERE id = ?
      `).run(d.location, d.labelAr.trim(), d.labelEn.trim(), d.href.trim(), d.iconName.trim(), d.sortOrder, d.isVisible ? 1 : 0, d.openInNewTab ? 1 : 0, now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'nav_item_updated', 'navigation_item', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'navigation' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.delete(
  '/super-admin/navigation/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('navigation_items').update({ deleted_at: now, is_visible: false, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:navigation:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE navigation_items SET deleted_at = ?, is_visible = 0, updated_at = ? WHERE id = ?').run(now, now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'nav_item_soft_deleted', 'navigation_item', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'navigation' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.post(
  '/super-admin/navigation/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('navigation_items').update({ deleted_at: null, is_visible: true, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:navigation:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE navigation_items SET deleted_at = NULL, is_visible = 1, updated_at = ? WHERE id = ?').run(now, req.params.id);
    }
    broadcastServerEvent('cms:updated', { type: 'navigation' });
    res.json({ ok: true });
  })
);

// ==========================================
// 9. ANNOUNCEMENTS & BANNERS CRUD
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/announcements',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin.from('announcements').select('*').order('created_at', { ascending: false });
      if (error) {
        handleRouteError(res, 'superAdmin:announcements:list', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ announcements: data || [] });
      return;
    }
    res.json({ announcements: db.prepare('SELECT * FROM announcements ORDER BY created_at DESC').all() });
  })
);

superAdminCmsRouter.post(
  '/super-admin/announcements',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      titleAr: z.string().min(1).max(200),
      titleEn: z.string().min(1).max(200),
      bodyAr: z.string().max(600).default(''),
      bodyEn: z.string().max(600).default(''),
      linkUrl: z.string().max(300).default(''),
      linkLabelAr: z.string().max(80).default(''),
      linkLabelEn: z.string().max(80).default(''),
      variant: z.enum(['info', 'brand', 'warning']).default('brand'),
      isActive: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const d = parsed.data;
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('announcements')
        .insert({
          id,
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          body_ar: d.bodyAr.trim(),
          body_en: d.bodyEn.trim(),
          link_url: d.linkUrl.trim(),
          link_label_ar: d.linkLabelAr.trim(),
          link_label_en: d.linkLabelEn.trim(),
          variant: d.variant,
          is_active: d.isActive,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:announcements:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'announcement_created', 'announcement', id);
      broadcastServerEvent('cms:updated', { type: 'announcements' });
      res.status(201).json({ announcement: data });
      return;
    }
    db.prepare(`
      INSERT INTO announcements (id, title_ar, title_en, body_ar, body_en, link_url, link_label_ar, link_label_en, variant, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, d.titleAr.trim(), d.titleEn.trim(), d.bodyAr.trim(), d.bodyEn.trim(), d.linkUrl.trim(), d.linkLabelAr.trim(), d.linkLabelEn.trim(), d.variant, d.isActive ? 1 : 0, now, now);
    const announcement = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
    recordAuditLog(req.user!.id, 'announcement_created', 'announcement', id);
    broadcastServerEvent('cms:updated', { type: 'announcements' });
    res.status(201).json({ announcement });
  })
);

superAdminCmsRouter.put(
  '/super-admin/announcements/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      titleAr: z.string().min(1).max(200),
      titleEn: z.string().min(1).max(200),
      bodyAr: z.string().max(600).default(''),
      bodyEn: z.string().max(600).default(''),
      linkUrl: z.string().max(300).default(''),
      linkLabelAr: z.string().max(80).default(''),
      linkLabelEn: z.string().max(80).default(''),
      variant: z.enum(['info', 'brand', 'warning']),
      isActive: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin
        .from('announcements')
        .update({
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          body_ar: d.bodyAr.trim(),
          body_en: d.bodyEn.trim(),
          link_url: d.linkUrl.trim(),
          link_label_ar: d.linkLabelAr.trim(),
          link_label_en: d.linkLabelEn.trim(),
          variant: d.variant,
          is_active: d.isActive,
          updated_at: now,
        })
        .eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:announcements:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare(`
        UPDATE announcements SET title_ar = ?, title_en = ?, body_ar = ?, body_en = ?, link_url = ?, link_label_ar = ?, link_label_en = ?, variant = ?, is_active = ?, updated_at = ? WHERE id = ?
      `).run(d.titleAr.trim(), d.titleEn.trim(), d.bodyAr.trim(), d.bodyEn.trim(), d.linkUrl.trim(), d.linkLabelAr.trim(), d.linkLabelEn.trim(), d.variant, d.isActive ? 1 : 0, now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'announcement_updated', 'announcement', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'announcements' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.delete(
  '/super-admin/announcements/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('announcements').update({ deleted_at: now, is_active: false, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:announcements:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE announcements SET deleted_at = ?, is_active = 0, updated_at = ? WHERE id = ?').run(now, now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'announcement_soft_deleted', 'announcement', req.params.id);
    broadcastServerEvent('cms:updated', { type: 'announcements' });
    res.json({ ok: true });
  })
);

superAdminCmsRouter.post(
  '/super-admin/announcements/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('announcements').update({ deleted_at: null, is_active: true, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:announcements:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE announcements SET deleted_at = NULL, is_active = 1, updated_at = ? WHERE id = ?').run(now, req.params.id);
    }
    broadcastServerEvent('cms:updated', { type: 'announcements' });
    res.json({ ok: true });
  })
);

// ==========================================
// 10. REVISIONS & ROLLBACK
// ==========================================
superAdminCmsRouter.get(
  '/super-admin/revisions',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('content_revisions')
        .select('id, entity_type, entity_id, snapshot_json, edited_by, created_at, profiles:edited_by(full_name)')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) {
        handleRouteError(res, 'superAdmin:revisions:list', error, 'DB_READ_FAILED');
        return;
      }
      const revisions = (data || []).map((r: Record<string, unknown>) => ({
        ...r,
        editor_name: (r.profiles as { full_name?: string } | null)?.full_name || null,
      }));
      res.json({ revisions });
      return;
    }
    const revisions = db
      .prepare(
        `SELECT r.*, u.full_name as editor_name
         FROM content_revisions r LEFT JOIN users u ON u.id = r.edited_by
         ORDER BY r.created_at DESC LIMIT 50`
      )
      .all();
    res.json({ revisions });
  })
);

superAdminCmsRouter.post(
  '/super-admin/revisions/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const revId = req.params.id;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(revId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: rev, error: findErr } = await admin.from('content_revisions').select('*').eq('id', revId).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'superAdmin:revisions:find', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!rev) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const rawSnap = { ...(rev.snapshot_json as Record<string, unknown>) };
      delete rawSnap.profiles;
      delete rawSnap.categories;
      let restoreError: unknown = null;
      if (rev.entity_type === 'site_settings') {
        restoreError = (await admin.from('site_settings').upsert({ ...rawSnap, id: 'default', updated_at: now })).error;
      } else if (rev.entity_type === 'site_section') {
        restoreError = (await admin.from('site_sections').upsert({ ...rawSnap, deleted_at: null, updated_at: now })).error;
      } else if (rev.entity_type === 'site_page') {
        restoreError = (await admin.from('site_pages').upsert({ ...rawSnap, deleted_at: null, updated_at: now })).error;
      } else if (rev.entity_type === 'site_content') {
        restoreError = (await admin.from('site_content').upsert({ ...rawSnap, deleted_at: null, updated_at: now }, { onConflict: 'content_key' })).error;
      } else if (rev.entity_type === 'course') {
        restoreError = (await admin.from('courses').upsert({ ...rawSnap, deleted_at: null, updated_at: now })).error;
      }
      if (restoreError) {
        handleRouteError(res, 'superAdmin:revisions:restore', restoreError, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'revision_restored', rev.entity_type, rev.entity_id, { revisionId: revId });
      broadcastServerEvent('cms:updated', { type: 'revision_restore' });
      res.json({ ok: true });
      return;
    }

    const rev = db.prepare('SELECT * FROM content_revisions WHERE id = ?').get(revId) as
      | { entity_type: string; entity_id: string; snapshot_json: string }
      | undefined;
    if (!rev) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    const snap = JSON.parse(rev.snapshot_json) as Record<string, unknown>;
    if (rev.entity_type === 'site_settings') {
      db.prepare(`
        UPDATE site_settings SET
          site_name = ?, site_description_ar = ?, site_description_en = ?, slogan_ar = ?, slogan_en = ?,
          logo_url = ?, logo_width = ?, logo_height = ?, favicon_url = ?,
          primary_color = ?, secondary_color = ?, accent_color = ?, navy_color = ?,
          default_theme = ?, font_ar = ?, font_en = ?, footer_text_ar = ?, footer_text_en = ?,
          copyright_ar = ?, copyright_en = ?, updated_at = ?
        WHERE id = 'default'
      `).run(
        snap.site_name, snap.site_description_ar, snap.site_description_en, snap.slogan_ar, snap.slogan_en,
        snap.logo_url, snap.logo_width, snap.logo_height, snap.favicon_url,
        snap.primary_color, snap.secondary_color, snap.accent_color, snap.navy_color,
        snap.default_theme, snap.font_ar, snap.font_en, snap.footer_text_ar, snap.footer_text_en,
        snap.copyright_ar, snap.copyright_en, now
      );
    } else if (rev.entity_type === 'site_section') {
      db.prepare(`
        UPDATE site_sections SET
          title_ar = ?, title_en = ?, subtitle_ar = ?, subtitle_en = ?, body_ar = ?, body_en = ?,
          cta_label_ar = ?, cta_label_en = ?, cta_href = ?, background_style = ?, layout_variant = ?,
          image_url = ?, sort_order = ?, is_visible = ?, deleted_at = NULL, updated_at = ?
        WHERE id = ?
      `).run(
        snap.title_ar, snap.title_en, snap.subtitle_ar, snap.subtitle_en, snap.body_ar, snap.body_en,
        snap.cta_label_ar, snap.cta_label_en, snap.cta_href, snap.background_style, snap.layout_variant,
        snap.image_url, snap.sort_order, snap.is_visible, now, rev.entity_id
      );
    } else if (rev.entity_type === 'site_page') {
      db.prepare(`
        UPDATE site_pages SET title_ar = ?, title_en = ?, description_ar = ?, description_en = ?, is_visible = ?, sort_order = ?, deleted_at = NULL, updated_at = ? WHERE id = ?
      `).run(snap.title_ar, snap.title_en, snap.description_ar, snap.description_en, snap.is_visible, snap.sort_order, now, rev.entity_id);
    } else if (rev.entity_type === 'site_content') {
      db.prepare('UPDATE site_content SET value_ar = ?, value_en = ?, deleted_at = NULL, updated_at = ? WHERE content_key = ?').run(
        snap.value_ar, snap.value_en, now, rev.entity_id
      );
    } else if (rev.entity_type === 'course') {
      db.prepare(`
        UPDATE courses SET title_ar = ?, title_en = ?, description_ar = ?, description_en = ?, category_id = ?, difficulty = ?, language = ?, price_egp = ?, thumbnail_url = ?, status = ?, is_published = ?, deleted_at = NULL, updated_at = ? WHERE id = ?
      `).run(
        snap.title_ar, snap.title_en, snap.description_ar, snap.description_en, snap.category_id, snap.difficulty,
        snap.language, snap.price_egp, snap.thumbnail_url, snap.status, snap.is_published, now, rev.entity_id
      );
    }
    recordAuditLog(req.user!.id, 'revision_restored', rev.entity_type, rev.entity_id, { revisionId: revId });
    broadcastServerEvent('cms:updated', { type: 'revision_restore' });
    res.json({ ok: true });
  })
);
