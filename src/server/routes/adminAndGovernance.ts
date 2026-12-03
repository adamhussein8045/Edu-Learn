import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db';
import { getSupabaseAdmin, isSupabaseServerEnabled } from '../supabase';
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
import { getActiveModerationConfig, invalidateModerationCache, sanitizeUserContent } from '../moderation';
import { handleRouteError, logServerError, sendSmartError, sendZodValidationError } from '../errorHandler';
import { isUuid } from '../../shared/authHelpers';

export const governanceRouter = Router();

// ==========================================
// NOTIFICATIONS & CONTACT / SUPPORT
// ==========================================
governanceRouter.get(
  '/notifications',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('notifications')
        .select('*')
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false })
        .limit(40);
      res.json({ notifications: data || [] });
      return;
    }
    const notifications = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(req.user!.id);
    res.json({ notifications });
  })
);

governanceRouter.post(
  '/notifications/mark-read',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error } = await admin.from('notifications').update({ is_read: true }).eq('user_id', req.user!.id);
      if (error) {
        handleRouteError(res, 'notifications:markRead', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
    }
    res.json({ ok: true });
  })
);

governanceRouter.post(
  '/contact',
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().min(2).max(100),
      email: z.string().email(),
      subject: z.string().min(3).max(150),
      message: z.string().min(10).max(3000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const cleanName = (await sanitizeUserContent(parsed.data.name.trim())).cleanedText;
    const cleanSubject = (await sanitizeUserContent(parsed.data.subject.trim())).cleanedText;
    const cleanMessage = (await sanitizeUserContent(parsed.data.message.trim())).cleanedText;
    const id = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error } = await admin.from('support_tickets').insert({
        id,
        user_id: null,
        name: cleanName,
        email: parsed.data.email.trim(),
        subject: cleanSubject,
        message: cleanMessage,
        status: 'open',
        created_at: now,
      });
      if (error) {
        handleRouteError(res, 'contact:submit', error, 'DB_WRITE_FAILED');
        return;
      }
      broadcastServerEvent('admin:refresh', { type: 'ticket_created' }, ['admin', 'super_admin']);
      res.status(201).json({ ticketId: id });
      return;
    }
    db.prepare(
      "INSERT INTO support_tickets (id, user_id, name, email, subject, message, status, created_at) VALUES (?, NULL, ?, ?, ?, ?, 'open', ?)"
    ).run(id, cleanName, parsed.data.email.trim(), cleanSubject, cleanMessage, now);
    broadcastServerEvent('admin:refresh', { type: 'ticket_created' }, ['admin', 'super_admin']);
    res.status(201).json({ ticketId: id });
  })
);

