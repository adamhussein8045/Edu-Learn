import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db';
import { getSupabaseAdmin } from '../supabase';
import { requireAuth, requireRoles, recordAuditLog, type AuthedRequest } from '../auth';
import { asyncHandler } from '../asyncHandler';
import { broadcastServerEvent } from '../ws';
import { handleRouteError, logServerError, sendSmartError, sendZodValidationError } from '../errorHandler';
import { isUuid } from '../../shared/authHelpers';

export const superAdminEducationRouter = Router();
superAdminEducationRouter.use(requireAuth, requireRoles('super_admin'));

async function saveEducationRevision(entityType: string, entityId: string, snapshot: unknown, editedBy: string): Promise<void> {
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
      logServerError('superAdmin:saveEducationRevision', error, undefined, 'warn');
    }
    return;
  }
  db.prepare(
    'INSERT INTO content_revisions (id, entity_type, entity_id, snapshot_json, edited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(randomUUID(), entityType, entityId, JSON.stringify(snapshot), editedBy, new Date().toISOString());
}

// ==========================================
// 1. OVERVIEW (CATEGORIES, COURSES, PATHS, REVIEWS)
// ==========================================
superAdminEducationRouter.get(
  '/super-admin/education/overview',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const [catRes, coursesRes, pathsRes, reviewsRes, pendingTeachersRes] = await Promise.all([
        admin.from('categories').select('*').order('sort_order', { ascending: true }),
        admin
          .from('courses')
          .select('*, profiles:teacher_id(full_name), categories:category_id(name_ar, name_en)')
          .order('created_at', { ascending: false }),
        admin.from('learning_paths').select('*').order('sort_order', { ascending: true }),
        admin
          .from('course_reviews')
          .select('*, profiles:student_id(full_name), courses:course_id(title_ar, title_en)')
          .order('created_at', { ascending: false }),
        admin
          .from('profiles')
          .select('id, email, full_name, bio, created_at')
          .eq('role', 'teacher')
          .eq('teacher_status', 'pending')
          .is('deleted_at', null),
      ]);

      const firstErr = catRes.error || coursesRes.error || pathsRes.error || reviewsRes.error || pendingTeachersRes.error;
      if (firstErr) {
        handleRouteError(res, 'superAdmin:education:overview', firstErr, 'DB_READ_FAILED');
        return;
      }

      const courses = (coursesRes.data || []).map((c: Record<string, unknown>) => ({
        ...c,
        teacher_name: (c.profiles as { full_name?: string } | null)?.full_name || 'Instructor',
        category_name_ar: (c.categories as { name_ar?: string } | null)?.name_ar || '',
        category_name_en: (c.categories as { name_en?: string } | null)?.name_en || '',
      }));

      const reviews = (reviewsRes.data || []).map((r: Record<string, unknown>) => ({
        ...r,
        student_name: (r.profiles as { full_name?: string } | null)?.full_name || 'Student',
        course_title_ar: (r.courses as { title_ar?: string } | null)?.title_ar || '',
        course_title_en: (r.courses as { title_en?: string } | null)?.title_en || '',
      }));

      res.json({
        categories: catRes.data || [],
        courses,
        learningPaths: pathsRes.data || [],
        reviews,
        pendingTeachers: pendingTeachersRes.data || [],
      });
      return;
    }

    const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, name_en ASC').all();
    const courses = db
      .prepare(
        `SELECT c.*, u.full_name as teacher_name, cat.name_ar as category_name_ar, cat.name_en as category_name_en,
                (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.deleted_at IS NULL) as lessons_count,
                (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) as enrolled_count
         FROM courses c
         LEFT JOIN users u ON u.id = c.teacher_id
         LEFT JOIN categories cat ON cat.id = c.category_id
         ORDER BY c.created_at DESC`
      )
      .all();
    const learningPaths = db.prepare('SELECT * FROM learning_paths ORDER BY sort_order ASC').all();
    const reviews = db
      .prepare(
        `SELECT cr.*, u.full_name as student_name, c.title_ar as course_title_ar, c.title_en as course_title_en
         FROM course_reviews cr
         LEFT JOIN users u ON u.id = cr.student_id
         LEFT JOIN courses c ON c.id = cr.course_id
         ORDER BY cr.created_at DESC`
      )
      .all();
    const pendingTeachers = db
      .prepare("SELECT id, email, full_name, bio, created_at FROM users WHERE role = 'teacher' AND teacher_status = 'pending' AND deleted_at IS NULL")
      .all();

    res.json({ categories, courses, learningPaths, reviews, pendingTeachers });
  })
);