// ==========================================
// PUBLIC CMS CONFIG, PAGES, SECTIONS, NAVIGATION & REAL COUNTS
// ==========================================
governanceRouter.get(
  '/cms/public',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const [
        settingsRes,
        pagesRes,
        sectionsRes,
        contentRes,
        navRes,
        annRes,
        coursesCountRes,
        teachersCountRes,
        projectsCountRes,
        studentsCountRes,
      ] = await Promise.all([
        admin.from('site_settings').select('*').eq('id', 'default').maybeSingle(),
        admin.from('site_pages').select('*').is('deleted_at', null).eq('is_visible', true).order('sort_order', { ascending: true }),
        admin.from('site_sections').select('*').is('deleted_at', null).eq('is_visible', true).order('sort_order', { ascending: true }),
        admin.from('site_content').select('*').is('deleted_at', null),
        admin.from('navigation_items').select('*').is('deleted_at', null).eq('is_visible', true).order('sort_order', { ascending: true }),
        admin.from('announcements').select('*').is('deleted_at', null).eq('is_active', true).order('created_at', { ascending: false }),
        admin.from('courses').select('id', { count: 'exact', head: true }).eq('status', 'approved').is('deleted_at', null),
        admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'teacher').eq('teacher_status', 'approved').is('deleted_at', null),
        admin.from('projects').select('id', { count: 'exact', head: true }).eq('visibility', 'public'),
        admin.from('profiles').select('id', { count: 'exact', head: true }).is('deleted_at', null),
      ]);

      const contentMap: Record<string, { valueAr: string; valueEn: string }> = {};
      let faqItems: Array<{ id: string; qAr: string; aAr: string; qEn: string; aEn: string }> = [];
      for (const item of contentRes.data || []) {
        if (item.content_key === 'faq.items_json') {
          try {
            const parsed = JSON.parse(item.value_en || item.value_ar || '{}') as { items?: typeof faqItems };
            if (Array.isArray(parsed.items)) faqItems = parsed.items;
          } catch {
            // ignore
          }
        } else {
          contentMap[item.content_key] = { valueAr: item.value_ar, valueEn: item.value_en };
        }
      }

      const s = settingsRes.data;
      res.json({
        supabaseConnected: true,
        siteSettings: s,
        sitePages: pagesRes.data || [],
        siteSections: sectionsRes.data || [],
        siteContent: contentMap,
        navigationItems: navRes.data || [],
        announcements: annRes.data || [],
        faqItems,
        cms: {
          site_config: s
            ? {
                platformName: s.site_name,
                sloganAr: s.slogan_ar,
                sloganEn: s.slogan_en,
                heroTitleAr: (sectionsRes.data || []).find((sec: { section_key: string }) => sec.section_key === 'hero')?.title_ar || s.site_name,
                heroTitleEn: (sectionsRes.data || []).find((sec: { section_key: string }) => sec.section_key === 'hero')?.title_en || s.site_name,
                heroSubtitleAr: (sectionsRes.data || []).find((sec: { section_key: string }) => sec.section_key === 'hero')?.subtitle_ar || s.site_description_ar,
                heroSubtitleEn: (sectionsRes.data || []).find((sec: { section_key: string }) => sec.section_key === 'hero')?.subtitle_en || s.site_description_en,
              }
            : {},
          faq: { items: faqItems },
        },
        realPlatformCounts: {
          approvedCoursesCount: coursesCountRes.count || 0,
          approvedTeachersCount: teachersCountRes.count || 0,
          publicProjectsCount: projectsCountRes.count || 0,
          registeredUsersCount: studentsCountRes.count || 0,
        },
      });
      return;
    }

    // Local SQLite Fallback Mode
    const pages = db.prepare('SELECT slug, published_content_json FROM cms_pages').all() as Array<{
      slug: string;
      published_content_json: string;
    }>;
    const legacyCms: Record<string, unknown> = {};
    for (const p of pages) {
      legacyCms[p.slug] = JSON.parse(p.published_content_json);
    }

    const siteSettings = db.prepare("SELECT * FROM site_settings WHERE id = 'default'").get() as Record<string, unknown> | undefined;
    const sitePages = db.prepare('SELECT * FROM site_pages WHERE deleted_at IS NULL AND is_visible = 1 ORDER BY sort_order ASC').all();
    const siteSections = db
      .prepare('SELECT * FROM site_sections WHERE deleted_at IS NULL AND is_visible = 1 ORDER BY sort_order ASC')
      .all() as Array<Record<string, unknown>>;
    const contentRows = db
      .prepare('SELECT content_key, value_ar, value_en FROM site_content WHERE deleted_at IS NULL')
      .all() as Array<{ content_key: string; value_ar: string; value_en: string }>;
    const siteContent: Record<string, { valueAr: string; valueEn: string }> = {};
    for (const row of contentRows) {
      siteContent[row.content_key] = { valueAr: row.value_ar, valueEn: row.value_en };
    }
    const navigationItems = db
      .prepare('SELECT * FROM navigation_items WHERE deleted_at IS NULL AND is_visible = 1 ORDER BY sort_order ASC')
      .all();
    const announcements = db
      .prepare('SELECT * FROM announcements WHERE deleted_at IS NULL AND is_active = 1 ORDER BY created_at DESC')
      .all();

    const approvedCoursesCount = (
      db.prepare("SELECT COUNT(*) as c FROM courses WHERE status = 'approved' AND deleted_at IS NULL").get() as { c: number }
    ).c;
    const approvedTeachersCount = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'teacher' AND teacher_status = 'approved' AND deleted_at IS NULL").get() as { c: number }
    ).c;
    const publicProjectsCount = (
      db.prepare("SELECT COUNT(*) as c FROM projects WHERE visibility = 'public'").get() as { c: number }
    ).c;
    const registeredUsersCount = (
      db.prepare('SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL').get() as { c: number }
    ).c;

    const faqObj = legacyCms.faq as { items?: Array<{ id: string; qAr: string; aAr: string; qEn: string; aEn: string }> } | undefined;

    res.json({
      supabaseConnected: isSupabaseServerEnabled(),
      siteSettings,
      sitePages,
      siteSections,
      siteContent,
      navigationItems,
      announcements,
      faqItems: faqObj?.items || [],
      cms: legacyCms,
      realPlatformCounts: {
        approvedCoursesCount,
        approvedTeachersCount,
        publicProjectsCount,
        registeredUsersCount,
      },
    });
  })
);

// ==========================================
// PARENT DASHBOARD (LINKED CHILDREN ONLY)
// ==========================================
governanceRouter.get(
  '/parent/children',
  requireAuth,
  requireRoles('parent', 'admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: links, error } = await admin
        .from('parent_child_relationships')
        .select('child_id, guardian_consent_verified, profiles:child_id(id, full_name, email, account_type_label, xp_total, created_at, deleted_at)')
        .eq('parent_id', req.user!.id);
      if (error) {
        handleRouteError(res, 'parent:children:list', error, 'DB_READ_FAILED');
        return;
      }
      const children = [];
      for (const link of links || []) {
        const child = (Array.isArray(link.profiles) ? link.profiles[0] : link.profiles) as Record<string, unknown> | null;
        if (!child || child.deleted_at) continue;
        const childId = String(child.id);
        const [enrRes, progRes] = await Promise.all([
          admin.from('enrollments').select('id', { count: 'exact', head: true }).eq('student_id', childId),
          admin.from('lesson_progress').select('lesson_id', { count: 'exact', head: true }).eq('student_id', childId),
        ]);
        children.push({
          id: childId,
          full_name: child.full_name,
          email: child.email,
          account_type_label: child.account_type_label,
          xp_total: child.xp_total || 0,
          created_at: child.created_at,
          guardian_consent_verified: link.guardian_consent_verified ? 1 : 0,
          enrolled_count: enrRes.count || 0,
          completed_lessons_count: progRes.count || 0,
        });
      }
      res.json({ children });
      return;
    }

    const children = db
      .prepare(
        `SELECT u.id, u.full_name, u.email, u.account_type_label, u.xp_total, u.created_at,
                pcl.guardian_consent_verified,
                (SELECT COUNT(*) FROM enrollments e WHERE e.student_id = u.id) as enrolled_count,
                (SELECT COUNT(*) FROM lesson_progress lp WHERE lp.student_id = u.id) as completed_lessons_count
         FROM parent_child_links pcl
         JOIN users u ON u.id = pcl.child_id
         WHERE pcl.parent_id = ?`
      )
      .all(req.user!.id);
    res.json({ children });
  })
);

governanceRouter.post(
  '/parent/link-child',
  requireAuth,
  requireRoles('parent'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      childEmail: z.string().email(),
      consentConfirmed: z.literal(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const emailLower = parsed.data.childEmail.trim().toLowerCase();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: child, error: findErr } = await admin
        .from('profiles')
        .select('id, role')
        .eq('email', emailLower)
        .eq('role', 'student')
        .is('deleted_at', null)
        .maybeSingle();
      if (findErr) {
        handleRouteError(res, 'parent:linkChild:find', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!child) {
        sendSmartError(res, 404, 'NOT_FOUND', {
          overrideAr: 'لم يتم العثور على حساب طالب مسجّل بهذا البريد الإلكتروني.',
          overrideEn: 'No student account was found with that email address.',
        });
        return;
      }
      const { error: insErr } = await admin.from('parent_child_relationships').upsert(
        {
          id: randomUUID(),
          parent_id: req.user!.id,
          child_id: child.id,
          guardian_consent_verified: true,
          created_at: now,
        },
        { onConflict: 'parent_id,child_id' }
      );
      if (insErr) {
        handleRouteError(res, 'parent:linkChild:upsert', insErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'parent_linked_child', 'user', child.id);
      res.status(201).json({ ok: true });
      return;
    }

    const child = db
      .prepare("SELECT id, role FROM users WHERE email = ? AND role = 'student' AND deleted_at IS NULL")
      .get(emailLower) as { id: string; role: string } | undefined;
    if (!child) {
      sendSmartError(res, 404, 'NOT_FOUND', {
        overrideAr: 'لم يتم العثور على حساب طالب مسجّل بهذا البريد الإلكتروني.',
        overrideEn: 'No student account was found with that email address.',
      });
      return;
    }
    db.prepare(
      'INSERT OR IGNORE INTO parent_child_links (id, parent_id, child_id, guardian_consent_verified, created_at) VALUES (?, ?, ?, 1, ?)'
    ).run(randomUUID(), req.user!.id, child.id, now);

    recordAuditLog(req.user!.id, 'parent_linked_child', 'user', child.id);
    res.status(201).json({ ok: true });
  })
);

// ==========================================
// TEACHING ASSISTANT ASSIGNED PERMISSIONS
// ==========================================
governanceRouter.get(
  '/ta/my-permissions',
  requireAuth,
  requireRoles('teaching_assistant', 'admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: perms, error } = await admin
        .from('role_permissions')
        .select('*')
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (error) {
        handleRouteError(res, 'ta:myPermissions', error, 'DB_READ_FAILED');
        return;
      }
      res.json({
        permissions: perms
          ? {
              manage_lessons: perms.manage_lessons ? 1 : 0,
              grade_assignments: perms.grade_assignments ? 1 : 0,
              moderate_comments: perms.moderate_comments ? 1 : 0,
              manage_live_attendance: perms.manage_live_attendance ? 1 : 0,
            }
          : { manage_lessons: 0, grade_assignments: 0, moderate_comments: 0, manage_live_attendance: 0 },
      });
      return;
    }
    const perms = db.prepare('SELECT * FROM ta_permissions WHERE user_id = ?').get(req.user!.id) || {
      manage_lessons: 0,
      grade_assignments: 0,
      moderate_comments: 0,
      manage_live_attendance: 0,
    };
    res.json({ permissions: perms });
  })
);