// ==========================================
// 2. CATEGORIES CRUD + SOFT DELETE / RESTORE
// ==========================================
superAdminEducationRouter.post(
  '/super-admin/categories',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/),
      nameAr: z.string().min(2).max(80),
      nameEn: z.string().min(2).max(80),
      descriptionAr: z.string().max(400).default(''),
      descriptionEn: z.string().max(400).default(''),
      iconName: z.string().max(40).default('BookOpen'),
      sortOrder: z.number().int().min(1).max(500).default(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error, 'INVALID_SLUG');
      return;
    }
    const id = `cat-${randomUUID().slice(0, 8)}`;
    const d = parsed.data;
    const admin = getSupabaseAdmin();
    if (admin) {
      const { error } = await admin.from('categories').insert({
        slug: d.slug,
        name_ar: d.nameAr.trim(),
        name_en: d.nameEn.trim(),
        description_ar: d.descriptionAr.trim(),
        description_en: d.descriptionEn.trim(),
        icon_name: d.iconName.trim(),
        sort_order: d.sortOrder,
        is_active: true,
      });
      if (error) {
        handleRouteError(res, 'superAdmin:categories:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'category_created', 'category', d.slug);
      broadcastServerEvent('admin:refresh', { type: 'category_created' });
      res.status(201).json({ ok: true });
      return;
    }
    db.prepare(`
      INSERT INTO categories (id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(id, d.slug, d.nameAr.trim(), d.nameEn.trim(), d.descriptionAr.trim(), d.descriptionEn.trim(), d.iconName.trim(), d.sortOrder);
    recordAuditLog(req.user!.id, 'category_created', 'category', id);
    broadcastServerEvent('admin:refresh', { type: 'category_created' });
    res.status(201).json({ id });
  })
);

superAdminEducationRouter.put(
  '/super-admin/categories/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      nameAr: z.string().min(2).max(80),
      nameEn: z.string().min(2).max(80),
      descriptionAr: z.string().max(400).default(''),
      descriptionEn: z.string().max(400).default(''),
      iconName: z.string().max(40).default('BookOpen'),
      sortOrder: z.number().int().min(1).max(500).default(1),
      isActive: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin
        .from('categories')
        .update({
          name_ar: d.nameAr.trim(),
          name_en: d.nameEn.trim(),
          description_ar: d.descriptionAr.trim(),
          description_en: d.descriptionEn.trim(),
          icon_name: d.iconName.trim(),
          sort_order: d.sortOrder,
          is_active: d.isActive,
        })
        .eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:categories:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare(`
        UPDATE categories SET name_ar = ?, name_en = ?, description_ar = ?, description_en = ?, icon_name = ?, sort_order = ?, is_active = ? WHERE id = ?
      `).run(d.nameAr.trim(), d.nameEn.trim(), d.descriptionAr.trim(), d.descriptionEn.trim(), d.iconName.trim(), d.sortOrder, d.isActive ? 1 : 0, req.params.id);
    }
    recordAuditLog(req.user!.id, 'category_updated', 'category', req.params.id);
    broadcastServerEvent('admin:refresh', { type: 'category_updated' });
    res.json({ ok: true });
  })
);

superAdminEducationRouter.delete(
  '/super-admin/categories/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('categories').update({ deleted_at: now, is_active: false }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:categories:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE categories SET deleted_at = ?, is_active = 0 WHERE id = ?').run(now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'category_soft_deleted', 'category', req.params.id);
    broadcastServerEvent('admin:refresh', { type: 'category_deleted' });
    res.json({ ok: true });
  })
);

superAdminEducationRouter.post(
  '/super-admin/categories/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('categories').update({ deleted_at: null, is_active: true }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:categories:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE categories SET deleted_at = NULL, is_active = 1 WHERE id = ?').run(req.params.id);
    }
    res.json({ ok: true });
  })
);

// ==========================================
// 3. COURSES CRUD + PUBLISH / RESTORE
// ==========================================
superAdminEducationRouter.post(
  '/super-admin/courses',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      categoryId: z.string().min(1),
      teacherId: z.string().optional(),
      titleAr: z.string().min(3).max(150),
      titleEn: z.string().min(3).max(150),
      descriptionAr: z.string().min(5).max(3000),
      descriptionEn: z.string().min(5).max(3000),
      thumbnailUrl: z.string().max(1000).nullable().optional(),
      difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
      language: z.enum(['ar', 'en', 'bilingual']).default('bilingual'),
      priceEgp: z.number().min(0).max(100000).default(0),
      status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).default('approved'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const courseId = randomUUID();
    const sectionId = randomUUID();
    const now = new Date().toISOString();
    const ownerId = d.teacherId || req.user!.id;
    const isPublished = d.status === 'approved';

    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(d.categoryId)) {
        sendSmartError(res, 400, 'VALIDATION_ERROR', {
          overrideAr: 'يرجى اختيار تصنيف صالح للدورة.',
          overrideEn: 'Please select a valid category for the course.',
        });
        return;
      }
      const { error } = await admin.from('courses').insert({
        id: courseId,
        teacher_id: ownerId,
        category_id: d.categoryId,
        title_ar: d.titleAr.trim(),
        title_en: d.titleEn.trim(),
        description_ar: d.descriptionAr.trim(),
        description_en: d.descriptionEn.trim(),
        thumbnail_url: d.thumbnailUrl || null,
        difficulty: d.difficulty,
        language: d.language,
        price_egp: d.priceEgp,
        status: d.status,
        is_published: isPublished,
        is_dev_sample: false,
        views_count: 0,
        created_at: now,
        updated_at: now,
      });
      if (error) {
        handleRouteError(res, 'superAdmin:courses:create', error, 'DB_WRITE_FAILED');
        return;
      }
      const { error: secErr } = await admin.from('course_sections').insert({
        id: sectionId,
        course_id: courseId,
        title_ar: 'الوحدة الأولى',
        title_en: 'Module 1',
        sort_order: 1,
      });
      if (secErr) {
        handleRouteError(res, 'superAdmin:courses:createDefaultSection', secErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'super_admin_created_course', 'course', courseId);
      broadcastServerEvent('admin:refresh', { type: 'course_created', courseId });
      res.status(201).json({ courseId });
      return;
    }

    const catExists = db.prepare('SELECT 1 FROM categories WHERE id = ? AND deleted_at IS NULL').get(d.categoryId);
    if (!catExists) {
      sendSmartError(res, 400, 'VALIDATION_ERROR', {
        overrideAr: 'التصنيف المختار غير موجود أو تم حذفه.',
        overrideEn: 'The selected category does not exist or has been removed.',
      });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO courses (id, teacher_id, category_id, title_ar, title_en, description_ar, description_en, thumbnail_url, difficulty, language, price_egp, status, is_published, is_dev_sample, views_count, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
      `).run(
        courseId, ownerId, d.categoryId, d.titleAr.trim(), d.titleEn.trim(), d.descriptionAr.trim(), d.descriptionEn.trim(),
        d.thumbnailUrl || null, d.difficulty, d.language, d.priceEgp, d.status, isPublished ? 1 : 0, now, now
      );
      db.prepare('INSERT INTO course_sections (id, course_id, title_ar, title_en, sort_order) VALUES (?, ?, ?, ?, 1)').run(
        sectionId, courseId, 'الوحدة الأولى', 'Module 1'
      );
    });
    tx();
    recordAuditLog(req.user!.id, 'super_admin_created_course', 'course', courseId);
    broadcastServerEvent('admin:refresh', { type: 'course_created', courseId });
    res.status(201).json({ courseId });
  })
);