// ==========================================
// ADMIN DASHBOARD ROUTES
// ==========================================
governanceRouter.get(
  '/admin/overview',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const [usersRes, pendingTeachersRes, coursesRes, categoriesRes, reportsRes, ticketsRes, dictRes, taPermsRes] = await Promise.all([
        admin
          .from('profiles')
          .select('id, email, full_name, role, account_type_label, teacher_status, account_status, xp_total, is_online, last_seen_at, last_sign_in_at, created_at')
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        admin
          .from('profiles')
          .select('id, email, full_name, bio, created_at')
          .eq('role', 'teacher')
          .eq('teacher_status', 'pending')
          .is('deleted_at', null),
        admin
          .from('courses')
          .select('*, profiles:teacher_id(full_name)')
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        admin.from('categories').select('*').is('deleted_at', null).order('sort_order', { ascending: true }),
        admin.from('moderation_reports').select('*, profiles:reporter_id(full_name)').order('created_at', { ascending: false }),
        admin.from('support_tickets').select('*').order('created_at', { ascending: false }),
        admin.from('moderation_dictionary').select('*').order('created_at', { ascending: false }),
        admin.from('role_permissions').select('*'),
      ]);

      const firstErr = usersRes.error || coursesRes.error || categoriesRes.error || reportsRes.error || ticketsRes.error;
      if (firstErr) {
        handleRouteError(res, 'admin:overview', firstErr, 'DB_READ_FAILED');
        return;
      }

      const taPermByUser = new Map<string, Record<string, unknown>>();
      for (const p of taPermsRes.data || []) {
        taPermByUser.set(String(p.user_id), p as Record<string, unknown>);
      }
      const taAccounts = (usersRes.data || [])
        .filter((u: Record<string, unknown>) => u.role === 'teaching_assistant')
        .map((u: Record<string, unknown>) => {
          const tp = taPermByUser.get(String(u.id));
          return {
            id: u.id,
            full_name: u.full_name,
            email: u.email,
            manage_lessons: tp?.manage_lessons ? 1 : 0,
            grade_assignments: tp?.grade_assignments ? 1 : 0,
            moderate_comments: tp?.moderate_comments ? 1 : 0,
            manage_live_attendance: tp?.manage_live_attendance ? 1 : 0,
          };
        });

      res.json({
        users: usersRes.data || [],
        pendingTeachers: pendingTeachersRes.data || [],
        courses: (coursesRes.data || []).map((c: Record<string, unknown>) => ({
          ...c,
          teacher_name: (c.profiles as { full_name?: string } | null)?.full_name || 'Instructor',
        })),
        categories: categoriesRes.data || [],
        reports: (reportsRes.data || []).map((r: Record<string, unknown>) => ({
          ...r,
          reporter_name: (r.profiles as { full_name?: string } | null)?.full_name || 'User',
        })),
        tickets: ticketsRes.data || [],
        dictionary: dictRes.data || [],
        taAccounts,
      });
      return;
    }

    const users = db
      .prepare(
        'SELECT id, email, full_name, role, account_type_label, teacher_status, account_status, xp_total, is_online, last_seen_at, last_sign_in_at, created_at FROM users WHERE deleted_at IS NULL ORDER BY created_at DESC'
      )
      .all();
    const pendingTeachers = db
      .prepare("SELECT id, email, full_name, bio, created_at FROM users WHERE role = 'teacher' AND teacher_status = 'pending' AND deleted_at IS NULL")
      .all();
    const courses = db
      .prepare(
        `SELECT c.*, u.full_name as teacher_name
         FROM courses c LEFT JOIN users u ON u.id = c.teacher_id
         WHERE c.deleted_at IS NULL
         ORDER BY c.created_at DESC`
      )
      .all();
    const categories = db.prepare('SELECT * FROM categories WHERE deleted_at IS NULL ORDER BY sort_order ASC, name_en ASC').all();
    const reports = db
      .prepare(
        `SELECT r.*, u.full_name as reporter_name
         FROM moderation_reports r
         LEFT JOIN users u ON u.id = r.reporter_id
         ORDER BY r.created_at DESC`
      )
      .all();
    const tickets = db.prepare('SELECT * FROM support_tickets ORDER BY created_at DESC').all();
    const dictionary = db.prepare('SELECT * FROM moderation_dictionary ORDER BY created_at DESC').all();
    const taAccounts = db
      .prepare(
        `SELECT u.id, u.full_name, u.email, tp.manage_lessons, tp.grade_assignments, tp.moderate_comments, tp.manage_live_attendance
         FROM users u LEFT JOIN ta_permissions tp ON tp.user_id = u.id
         WHERE u.role = 'teaching_assistant' AND u.deleted_at IS NULL`
      )
      .all();

    res.json({
      users,
      pendingTeachers,
      courses,
      categories,
      reports,
      tickets,
      dictionary,
      taAccounts,
    });
  })
);

governanceRouter.post(
  '/admin/teachers/:id/decision',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ status: z.enum(['approved', 'rejected']) });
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
      const { error } = await admin
        .from('profiles')
        .update({ teacher_status: parsed.data.status, updated_at: now })
        .eq('id', req.params.id)
        .eq('role', 'teacher');
      if (error) {
        handleRouteError(res, 'admin:teachers:decision', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE users SET teacher_status = ?, updated_at = ? WHERE id = ? AND role = ?').run(
        parsed.data.status,
        now,
        req.params.id,
        'teacher'
      );
    }
    createNotification(
      req.params.id,
      parsed.data.status === 'approved' ? 'تمت الموافقة على حساب المعلم' : 'تحديث حالة حساب المعلم',
      parsed.data.status === 'approved' ? 'Teacher Account Approved' : 'Teacher Application Update',
      parsed.data.status === 'approved' ? 'يمكنك الآن إنشاء ونشر الدورات للمراجعة' : 'يرجى مراجعة الإدارة بخصوص طلب التدريس',
      parsed.data.status === 'approved' ? 'You can now create and submit courses for review' : 'Please contact administration regarding your teacher review'
    );
    recordAuditLog(req.user!.id, `teacher_${parsed.data.status}`, 'user', req.params.id);
    broadcastServerEvent('admin:refresh', { type: 'teacher_decision' }, ['admin', 'super_admin']);
    res.json({ ok: true });
  })
);

governanceRouter.post(
  '/admin/courses/:id/decision',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      status: z.enum(['approved', 'rejected']),
      rejectionReason: z.string().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const isPublished = parsed.data.status === 'approved';
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin
        .from('courses')
        .update({
          status: parsed.data.status,
          is_published: isPublished,
          rejection_reason: parsed.data.rejectionReason || null,
          updated_at: now,
        })
        .eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'admin:courses:decision', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE courses SET status = ?, is_published = ?, rejection_reason = ?, updated_at = ? WHERE id = ?').run(
        parsed.data.status,
        isPublished ? 1 : 0,
        parsed.data.rejectionReason || null,
        now,
        req.params.id
      );
    }
    recordAuditLog(req.user!.id, `course_${parsed.data.status}`, 'course', req.params.id);
    broadcastServerEvent('admin:refresh', { type: 'course_decision' });
    res.json({ ok: true });
  })
);