superAdminEducationRouter.put(
  '/super-admin/courses/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      categoryId: z.string().min(1),
      titleAr: z.string().min(3).max(150),
      titleEn: z.string().min(3).max(150),
      descriptionAr: z.string().min(5).max(3000),
      descriptionEn: z.string().min(5).max(3000),
      thumbnailUrl: z.string().max(1000).nullable().optional(),
      difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
      language: z.enum(['ar', 'en', 'bilingual']),
      priceEgp: z.number().min(0).max(100000),
      status: z.enum(['draft', 'pending_review', 'approved', 'rejected']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const now = new Date().toISOString();
    const isPublished = d.status === 'approved';
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      if (!isUuid(d.categoryId)) {
        sendSmartError(res, 400, 'VALIDATION_ERROR', {
          overrideAr: 'يرجى اختيار تصنيف صالح للدورة.',
          overrideEn: 'Please select a valid category for the course.',
        });
        return;
      }
      const { data: prev } = await admin.from('courses').select('*').eq('id', req.params.id).maybeSingle();
      if (prev) await saveEducationRevision('course', req.params.id, prev, req.user!.id);
      const { error } = await admin
        .from('courses')
        .update({
          category_id: d.categoryId,
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          description_ar: d.descriptionAr.trim(),
          description_en: d.descriptionEn.trim(),
          thumbnail_url: d.thumbnailUrl ?? null,
          difficulty: d.difficulty,
          language: d.language,
          price_egp: d.priceEgp,
          status: d.status,
          is_published: isPublished,
          updated_at: now,
        })
        .eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:courses:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      const catExists = db.prepare('SELECT 1 FROM categories WHERE id = ? AND deleted_at IS NULL').get(d.categoryId);
      if (!catExists) {
        sendSmartError(res, 400, 'VALIDATION_ERROR', {
          overrideAr: 'التصنيف المختار غير موجود أو تم حذفه.',
          overrideEn: 'The selected category does not exist or has been removed.',
        });
        return;
      }
      const prev = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);
      if (prev) await saveEducationRevision('course', req.params.id, prev, req.user!.id);
      db.prepare(`
        UPDATE courses SET category_id = ?, title_ar = ?, title_en = ?, description_ar = ?, description_en = ?, thumbnail_url = ?, difficulty = ?, language = ?, price_egp = ?, status = ?, is_published = ?, updated_at = ? WHERE id = ?
      `).run(
        d.categoryId, d.titleAr.trim(), d.titleEn.trim(), d.descriptionAr.trim(), d.descriptionEn.trim(),
        d.thumbnailUrl ?? null, d.difficulty, d.language, d.priceEgp, d.status, isPublished ? 1 : 0, now, req.params.id
      );
    }
    recordAuditLog(req.user!.id, 'super_admin_updated_course', 'course', req.params.id);
    broadcastServerEvent('admin:refresh', { type: 'course_updated', courseId: req.params.id });
    res.json({ ok: true });
  })
);