governanceRouter.post(
  '/admin/categories',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/),
      nameAr: z.string().min(2).max(80),
      nameEn: z.string().min(2).max(80),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error, 'INVALID_SLUG');
      return;
    }
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('categories')
        .insert({
          slug: parsed.data.slug,
          name_ar: parsed.data.nameAr.trim(),
          name_en: parsed.data.nameEn.trim(),
          description_ar: '',
          description_en: '',
        })
        .select('id')
        .single();
      if (error) {
        handleRouteError(res, 'admin:categories:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'category_created', 'category', data.id);
      res.status(201).json({ id: data.id });
      return;
    }
    const id = `cat-${randomUUID().slice(0, 8)}`;
    db.prepare('INSERT INTO categories (id, slug, name_ar, name_en, description_ar, description_en) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      parsed.data.slug,
      parsed.data.nameAr.trim(),
      parsed.data.nameEn.trim(),
      '',
      ''
    );
    recordAuditLog(req.user!.id, 'category_created', 'category', id);
    res.status(201).json({ id });
  })
);

governanceRouter.get(
  '/admin/moderation/settings',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (_req, res) => {
    const config = await getActiveModerationConfig();
    res.json({
      enabled: config.enabled,
      strictEvasion: config.strictEvasion,
      activeCount: config.dictionary.filter((d) => d.isActive !== false).length,
      totalCount: config.dictionary.length,
    });
  })
);

governanceRouter.put(
  '/admin/moderation/settings',
  requireAuth,
  requireRoles('super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      enabled: z.boolean().optional(),
      strictEvasion: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    const pairs: Array<[string, boolean]> = [];
    if (parsed.data.enabled !== undefined) pairs.push(['profanity_filter_enabled', parsed.data.enabled]);
    if (parsed.data.strictEvasion !== undefined) pairs.push(['profanity_strict_evasion', parsed.data.strictEvasion]);

    for (const [k, v] of pairs) {
      if (admin) {
        const { error } = await admin.from('platform_settings').upsert({ key: k, value_json: v, updated_at: now }, { onConflict: 'key' });
        if (error) {
          handleRouteError(res, 'admin:moderation:settings', error, 'DB_WRITE_FAILED');
          return;
        }
      } else {
        db.prepare(
          'INSERT INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
        ).run(k, JSON.stringify(v), now);
      }
    }
    invalidateModerationCache();
    recordAuditLog(req.user!.id, 'profanity_settings_updated', 'platform_settings', 'moderation', parsed.data);
    res.json({ ok: true });
  })
);

governanceRouter.post(
  '/admin/moderation/test',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req, res) => {
    const schema = z.object({ text: z.string().max(1000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const result = await sanitizeUserContent(parsed.data.text);
    res.json({ cleanedText: result.cleanedText, flagged: result.flagged, matchedCount: result.matchedTerms.length });
  })
);

governanceRouter.post(
  '/admin/moderation/dictionary',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      term: z.string().min(2).max(50),
      language: z.enum(['ar', 'en', 'other']).default('ar'),
      severity: z.enum(['low', 'medium', 'high']).default('medium'),
      isActive: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const cleanTerm = parsed.data.term.trim();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error } = await admin.from('moderation_dictionary').upsert(
        {
          id,
          term: cleanTerm,
          language: parsed.data.language,
          severity: parsed.data.severity,
          is_active: parsed.data.isActive,
          created_at: now,
        },
        { onConflict: 'term' }
      );
      if (error) {
        handleRouteError(res, 'admin:moderation:dictionary:create', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare(
        'INSERT OR IGNORE INTO moderation_dictionary (id, term, language, severity, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(id, cleanTerm, parsed.data.language, parsed.data.severity, parsed.data.isActive ? 1 : 0, now);
    }
    invalidateModerationCache();
    recordAuditLog(req.user!.id, 'moderation_term_added', 'moderation_dictionary', id, {
      language: parsed.data.language,
      severity: parsed.data.severity,
    });
    res.status(201).json({ id });
  })
);