superAdminEducationRouter.delete(
  '/super-admin/courses/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: prev } = await admin.from('courses').select('*').eq('id', req.params.id).maybeSingle();
      if (prev) await saveEducationRevision('course', req.params.id, prev, req.user!.id);
      const { error } = await admin.from('courses').update({ deleted_at: now, is_published: false, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:courses:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      const prev = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);
      if (prev) await saveEducationRevision('course', req.params.id, prev, req.user!.id);
      db.prepare('UPDATE courses SET deleted_at = ?, is_published = 0, updated_at = ? WHERE id = ?').run(now, now, req.params.id);
    }
    recordAuditLog(req.user!.id, 'super_admin_deleted_course', 'course', req.params.id);
    broadcastServerEvent('admin:refresh', { type: 'course_deleted', courseId: req.params.id });
    res.json({ ok: true });
  })
);

superAdminEducationRouter.post(
  '/super-admin/courses/:id/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('courses').update({ deleted_at: null, is_published: true, status: 'approved', updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:courses:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare("UPDATE courses SET deleted_at = NULL, is_published = 1, status = 'approved', updated_at = ? WHERE id = ?").run(now, req.params.id);
    }
    broadcastServerEvent('admin:refresh', { type: 'course_restored', courseId: req.params.id });
    res.json({ ok: true });
  })
);

// ==========================================
// 4. COURSE CURRICULUM (SECTIONS, LESSONS, RESOURCES)
// ==========================================
superAdminEducationRouter.get(
  '/super-admin/courses/:courseId/curriculum',
  asyncHandler(async (req, res) => {
    const courseId = req.params.courseId;
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(courseId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const [secRes, lesRes, resRes] = await Promise.all([
        admin.from('course_sections').select('*').eq('course_id', courseId).order('sort_order', { ascending: true }),
        admin.from('lessons').select('*').eq('course_id', courseId).order('sort_order', { ascending: true }),
        admin.from('course_resources').select('*').eq('course_id', courseId).order('created_at', { ascending: false }),
      ]);
      const currErr = secRes.error || lesRes.error || resRes.error;
      if (currErr) {
        handleRouteError(res, 'superAdmin:curriculum:get', currErr, 'DB_READ_FAILED');
        return;
      }
      res.json({ sections: secRes.data || [], lessons: lesRes.data || [], resources: resRes.data || [] });
      return;
    }
    const sections = db.prepare('SELECT * FROM course_sections WHERE course_id = ? ORDER BY sort_order ASC').all(courseId);
    const lessons = db.prepare('SELECT * FROM lessons WHERE course_id = ? ORDER BY sort_order ASC').all(courseId);
    const resources = db.prepare('SELECT * FROM course_resources WHERE course_id = ? ORDER BY created_at DESC').all(courseId);
    res.json({ sections, lessons, resources });
  })
);