governanceRouter.patch(
  '/admin/moderation/dictionary/:id',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      term: z.string().min(2).max(50).optional(),
      language: z.enum(['ar', 'en', 'other']).optional(),
      severity: z.enum(['low', 'medium', 'high']).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const updates: Record<string, unknown> = {};
      if (parsed.data.term !== undefined) updates.term = parsed.data.term.trim();
      if (parsed.data.language !== undefined) updates.language = parsed.data.language;
      if (parsed.data.severity !== undefined) updates.severity = parsed.data.severity;
      if (parsed.data.isActive !== undefined) updates.is_active = parsed.data.isActive;
      const { error } = await admin.from('moderation_dictionary').update(updates).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'admin:moderation:dictionary:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare(`
        UPDATE moderation_dictionary SET
          term = COALESCE(?, term),
          language = COALESCE(?, language),
          severity = COALESCE(?, severity),
          is_active = COALESCE(?, is_active)
        WHERE id = ?
      `).run(
        parsed.data.term?.trim() ?? null,
        parsed.data.language ?? null,
        parsed.data.severity ?? null,
        parsed.data.isActive === undefined ? null : parsed.data.isActive ? 1 : 0,
        req.params.id
      );
    }
    invalidateModerationCache();
    recordAuditLog(req.user!.id, 'moderation_term_updated', 'moderation_dictionary', req.params.id);
    res.json({ ok: true });
  })
);

governanceRouter.delete(
  '/admin/moderation/dictionary/:id',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('moderation_dictionary').delete().eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'admin:moderation:dictionary:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('DELETE FROM moderation_dictionary WHERE id = ?').run(req.params.id);
    }
    invalidateModerationCache();
    recordAuditLog(req.user!.id, 'moderation_term_deleted', 'moderation_dictionary', req.params.id);
    res.json({ ok: true });
  })
);

governanceRouter.patch(
  '/admin/reports/:id',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ status: z.enum(['reviewed', 'resolved', 'dismissed']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('moderation_reports').update({ status: parsed.data.status, reviewed_by: req.user!.id }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'admin:reports:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE moderation_reports SET status = ?, reviewed_by = ? WHERE id = ?').run(
        parsed.data.status,
        req.user!.id,
        req.params.id
      );
    }
    recordAuditLog(req.user!.id, 'report_updated', 'moderation_report', req.params.id, { status: parsed.data.status });
    res.json({ ok: true });
  })
);

governanceRouter.patch(
  '/admin/tickets/:id',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req, res) => {
    const schema = z.object({ status: z.enum(['open', 'in_progress', 'resolved', 'closed']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('support_tickets').update({ status: parsed.data.status }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'admin:tickets:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE support_tickets SET status = ? WHERE id = ?').run(parsed.data.status, req.params.id);
    }
    res.json({ ok: true });
  })
);

governanceRouter.put(
  '/admin/ta/:userId/permissions',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      manageLessons: z.boolean(),
      gradeAssignments: z.boolean(),
      moderateComments: z.boolean(),
      manageLiveAttendance: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.userId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('role_permissions').upsert(
        {
          id: randomUUID(),
          user_id: req.params.userId,
          assigned_by: req.user!.id,
          manage_lessons: parsed.data.manageLessons,
          grade_assignments: parsed.data.gradeAssignments,
          moderate_comments: parsed.data.moderateComments,
          manage_live_attendance: parsed.data.manageLiveAttendance,
          updated_at: now,
        },
        { onConflict: 'user_id' }
      );
      if (error) {
        handleRouteError(res, 'admin:ta:permissions', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'ta_permissions_updated', 'user', req.params.userId, parsed.data);
      res.json({ ok: true });
      return;
    }
    db.prepare(`
      INSERT INTO ta_permissions (user_id, assigned_by, manage_lessons, grade_assignments, moderate_comments, manage_live_attendance, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        assigned_by = excluded.assigned_by,
        manage_lessons = excluded.manage_lessons,
        grade_assignments = excluded.grade_assignments,
        moderate_comments = excluded.moderate_comments,
        manage_live_attendance = excluded.manage_live_attendance,
        updated_at = excluded.updated_at
    `).run(
      req.params.userId,
      req.user!.id,
      parsed.data.manageLessons ? 1 : 0,
      parsed.data.gradeAssignments ? 1 : 0,
      parsed.data.moderateComments ? 1 : 0,
      parsed.data.manageLiveAttendance ? 1 : 0,
      now
    );
    recordAuditLog(req.user!.id, 'ta_permissions_updated', 'user', req.params.userId, parsed.data);
    res.json({ ok: true });
  })
);

// ==========================================
// LEGACY CMS COMPATIBILITY ROUTES
// ==========================================
governanceRouter.get(
  '/admin/cms',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const [pagesRes, revRes] = await Promise.all([
        admin.from('cms_pages').select('*'),
        admin.from('cms_revisions').select('*, profiles:edited_by(full_name)').order('created_at', { ascending: false }).limit(30),
      ]);
      const firstErr = pagesRes.error || revRes.error;
      if (firstErr) {
        handleRouteError(res, 'admin:cms:get', firstErr, 'DB_READ_FAILED');
        return;
      }
      res.json({
        pages: pagesRes.data || [],
        revisions: (revRes.data || []).map((r: Record<string, unknown>) => ({
          ...r,
          editor_name: (r.profiles as { full_name?: string } | null)?.full_name || null,
        })),
      });
      return;
    }
    const pages = db.prepare('SELECT * FROM cms_pages').all();
    const revisions = db
      .prepare(
        `SELECT r.*, u.full_name as editor_name
         FROM cms_revisions r LEFT JOIN users u ON u.id = r.edited_by
         ORDER BY r.created_at DESC LIMIT 30`
      )
      .all();
    res.json({ pages, revisions });
  })
);

governanceRouter.put(
  '/admin/cms/:slug/draft',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ content: z.record(z.string(), z.unknown()) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error, 'INVALID_JSON');
      return;
    }
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error } = await admin.from('cms_pages').upsert(
        {
          slug: req.params.slug,
          status: 'draft',
          draft_content_json: parsed.data.content,
          published_content_json: parsed.data.content,
          updated_at: now,
        },
        { onConflict: 'slug' }
      );
      if (error) {
        handleRouteError(res, 'admin:cms:saveDraft', error, 'DB_WRITE_FAILED');
        return;
      }
      res.json({ ok: true });
      return;
    }
    const jsonStr = JSON.stringify(parsed.data.content);
    db.prepare("UPDATE cms_pages SET status = 'draft', draft_content_json = ?, updated_at = ? WHERE slug = ?").run(
      jsonStr,
      now,
      req.params.slug
    );
    res.json({ ok: true });
  })
);

governanceRouter.post(
  '/admin/cms/:slug/publish',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: page, error: findErr } = await admin.from('cms_pages').select('*').eq('slug', req.params.slug).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'admin:cms:findPublish', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!page) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error: revErr } = await admin.from('cms_revisions').insert({
        id: randomUUID(),
        slug: page.slug,
        content_json: page.published_content_json,
        edited_by: req.user!.id,
        created_at: now,
      });
      if (revErr) {
        handleRouteError(res, 'admin:cms:insertRevision', revErr, 'DB_WRITE_FAILED');
        return;
      }
      const { error: pubErr } = await admin
        .from('cms_pages')
        .update({ status: 'published', published_content_json: page.draft_content_json, updated_at: now })
        .eq('slug', page.slug);
      if (pubErr) {
        handleRouteError(res, 'admin:cms:publish', pubErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'cms_published', 'cms_page', page.slug);
      broadcastServerEvent('cms:updated', { type: 'legacy_cms' });
      res.json({ ok: true });
      return;
    }
    const page = db.prepare('SELECT * FROM cms_pages WHERE slug = ?').get(req.params.slug) as
      | { slug: string; draft_content_json: string; published_content_json: string }
      | undefined;
    if (!page) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO cms_revisions (id, slug, content_json, edited_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
        randomUUID(),
        page.slug,
        page.published_content_json,
        req.user!.id,
        now
      );
      db.prepare("UPDATE cms_pages SET status = 'published', published_content_json = draft_content_json, updated_at = ? WHERE slug = ?").run(
        now,
        page.slug
      );
    });
    tx();
    recordAuditLog(req.user!.id, 'cms_published', 'cms_page', page.slug);
    broadcastServerEvent('cms:updated', { type: 'legacy_cms' });
    res.json({ ok: true });
  })
);

governanceRouter.post(
  '/admin/cms/:slug/rollback/:revisionId',
  requireAuth,
  requireRoles('admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.revisionId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: rev, error: findErr } = await admin
        .from('cms_revisions')
        .select('*')
        .eq('id', req.params.revisionId)
        .eq('slug', req.params.slug)
        .maybeSingle();
      if (findErr) {
        handleRouteError(res, 'admin:cms:findRollback', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!rev) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error: updErr } = await admin
        .from('cms_pages')
        .update({
          status: 'published',
          draft_content_json: rev.content_json,
          published_content_json: rev.content_json,
          updated_at: now,
        })
        .eq('slug', req.params.slug);
      if (updErr) {
        handleRouteError(res, 'admin:cms:rollback', updErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'cms_rollback', 'cms_page', req.params.slug, { revisionId: req.params.revisionId });
      broadcastServerEvent('cms:updated', { type: 'legacy_cms' });
      res.json({ ok: true });
      return;
    }
    const rev = db
      .prepare('SELECT * FROM cms_revisions WHERE id = ? AND slug = ?')
      .get(req.params.revisionId, req.params.slug) as { content_json: string } | undefined;
    if (!rev) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    db.prepare("UPDATE cms_pages SET status = 'published', draft_content_json = ?, published_content_json = ?, updated_at = ? WHERE slug = ?").run(
      rev.content_json,
      rev.content_json,
      now,
      req.params.slug
    );
    recordAuditLog(req.user!.id, 'cms_rollback', 'cms_page', req.params.slug, { revisionId: req.params.revisionId });
    broadcastServerEvent('cms:updated', { type: 'legacy_cms' });
    res.json({ ok: true });
  })
);

// ==========================================
// SUPER ADMIN EXCLUSIVE GOVERNANCE
// ==========================================
governanceRouter.get(
  '/super-admin/overview',
  requireAuth,
  requireRoles('super_admin'),
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const [adminsRes, settingsRes, logsRes] = await Promise.all([
        admin
          .from('profiles')
          .select('id, email, full_name, role, created_at')
          .in('role', ['admin', 'super_admin'])
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
        admin.from('platform_settings').select('*'),
        admin
          .from('audit_logs')
          .select('*, profiles:actor_id(full_name, email)')
          .order('created_at', { ascending: false })
          .limit(100),
      ]);
      const overviewErr = adminsRes.error || settingsRes.error || logsRes.error;
      if (overviewErr) {
        handleRouteError(res, 'superAdmin:overview', overviewErr, 'DB_READ_FAILED');
        return;
      }
      res.json({
        admins: adminsRes.data || [],
        settings: settingsRes.data || [],
        auditLogs: (logsRes.data || []).map((al: Record<string, unknown>) => ({
          ...al,
          actor_name: (al.profiles as { full_name?: string } | null)?.full_name || null,
          actor_email: (al.profiles as { email?: string } | null)?.email || null,
        })),
      });
      return;
    }
    const admins = db
      .prepare("SELECT id, email, full_name, role, created_at FROM users WHERE role IN ('admin', 'super_admin') AND deleted_at IS NULL ORDER BY created_at DESC")
      .all();
    const settings = db.prepare('SELECT * FROM platform_settings').all();
    const auditLogs = db
      .prepare(
        `SELECT al.*, u.full_name as actor_name, u.email as actor_email
         FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_id
         ORDER BY al.created_at DESC LIMIT 100`
      )
      .all();
    res.json({ admins, settings, auditLogs });
  })
);

governanceRouter.post(
  '/super-admin/create-admin',
  requireAuth,
  requireRoles('super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      fullName: z.string().min(2).max(100),
      email: z.string().email(),
      password: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const emailLower = parsed.data.email.trim().toLowerCase();
    const fullName = (await sanitizeUserContent(parsed.data.fullName.trim())).cleanedText;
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
        handleRouteError(res, 'superAdmin:createAdmin', createErr || new Error('Unable to create admin'), 'DB_WRITE_FAILED');
        return;
      }
      const id = created.user.id;
      const rollbackAuthUser = async () => {
        try {
          await admin.auth.admin.deleteUser(id);
        } catch (rollbackErr) {
          logServerError('superAdmin:createAdmin:rollback', rollbackErr, undefined, 'warn');
        }
      };

      const priv = getDefaultPrivacySettings(id, 'other_professional');
      const code = generateFriendshipCode();
      const { error: profErr } = await admin.from('profiles').insert({
        id,
        email: emailLower,
        full_name: fullName,
        role: 'admin',
        account_type_label: 'other_professional',
        bio: '',
        teacher_status: 'none',
        account_status: 'active',
        email_verified: true,
        xp_total: 0,
        is_online: false,
        last_seen_at: now,
        created_at: now,
        updated_at: now,
      });
      if (profErr) {
        await rollbackAuthUser();
        handleRouteError(res, 'superAdmin:createAdmin:insertProfile', profErr, 'DB_WRITE_FAILED');
        return;
      }
      const { error: roleErr } = await admin
        .from('user_roles')
        .upsert({ user_id: id, role: 'admin', assigned_by: req.user!.id }, { onConflict: 'user_id,role' });
      if (roleErr) {
        await rollbackAuthUser();
        handleRouteError(res, 'superAdmin:createAdmin:upsertRole', roleErr, 'DB_WRITE_FAILED');
        return;
      }
      const { error: privErr } = await admin.from('privacy_settings').upsert(
        {
          user_id: id,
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
        handleRouteError(res, 'superAdmin:createAdmin:upsertPrivacy', privErr, 'DB_WRITE_FAILED');
        return;
      }
      const { error: codeErr } = await admin.from('friendship_codes').upsert(
        {
          user_id: id,
          code_encrypted_or_owner_only: code,
          code_hash: hashFriendshipCode(code),
          rotated_at: now,
        },
        { onConflict: 'user_id' }
      );
      if (codeErr) {
        await rollbackAuthUser();
        handleRouteError(res, 'superAdmin:createAdmin:upsertCode', codeErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'super_admin_created_admin', 'user', id, { email: emailLower });
      broadcastServerEvent('admin:refresh', { type: 'admin_created' }, ['admin', 'super_admin']);
      res.status(201).json({ id, email: emailLower });
      return;
    }

    if (db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower)) {
      sendSmartError(res, 409, 'EMAIL_ALREADY_EXISTS');
      return;
    }
    const id = randomUUID();
    const priv = getDefaultPrivacySettings(id, 'other_professional');
    const code = generateFriendshipCode();

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, password_hash, full_name, role, account_type_label, bio, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'admin', 'other_professional', '', 'none', 'active', 1, 0, 0, ?, ?, ?)
      `).run(id, emailLower, hashPassword(parsed.data.password), fullName, now, now, now);

      db.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
        randomUUID(),
        id,
        'admin',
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

    recordAuditLog(req.user!.id, 'super_admin_created_admin', 'user', id, { email: emailLower });
    broadcastServerEvent('admin:refresh', { type: 'admin_created' }, ['admin', 'super_admin']);
    res.status(201).json({ id, email: emailLower });
  })
);

governanceRouter.put(
  '/super-admin/settings/:key',
  requireAuth,
  requireRoles('super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ value: z.unknown() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error } = await admin
        .from('platform_settings')
        .upsert({ key: req.params.key, value_json: parsed.data.value, updated_at: now }, { onConflict: 'key' });
      if (error) {
        handleRouteError(res, 'superAdmin:settings:upsert', error, 'DB_WRITE_FAILED');
        return;
      }
      if (req.params.key === 'registration_enabled') {
        const { error: siteErr } = await admin
          .from('site_settings')
          .update({ registration_enabled: Boolean(parsed.data.value), updated_at: now })
          .eq('id', 'default');
        if (siteErr) {
          handleRouteError(res, 'superAdmin:settings:syncSite', siteErr, 'DB_WRITE_FAILED');
          return;
        }
      }
    } else {
      db.prepare(
        'INSERT INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
      ).run(req.params.key, JSON.stringify(parsed.data.value), now);
      if (req.params.key === 'registration_enabled') {
        db.prepare("UPDATE site_settings SET registration_enabled = ?, updated_at = ? WHERE id = 'default'").run(
          parsed.data.value ? 1 : 0,
          now
        );
      }
    }

    invalidateModerationCache();
    recordAuditLog(req.user!.id, 'platform_setting_updated', 'platform_settings', req.params.key, {
      value: parsed.data.value,
    });
    broadcastServerEvent('cms:updated', { type: 'platform_settings' });
    res.json({ ok: true });
  })
);