superAdminEducationRouter.post(
  '/super-admin/courses/:courseId/sections',
  asyncHandler(async (req, res) => {
    const schema = z.object({
      titleAr: z.string().min(2).max(150),
      titleEn: z.string().min(2).max(150),
      sortOrder: z.number().int().min(1).max(200).default(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const id = randomUUID();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('course_sections')
        .insert({
          id,
          course_id: req.params.courseId,
          title_ar: parsed.data.titleAr.trim(),
          title_en: parsed.data.titleEn.trim(),
          sort_order: parsed.data.sortOrder,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:sections:create', error, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ section: data });
      return;
    }
    db.prepare('INSERT INTO course_sections (id, course_id, title_ar, title_en, sort_order) VALUES (?, ?, ?, ?, ?)').run(
      id, req.params.courseId, parsed.data.titleAr.trim(), parsed.data.titleEn.trim(), parsed.data.sortOrder
    );
    res.status(201).json({ section: db.prepare('SELECT * FROM course_sections WHERE id = ?').get(id) });
  })
);

superAdminEducationRouter.post(
  '/super-admin/courses/:courseId/lessons',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      sectionId: z.string().optional(),
      titleAr: z.string().min(2).max(150),
      titleEn: z.string().min(2).max(150),
      contentAr: z.string().max(8000).default(''),
      contentEn: z.string().max(8000).default(''),
      videoUrl: z.string().max(1000).default(''),
      resourceUrl: z.string().max(1000).default(''),
      durationMinutes: z.number().int().min(1).max(600).default(10),
      isFreePreview: z.boolean().default(false),
      sortOrder: z.number().int().min(1).max(500).default(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const lessonId = randomUUID();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.courseId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      let sectionId = d.sectionId;
      if (!sectionId) {
        const { data: firstSec, error: secQueryErr } = await admin.from('course_sections').select('id').eq('course_id', req.params.courseId).limit(1).maybeSingle();
        if (secQueryErr) {
          handleRouteError(res, 'superAdmin:lessons:findSection', secQueryErr, 'DB_READ_FAILED');
          return;
        }
        if (firstSec) sectionId = firstSec.id;
        else {
          sectionId = randomUUID();
          const { error: secInsErr } = await admin.from('course_sections').insert({ id: sectionId, course_id: req.params.courseId, title_ar: 'الوحدة الأولى', title_en: 'Module 1', sort_order: 1 });
          if (secInsErr) {
            handleRouteError(res, 'superAdmin:lessons:createDefaultSection', secInsErr, 'DB_WRITE_FAILED');
            return;
          }
        }
      }
      const { data, error } = await admin
        .from('lessons')
        .insert({
          id: lessonId,
          section_id: sectionId,
          course_id: req.params.courseId,
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          content_ar: d.contentAr.trim(),
          content_en: d.contentEn.trim(),
          video_provider: d.videoUrl ? 'external_abstraction' : 'local_placeholder',
          video_url: d.videoUrl.trim(),
          resource_url: d.resourceUrl.trim(),
          attachment_url: d.resourceUrl.trim() || null,
          video_duration_minutes: d.durationMinutes,
          is_free_preview: d.isFreePreview,
          sort_order: d.sortOrder,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:lessons:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'lesson_created', 'lesson', lessonId);
      res.status(201).json({ lesson: data });
      return;
    }

    let sectionId = d.sectionId;
    if (!sectionId) {
      const existingSec = db.prepare('SELECT id FROM course_sections WHERE course_id = ? ORDER BY sort_order ASC LIMIT 1').get(req.params.courseId) as { id: string } | undefined;
      if (existingSec) sectionId = existingSec.id;
      else {
        sectionId = randomUUID();
        db.prepare('INSERT INTO course_sections (id, course_id, title_ar, title_en, sort_order) VALUES (?, ?, ?, ?, 1)').run(
          sectionId, req.params.courseId, 'الوحدة الأولى', 'Module 1'
        );
      }
    }
    db.prepare(`
      INSERT INTO lessons (id, section_id, course_id, title_ar, title_en, content_ar, content_en, video_provider, video_url, video_duration_minutes, attachment_url, resource_url, is_free_preview, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      lessonId, sectionId, req.params.courseId, d.titleAr.trim(), d.titleEn.trim(), d.contentAr.trim(), d.contentEn.trim(),
      d.videoUrl ? 'external_abstraction' : 'local_placeholder', d.videoUrl.trim(), d.durationMinutes, d.resourceUrl.trim() || null, d.resourceUrl.trim(), d.isFreePreview ? 1 : 0, d.sortOrder
    );
    recordAuditLog(req.user!.id, 'lesson_created', 'lesson', lessonId);
    res.status(201).json({ lesson: db.prepare('SELECT * FROM lessons WHERE id = ?').get(lessonId) });
  })
);

superAdminEducationRouter.put(
  '/super-admin/lessons/:lessonId',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      titleAr: z.string().min(2).max(150),
      titleEn: z.string().min(2).max(150),
      contentAr: z.string().max(8000).default(''),
      contentEn: z.string().max(8000).default(''),
      videoUrl: z.string().max(1000).default(''),
      resourceUrl: z.string().max(1000).default(''),
      durationMinutes: z.number().int().min(1).max(600),
      isFreePreview: z.boolean(),
      sortOrder: z.number().int().min(1).max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const d = parsed.data;
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.lessonId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin
        .from('lessons')
        .update({
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          content_ar: d.contentAr.trim(),
          content_en: d.contentEn.trim(),
          video_url: d.videoUrl.trim(),
          resource_url: d.resourceUrl.trim(),
          attachment_url: d.resourceUrl.trim() || null,
          video_duration_minutes: d.durationMinutes,
          is_free_preview: d.isFreePreview,
          sort_order: d.sortOrder,
        })
        .eq('id', req.params.lessonId);
      if (error) {
        handleRouteError(res, 'superAdmin:lessons:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare(`
        UPDATE lessons SET title_ar = ?, title_en = ?, content_ar = ?, content_en = ?, video_url = ?, resource_url = ?, attachment_url = ?, video_duration_minutes = ?, is_free_preview = ?, sort_order = ? WHERE id = ?
      `).run(
        d.titleAr.trim(), d.titleEn.trim(), d.contentAr.trim(), d.contentEn.trim(), d.videoUrl.trim(),
        d.resourceUrl.trim(), d.resourceUrl.trim() || null, d.durationMinutes, d.isFreePreview ? 1 : 0, d.sortOrder, req.params.lessonId
      );
    }
    recordAuditLog(req.user!.id, 'lesson_updated', 'lesson', req.params.lessonId);
    res.json({ ok: true });
  })
);

superAdminEducationRouter.delete(
  '/super-admin/lessons/:lessonId',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.lessonId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('lessons').update({ deleted_at: now }).eq('id', req.params.lessonId);
      if (error) {
        handleRouteError(res, 'superAdmin:lessons:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE lessons SET deleted_at = ? WHERE id = ?').run(now, req.params.lessonId);
    }
    recordAuditLog(req.user!.id, 'lesson_soft_deleted', 'lesson', req.params.lessonId);
    res.json({ ok: true });
  })
);

superAdminEducationRouter.post(
  '/super-admin/lessons/:lessonId/restore',
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.lessonId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('lessons').update({ deleted_at: null }).eq('id', req.params.lessonId);
      if (error) {
        handleRouteError(res, 'superAdmin:lessons:restore', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE lessons SET deleted_at = NULL WHERE id = ?').run(req.params.lessonId);
    }
    res.json({ ok: true });
  })
);

superAdminEducationRouter.post(
  '/super-admin/courses/:courseId/resources',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      titleAr: z.string().min(2).max(150),
      titleEn: z.string().min(2).max(150),
      fileUrl: z.string().min(1).max(1000),
      resourceType: z.string().max(40).default('document'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin
        .from('course_resources')
        .insert({
          id,
          course_id: req.params.courseId,
          title_ar: parsed.data.titleAr.trim(),
          title_en: parsed.data.titleEn.trim(),
          file_url: parsed.data.fileUrl.trim(),
          resource_type: parsed.data.resourceType,
          created_at: now,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:resources:create', error, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ resource: data });
      return;
    }
    db.prepare(`
      INSERT INTO course_resources (id, course_id, title_ar, title_en, file_url, resource_type, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.params.courseId, parsed.data.titleAr.trim(), parsed.data.titleEn.trim(), parsed.data.fileUrl.trim(), parsed.data.resourceType, now);
    res.status(201).json({ resource: db.prepare('SELECT * FROM course_resources WHERE id = ?').get(id) });
  })
);

superAdminEducationRouter.delete(
  '/super-admin/resources/:resourceId',
  asyncHandler(async (req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.resourceId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('course_resources').delete().eq('id', req.params.resourceId);
      if (error) {
        handleRouteError(res, 'superAdmin:resources:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('DELETE FROM course_resources WHERE id = ?').run(req.params.resourceId);
    }
    res.json({ ok: true });
  })
);

// ==========================================
// 5. LEARNING PATHS CRUD & REVIEWS MODERATION
// ==========================================
superAdminEducationRouter.post(
  '/super-admin/learning-paths',
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      slug: z.string().min(2).max(60).regex(/^[a-z0-9-]+$/),
      titleAr: z.string().min(2).max(150),
      titleEn: z.string().min(2).max(150),
      descriptionAr: z.string().max(1000).default(''),
      descriptionEn: z.string().max(1000).default(''),
      interestTags: z.array(z.string()).default([]),
      prerequisitesAr: z.array(z.string()).default([]),
      prerequisitesEn: z.array(z.string()).default([]),
      milestones: z.array(z.object({ id: z.string(), titleAr: z.string(), titleEn: z.string() })).default([]),
      isPublished: z.boolean().default(true),
      sortOrder: z.number().int().min(1).max(200).default(1),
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
        .from('learning_paths')
        .insert({
          id,
          slug: d.slug,
          title_ar: d.titleAr.trim(),
          title_en: d.titleEn.trim(),
          description_ar: d.descriptionAr.trim(),
          description_en: d.descriptionEn.trim(),
          interest_tags: d.interestTags,
          prerequisites_ar: d.prerequisitesAr,
          prerequisites_en: d.prerequisitesEn,
          milestones_json: d.milestones,
          is_published: d.isPublished,
          sort_order: d.sortOrder,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) {
        handleRouteError(res, 'superAdmin:learningPaths:create', error, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'learning_path_created', 'learning_path', id);
      res.status(201).json({ path: data });
      return;
    }
    db.prepare(`
      INSERT INTO learning_paths (id, slug, title_ar, title_en, description_ar, description_en, interest_tags_json, prerequisites_ar_json, prerequisites_en_json, milestones_json, is_published, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, d.slug, d.titleAr.trim(), d.titleEn.trim(), d.descriptionAr.trim(), d.descriptionEn.trim(),
      JSON.stringify(d.interestTags), JSON.stringify(d.prerequisitesAr), JSON.stringify(d.prerequisitesEn), JSON.stringify(d.milestones),
      d.isPublished ? 1 : 0, d.sortOrder, now, now
    );
    recordAuditLog(req.user!.id, 'learning_path_created', 'learning_path', id);
    res.status(201).json({ path: db.prepare('SELECT * FROM learning_paths WHERE id = ?').get(id) });
  })
);

superAdminEducationRouter.delete(
  '/super-admin/learning-paths/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('learning_paths').update({ deleted_at: now, is_published: false, updated_at: now }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:learningPaths:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE learning_paths SET deleted_at = ?, is_published = 0, updated_at = ? WHERE id = ?').run(now, now, req.params.id);
    }
    res.json({ ok: true });
  })
);

superAdminEducationRouter.patch(
  '/super-admin/reviews/:id',
  asyncHandler(async (req, res) => {
    const schema = z.object({ isApproved: z.boolean() });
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
      const { error } = await admin.from('course_reviews').update({ is_approved: parsed.data.isApproved }).eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:reviews:update', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('UPDATE course_reviews SET is_approved = ? WHERE id = ?').run(parsed.data.isApproved ? 1 : 0, req.params.id);
    }
    res.json({ ok: true });
  })
);

superAdminEducationRouter.delete(
  '/super-admin/reviews/:id',
  asyncHandler(async (req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('course_reviews').delete().eq('id', req.params.id);
      if (error) {
        handleRouteError(res, 'superAdmin:reviews:delete', error, 'DB_WRITE_FAILED');
        return;
      }
    } else {
      db.prepare('DELETE FROM course_reviews WHERE id = ?').run(req.params.id);
    }
    res.json({ ok: true });
  })
);
