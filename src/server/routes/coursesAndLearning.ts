import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../db';
import { getSupabaseAdmin } from '../supabase';
import {
  requireAuth,
  optionalAuth,
  requireRoles,
  awardXpServerSide,
  recordAuditLog,
  createNotification,
  type AuthedRequest,
} from '../auth';
import { asyncHandler } from '../asyncHandler';
import { broadcastServerEvent } from '../ws';
import { sanitizeUserContent } from '../moderation';
import { handleRouteError, sendSmartError, sendZodValidationError } from '../errorHandler';
import { isUuid } from '../../shared/authHelpers';

export const coursesRouter = Router();

coursesRouter.get(
  '/categories',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('categories')
        .select('*')
        .is('deleted_at', null)
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      res.json({ categories: data || [] });
      return;
    }
    const categories = db
      .prepare('SELECT * FROM categories WHERE deleted_at IS NULL AND is_active = 1 ORDER BY sort_order ASC, name_en ASC')
      .all();
    res.json({ categories });
  })
);

coursesRouter.get(
  '/learning-paths',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('learning_paths')
        .select('*')
        .is('deleted_at', null)
        .eq('is_published', true)
        .order('sort_order', { ascending: true });
      res.json({ learningPaths: data || [] });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM learning_paths WHERE deleted_at IS NULL AND is_published = 1 ORDER BY sort_order ASC')
      .all() as Array<Record<string, unknown>>;
    const learningPaths = rows.map((r) => ({
      ...r,
      interest_tags: JSON.parse(String(r.interest_tags_json || '[]')),
      prerequisites_ar: JSON.parse(String(r.prerequisites_ar_json || '[]')),
      prerequisites_en: JSON.parse(String(r.prerequisites_en_json || '[]')),
      milestones_json: JSON.parse(String(r.milestones_json || '[]')),
    }));
    res.json({ learningPaths });
  })
);

// Public approved teachers list (excludes private contact info)
coursesRouter.get(
  '/teachers',
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: teachers } = await admin
        .from('profiles')
        .select('id, full_name, bio, avatar_url, created_at')
        .eq('role', 'teacher')
        .eq('teacher_status', 'approved')
        .eq('account_status', 'active')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });

      const result = [];
      for (const t of teachers || []) {
        const { count } = await admin
          .from('courses')
          .select('id', { count: 'exact', head: true })
          .eq('teacher_id', t.id)
          .eq('status', 'approved')
          .is('deleted_at', null);
        result.push({ ...t, approved_courses_count: count || 0 });
      }
      res.json({ teachers: result });
      return;
    }

    const teachers = db
      .prepare(
        `SELECT u.id, u.full_name, u.bio, u.avatar_url, u.created_at,
                (SELECT COUNT(*) FROM courses c WHERE c.teacher_id = u.id AND c.status = 'approved' AND c.deleted_at IS NULL) as approved_courses_count
         FROM users u
         WHERE u.role = 'teacher' AND u.teacher_status = 'approved' AND u.account_status = 'active' AND u.deleted_at IS NULL
         ORDER BY approved_courses_count DESC, u.created_at DESC`
      )
      .all();
    res.json({ teachers });
  })
);

// Public courses catalog with search & filtering
coursesRouter.get(
  '/courses',
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const difficulty = String(req.query.difficulty || '').trim();
    const mine = req.query.mine === '1';

    const admin = getSupabaseAdmin();
    if (admin) {
      let query = admin
        .from('courses')
        .select('*, profiles:teacher_id(full_name), categories:category_id(slug, name_ar, name_en)')
        .is('deleted_at', null);

      if (mine && req.user) query = query.eq('teacher_id', req.user.id);
      else query = query.eq('status', 'approved');

      if (difficulty && ['beginner', 'intermediate', 'advanced'].includes(difficulty)) {
        query = query.eq('difficulty', difficulty);
      }

      const { data: raw } = await query.order('created_at', { ascending: false });
      const filtered = (raw || [])
        .map((c: Record<string, unknown>): Record<string, unknown> => {
          const cat = c.categories as { slug?: string; name_ar?: string; name_en?: string } | null;
          const prof = c.profiles as { full_name?: string } | null;
          return {
            ...c,
            teacher_name: prof?.full_name || 'Instructor',
            category_slug: cat?.slug || '',
            category_name_ar: cat?.name_ar || '',
            category_name_en: cat?.name_en || '',
          };
        })
        .filter((c: Record<string, unknown>) => {
          if (category && c.category_id !== category && c.category_slug !== category) return false;
          if (q) {
            const hay = `${c.title_ar || ''} ${c.title_en || ''} ${c.description_ar || ''} ${c.description_en || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

      const courses = [];
      for (const c of filtered) {
        const [lesRes, enrRes] = await Promise.all([
          admin.from('lessons').select('id', { count: 'exact', head: true }).eq('course_id', c.id as string).is('deleted_at', null),
          admin.from('enrollments').select('id', { count: 'exact', head: true }).eq('course_id', c.id as string),
        ]);
        courses.push({
          ...c,
          lessons_count: lesRes.count || 0,
          enrolled_count: enrRes.count || 0,
        });
      }
      res.json({ courses });
      return;
    }

    let sql = `
      SELECT c.*, u.full_name as teacher_name, cat.name_ar as category_name_ar, cat.name_en as category_name_en,
             (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.deleted_at IS NULL) as lessons_count,
             (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) as enrolled_count,
             (SELECT ROUND(AVG(cr.rating), 1) FROM course_reviews cr WHERE cr.course_id = c.id AND cr.is_approved = 1) as avg_rating
      FROM courses c
      JOIN users u ON u.id = c.teacher_id
      JOIN categories cat ON cat.id = c.category_id
      WHERE c.deleted_at IS NULL
    `;
    const params: unknown[] = [];

    if (mine && req.user) {
      sql += ' AND c.teacher_id = ?';
      params.push(req.user.id);
    } else {
      sql += " AND c.status = 'approved'";
    }

    if (category) {
      sql += ' AND (cat.slug = ? OR cat.id = ?)';
      params.push(category, category);
    }

    if (difficulty && ['beginner', 'intermediate', 'advanced'].includes(difficulty)) {
      sql += ' AND c.difficulty = ?';
      params.push(difficulty);
    }

    if (q) {
      sql +=
        ' AND (LOWER(c.title_ar) LIKE ? OR LOWER(c.title_en) LIKE ? OR LOWER(c.description_ar) LIKE ? OR LOWER(c.description_en) LIKE ?)';
      const pattern = `%${q}%`;
      params.push(pattern, pattern, pattern, pattern);
    }

    sql += ' ORDER BY c.created_at DESC';
    const courses = db.prepare(sql).all(...params);
    res.json({ courses });
  })
);

// Course detail (protects non-free lessons unless enrolled/owner/admin)
coursesRouter.get(
  '/courses/:id',
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const courseId = req.params.id;
    const admin = getSupabaseAdmin();

    if (admin) {
      if (!isUuid(courseId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: rawCourse, error: courseErr } = await admin
        .from('courses')
        .select('*, profiles:teacher_id(full_name, bio), categories:category_id(name_ar, name_en)')
        .eq('id', courseId)
        .is('deleted_at', null)
        .maybeSingle();

      if (courseErr) {
        handleRouteError(res, 'courses:detail', courseErr, 'DB_READ_FAILED');
        return;
      }
      if (!rawCourse) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const prof = rawCourse.profiles as { full_name?: string; bio?: string } | null;
      const cat = rawCourse.categories as { name_ar?: string; name_en?: string } | null;
      const course = {
        ...rawCourse,
        teacher_name: prof?.full_name || 'Instructor',
        teacher_bio: prof?.bio || '',
        category_name_ar: cat?.name_ar || '',
        category_name_en: cat?.name_en || '',
      };

      const isOwnerOrAdmin = Boolean(
        req.user && (req.user.id === course.teacher_id || req.user.role === 'admin' || req.user.role === 'super_admin')
      );
      if (course.status !== 'approved' && !isOwnerOrAdmin) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'هذه الدورة غير متاحة للجمهور بعد.',
          overrideEn: 'This course is not publicly available yet.',
        });
        return;
      }
      await admin.from('courses').update({ views_count: (course.views_count || 0) + 1 }).eq('id', courseId);

      const [enrRes, favRes, secRes, lesRes, progRes, quizRes, assignRes, certRes, revRes, resRes] = await Promise.all([
        req.user ? admin.from('enrollments').select('id').eq('student_id', req.user.id).eq('course_id', courseId).maybeSingle() : Promise.resolve({ data: null }),
        req.user ? admin.from('favorites').select('course_id').eq('student_id', req.user.id).eq('course_id', courseId).maybeSingle() : Promise.resolve({ data: null }),
        admin.from('course_sections').select('*').eq('course_id', courseId).order('sort_order', { ascending: true }),
        admin.from('lessons').select('*').eq('course_id', courseId).is('deleted_at', null).order('sort_order', { ascending: true }),
        req.user ? admin.from('lesson_progress').select('lesson_id').eq('student_id', req.user.id) : Promise.resolve({ data: [] }),
        admin.from('quizzes').select('id, title_ar, title_en, passing_score').eq('course_id', courseId),
        admin.from('assignments').select('*').eq('course_id', courseId),
        req.user ? admin.from('certificates').select('*').eq('student_id', req.user.id).eq('course_id', courseId).maybeSingle() : Promise.resolve({ data: null }),
        admin.from('course_reviews').select('*, profiles:student_id(full_name)').eq('course_id', courseId).eq('is_approved', true).order('created_at', { ascending: false }),
        admin.from('course_resources').select('*').eq('course_id', courseId).order('created_at', { ascending: false }),
      ]);

      const isEnrolled = Boolean(enrRes.data);
      const isFavorite = Boolean(favRes.data);
      const completedSet = new Set((progRes.data || []).map((p: { lesson_id: string }) => p.lesson_id));
      const allLessons = lesRes.data || [];

      const structuredSections = (secRes.data || []).map((sec: Record<string, unknown>) => ({
        ...sec,
        lessons: allLessons
          .filter((l: Record<string, unknown>) => l.section_id === sec.id)
          .map((l: Record<string, unknown>) => {
            const unlocked = Boolean(l.is_free_preview) || isEnrolled || isOwnerOrAdmin;
            return {
              id: l.id,
              sectionId: l.section_id,
              titleAr: l.title_ar,
              titleEn: l.title_en,
              contentAr: unlocked ? l.content_ar : '',
              contentEn: unlocked ? l.content_en : '',
              videoProvider: l.video_provider,
              videoUrl: unlocked ? l.video_url : '',
              videoDurationMinutes: l.video_duration_minutes,
              attachmentUrl: unlocked ? l.attachment_url : null,
              resourceUrl: unlocked ? l.resource_url : null,
              isFreePreview: Boolean(l.is_free_preview),
              unlocked,
              completed: completedSet.has(String(l.id)),
              sortOrder: l.sort_order,
            };
          }),
      }));

      const reviews = (revRes.data || []).map((r: Record<string, unknown>) => ({
        ...r,
        student_name: (r.profiles as { full_name?: string } | null)?.full_name || 'Student',
      }));

      const quizIds = (quizRes.data || []).map((q: { id: string }) => q.id);
      const quizQuestionsMap = new Map<string, Array<{ id: string; questionAr: string; questionEn: string; options: string[] }>>();
      if ((isEnrolled || isOwnerOrAdmin) && quizIds.length > 0) {
        const { data: qqRows } = await admin
          .from('quiz_questions')
          .select('id, quiz_id, question_ar, question_en, options_json')
          .in('quiz_id', quizIds);
        for (const qItem of qqRows || []) {
          const qid = String(qItem.quiz_id);
          if (!quizQuestionsMap.has(qid)) quizQuestionsMap.set(qid, []);
          quizQuestionsMap.get(qid)!.push({
            id: String(qItem.id),
            questionAr: String(qItem.question_ar || ''),
            questionEn: String(qItem.question_en || ''),
            options: Array.isArray(qItem.options_json) ? (qItem.options_json as string[]) : [],
          });
        }
      }
      const quizzesWithQuestions = (quizRes.data || []).map((q: Record<string, unknown>) => ({
        ...q,
        questions: quizQuestionsMap.get(String(q.id)) || [],
      }));

      res.json({
        course,
        isEnrolled,
        isFavorite,
        sections: structuredSections,
        quizzes: isEnrolled || isOwnerOrAdmin ? quizzesWithQuestions : [],
        assignments: isEnrolled || isOwnerOrAdmin ? assignRes.data || [] : [],
        certificate: certRes.data || null,
        reviews,
        resources: isEnrolled || isOwnerOrAdmin ? resRes.data || [] : [],
      });
      return;
    }

    const course = db
      .prepare(
        `SELECT c.*, u.full_name as teacher_name, u.bio as teacher_bio,
                cat.name_ar as category_name_ar, cat.name_en as category_name_en
         FROM courses c
         JOIN users u ON u.id = c.teacher_id
         JOIN categories cat ON cat.id = c.category_id
         WHERE c.id = ? AND c.deleted_at IS NULL`
      )
      .get(courseId) as Record<string, unknown> | undefined;

    if (!course) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }

    const isOwnerOrAdmin =
      req.user &&
      (req.user.id === course.teacher_id ||
        req.user.role === 'admin' ||
        req.user.role === 'super_admin');

    if (course.status !== 'approved' && !isOwnerOrAdmin) {
      sendSmartError(res, 403, 'PERMISSION_DENIED', {
        overrideAr: 'هذه الدورة غير متاحة للجمهور بعد.',
        overrideEn: 'This course is not publicly available yet.',
      });
      return;
    }

    db.prepare('UPDATE courses SET views_count = views_count + 1 WHERE id = ?').run(courseId);

    const isEnrolled = req.user
      ? Boolean(
          db
            .prepare('SELECT 1 FROM enrollments WHERE student_id = ? AND course_id = ?')
            .get(req.user.id, courseId)
        )
      : false;

    const isFavorite = req.user
      ? Boolean(
          db
            .prepare('SELECT 1 FROM favorites WHERE student_id = ? AND course_id = ?')
            .get(req.user.id, courseId)
        )
      : false;

    const sections = db
      .prepare('SELECT * FROM course_sections WHERE course_id = ? ORDER BY sort_order ASC')
      .all(courseId) as Array<{ id: string; title_ar: string; title_en: string; sort_order: number }>;

    const allLessons = db
      .prepare('SELECT * FROM lessons WHERE course_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC')
      .all(courseId) as Array<Record<string, unknown>>;

    const completedSet = new Set<string>();
    if (req.user) {
      const completedRows = db
        .prepare(
          'SELECT lp.lesson_id FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id WHERE lp.student_id = ? AND l.course_id = ?'
        )
        .all(req.user.id, courseId) as Array<{ lesson_id: string }>;
      for (const r of completedRows) completedSet.add(r.lesson_id);
    }

    const structuredSections = sections.map((sec) => ({
      ...sec,
      lessons: allLessons
        .filter((l) => l.section_id === sec.id)
        .map((l) => {
          const unlocked = Boolean(l.is_free_preview) || isEnrolled || isOwnerOrAdmin;
          return {
            id: l.id,
            sectionId: l.section_id,
            titleAr: l.title_ar,
            titleEn: l.title_en,
            contentAr: unlocked ? l.content_ar : '',
            contentEn: unlocked ? l.content_en : '',
            videoProvider: l.video_provider,
            videoUrl: unlocked ? l.video_url || '' : '',
            videoDurationMinutes: l.video_duration_minutes,
            attachmentUrl: unlocked ? l.attachment_url : null,
            resourceUrl: unlocked ? l.resource_url || '' : '',
            isFreePreview: Boolean(l.is_free_preview),
            unlocked,
            completed: completedSet.has(String(l.id)),
            sortOrder: l.sort_order,
          };
        }),
    }));

    const quizzes = db.prepare('SELECT id, title_ar, title_en, passing_score FROM quizzes WHERE course_id = ?').all(courseId) as Array<{
      id: string;
      title_ar: string;
      title_en: string;
      passing_score: number;
    }>;

    const quizzesWithQuestions = quizzes.map((q) => {
      const qs = db
        .prepare('SELECT id, question_ar, question_en, options_json FROM quiz_questions WHERE quiz_id = ?')
        .all(q.id) as Array<{ id: string; question_ar: string; question_en: string; options_json: string }>;
      return {
        ...q,
        questions: qs.map((item) => ({
          id: item.id,
          questionAr: item.question_ar,
          questionEn: item.question_en,
          options: JSON.parse(item.options_json) as string[],
        })),
      };
    });

    const assignments = db.prepare('SELECT * FROM assignments WHERE course_id = ?').all(courseId);
    const certificate = req.user
      ? db
          .prepare('SELECT * FROM certificates WHERE student_id = ? AND course_id = ?')
          .get(req.user.id, courseId)
      : null;

    const reviews = db
      .prepare(
        `SELECT cr.*, u.full_name as student_name
         FROM course_reviews cr JOIN users u ON u.id = cr.student_id
         WHERE cr.course_id = ? AND cr.is_approved = 1
         ORDER BY cr.created_at DESC`
      )
      .all(courseId);

    const resources = isEnrolled || isOwnerOrAdmin
      ? db.prepare('SELECT * FROM course_resources WHERE course_id = ? ORDER BY created_at DESC').all(courseId)
      : [];

    res.json({
      course,
      isEnrolled,
      isFavorite,
      sections: structuredSections,
      quizzes: isEnrolled || isOwnerOrAdmin ? quizzesWithQuestions : [],
      assignments: isEnrolled || isOwnerOrAdmin ? assignments : [],
      certificate,
      reviews,
      resources,
    });
  })
);

// Course review submission (enrolled students only)
coursesRouter.post(
  '/courses/:id/reviews',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const courseId = req.params.id;
    const schema = z.object({
      rating: z.number().int().min(1).max(5),
      reviewText: z.string().max(1500).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const cleanReviewText = (await sanitizeUserContent(parsed.data.reviewText.trim())).cleanedText;
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(courseId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: enrolled, error: enrErr } = await admin
        .from('enrollments')
        .select('id')
        .eq('student_id', req.user!.id)
        .eq('course_id', courseId)
        .maybeSingle();
      if (enrErr) {
        handleRouteError(res, 'courses:reviews:checkEnroll', enrErr, 'DB_READ_FAILED');
        return;
      }
      if (!enrolled) {
        sendSmartError(res, 403, 'ENROLLMENT_REQUIRED');
        return;
      }
      const { error: revErr } = await admin.from('course_reviews').upsert(
        {
          course_id: courseId,
          student_id: req.user!.id,
          rating: parsed.data.rating,
          review_text: cleanReviewText,
          is_approved: true,
          updated_at: now,
        },
        { onConflict: 'course_id,student_id' }
      );
      if (revErr) {
        handleRouteError(res, 'courses:reviews:upsert', revErr, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ ok: true });
      return;
    }

    const enrolled = db.prepare('SELECT 1 FROM enrollments WHERE student_id = ? AND course_id = ?').get(req.user!.id, courseId);
    if (!enrolled) {
      sendSmartError(res, 403, 'ENROLLMENT_REQUIRED');
      return;
    }
    db.prepare(`
      INSERT INTO course_reviews (id, course_id, student_id, rating, review_text, is_approved, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(course_id, student_id) DO UPDATE SET
        rating = excluded.rating,
        review_text = excluded.review_text,
        updated_at = excluded.updated_at
    `).run(randomUUID(), courseId, req.user!.id, parsed.data.rating, cleanReviewText, now, now);
    res.status(201).json({ ok: true });
  })
);

// Teacher / Admin creates a course (Draft)
coursesRouter.post(
  '/courses',
  requireAuth,
  requireRoles('teacher', 'admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.user!.role === 'teacher' && req.user!.teacherStatus !== 'approved') {
      sendSmartError(res, 403, 'TEACHER_NOT_APPROVED');
      return;
    }

    const schema = z.object({
      categoryId: z.string().min(1),
      titleAr: z.string().min(3).max(150),
      titleEn: z.string().min(3).max(150),
      descriptionAr: z.string().min(10).max(2000),
      descriptionEn: z.string().min(10).max(2000),
      difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
      language: z.enum(['ar', 'en', 'bilingual']).default('bilingual'),
      priceEgp: z.number().min(0).max(100000).default(0),
      initialSectionTitleAr: z.string().min(2).max(150).optional(),
      initialSectionTitleEn: z.string().min(2).max(150).optional(),
      initialLessonTitleAr: z.string().min(2).max(150).optional(),
      initialLessonTitleEn: z.string().min(2).max(150).optional(),
      initialLessonContentAr: z.string().max(4000).optional(),
      initialLessonContentEn: z.string().max(4000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const [
      titleArRes,
      titleEnRes,
      descArRes,
      descEnRes,
      secArRes,
      secEnRes,
      lesTitleArRes,
      lesTitleEnRes,
      lesContentArRes,
      lesContentEnRes,
    ] = await Promise.all([
      sanitizeUserContent(parsed.data.titleAr.trim()),
      sanitizeUserContent(parsed.data.titleEn.trim()),
      sanitizeUserContent(parsed.data.descriptionAr.trim()),
      sanitizeUserContent(parsed.data.descriptionEn.trim()),
      sanitizeUserContent(parsed.data.initialSectionTitleAr?.trim() || 'الوحدة الأولى'),
      sanitizeUserContent(parsed.data.initialSectionTitleEn?.trim() || 'Module 1'),
      sanitizeUserContent(parsed.data.initialLessonTitleAr?.trim() || 'الدرس الأول'),
      sanitizeUserContent(parsed.data.initialLessonTitleEn?.trim() || 'Lesson 1'),
      sanitizeUserContent(parsed.data.initialLessonContentAr?.trim() || ''),
      sanitizeUserContent(parsed.data.initialLessonContentEn?.trim() || ''),
    ]);

    const courseId = randomUUID();
    const sectionId = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      if (!isUuid(parsed.data.categoryId)) {
        sendSmartError(res, 400, 'VALIDATION_ERROR', {
          overrideAr: 'يرجى اختيار تصنيف صالح للدورة.',
          overrideEn: 'Please select a valid category for the course.',
        });
        return;
      }
      const { error } = await admin.from('courses').insert({
        id: courseId,
        teacher_id: req.user!.id,
        category_id: parsed.data.categoryId,
        title_ar: titleArRes.cleanedText,
        title_en: titleEnRes.cleanedText,
        description_ar: descArRes.cleanedText,
        description_en: descEnRes.cleanedText,
        difficulty: parsed.data.difficulty,
        language: parsed.data.language,
        price_egp: parsed.data.priceEgp,
        status: 'draft',
        is_published: false,
        is_dev_sample: false,
        views_count: 0,
        created_at: now,
        updated_at: now,
      });
      if (error) {
        handleRouteError(res, 'courses:create', error, 'DB_WRITE_FAILED');
        return;
      }
      const { error: secErr } = await admin.from('course_sections').insert({
        id: sectionId,
        course_id: courseId,
        title_ar: secArRes.cleanedText,
        title_en: secEnRes.cleanedText,
        sort_order: 1,
      });
      if (secErr) {
        handleRouteError(res, 'courses:createSection', secErr, 'DB_WRITE_FAILED');
        return;
      }
      if (parsed.data.initialLessonTitleAr || parsed.data.initialLessonTitleEn) {
        const { error: lesErr } = await admin.from('lessons').insert({
          id: randomUUID(),
          section_id: sectionId,
          course_id: courseId,
          title_ar: lesTitleArRes.cleanedText,
          title_en: lesTitleEnRes.cleanedText,
          content_ar: lesContentArRes.cleanedText,
          content_en: lesContentEnRes.cleanedText,
          video_provider: 'local_placeholder',
          video_duration_minutes: 10,
          is_free_preview: true,
          sort_order: 1,
        });
        if (lesErr) {
          handleRouteError(res, 'courses:createInitialLesson', lesErr, 'DB_WRITE_FAILED');
          return;
        }
      }
      recordAuditLog(req.user!.id, 'course_created_draft', 'course', courseId);
      broadcastServerEvent('admin:refresh', { type: 'course_created' }, ['admin', 'super_admin']);
      res.status(201).json({ courseId, status: 'draft' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO courses (id, teacher_id, category_id, title_ar, title_en, description_ar, description_en, difficulty, language, price_egp, status, is_published, is_dev_sample, views_count, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, 0, 0, ?, ?)
      `).run(
        courseId,
        req.user!.id,
        parsed.data.categoryId,
        titleArRes.cleanedText,
        titleEnRes.cleanedText,
        descArRes.cleanedText,
        descEnRes.cleanedText,
        parsed.data.difficulty,
        parsed.data.language,
        parsed.data.priceEgp,
        now,
        now
      );

      db.prepare('INSERT INTO course_sections (id, course_id, title_ar, title_en, sort_order) VALUES (?, ?, ?, ?, 1)').run(
        sectionId,
        courseId,
        secArRes.cleanedText,
        secEnRes.cleanedText
      );

      if (parsed.data.initialLessonTitleAr || parsed.data.initialLessonTitleEn) {
        db.prepare(`
          INSERT INTO lessons (id, section_id, course_id, title_ar, title_en, content_ar, content_en, video_provider, video_duration_minutes, is_free_preview, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'local_placeholder', 10, 1, 1)
        `).run(
          randomUUID(),
          sectionId,
          courseId,
          lesTitleArRes.cleanedText,
          lesTitleEnRes.cleanedText,
          lesContentArRes.cleanedText,
          lesContentEnRes.cleanedText
        );
      }
    });
    tx();

    recordAuditLog(req.user!.id, 'course_created_draft', 'course', courseId);
    broadcastServerEvent('admin:refresh', { type: 'course_created' }, ['admin', 'super_admin']);
    res.status(201).json({ courseId, status: 'draft' });
  })
);

// Teacher adds lesson
coursesRouter.post(
  '/courses/:id/lessons',
  requireAuth,
  requireRoles('teacher', 'teaching_assistant', 'admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const courseId = req.params.id;
    const schema = z.object({
      sectionId: z.string().optional(),
      titleAr: z.string().min(2).max(150),
      titleEn: z.string().min(2).max(150),
      contentAr: z.string().max(4000).default(''),
      contentEn: z.string().max(4000).default(''),
      durationMinutes: z.number().int().min(1).max(300).default(10),
      isFreePreview: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const [titleArRes, titleEnRes, contentArRes, contentEnRes] = await Promise.all([
      sanitizeUserContent(parsed.data.titleAr.trim()),
      sanitizeUserContent(parsed.data.titleEn.trim()),
      sanitizeUserContent(parsed.data.contentAr.trim()),
      sanitizeUserContent(parsed.data.contentEn.trim()),
    ]);

    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(courseId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: course, error: findErr } = await admin.from('courses').select('teacher_id').eq('id', courseId).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'courses:lessons:findCourse', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!course) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      if (req.user!.role === 'teacher' && course.teacher_id !== req.user!.id) {
        sendSmartError(res, 403, 'PERMISSION_DENIED');
        return;
      }
      let sectionId = parsed.data.sectionId;
      if (!sectionId) {
        const { data: sec } = await admin.from('course_sections').select('id').eq('course_id', courseId).limit(1).maybeSingle();
        if (sec) sectionId = sec.id;
        else {
          sectionId = randomUUID();
          const { error: secErr } = await admin.from('course_sections').insert({ id: sectionId, course_id: courseId, title_ar: 'الوحدة الأولى', title_en: 'Module 1', sort_order: 1 });
          if (secErr) {
            handleRouteError(res, 'courses:lessons:createSection', secErr, 'DB_WRITE_FAILED');
            return;
          }
        }
      }
      const { count } = await admin.from('lessons').select('id', { count: 'exact', head: true }).eq('section_id', sectionId);
      const lessonId = randomUUID();
      const { error: lesErr } = await admin.from('lessons').insert({
        id: lessonId,
        section_id: sectionId,
        course_id: courseId,
        title_ar: titleArRes.cleanedText,
        title_en: titleEnRes.cleanedText,
        content_ar: contentArRes.cleanedText,
        content_en: contentEnRes.cleanedText,
        video_provider: 'local_placeholder',
        video_duration_minutes: parsed.data.durationMinutes,
        is_free_preview: parsed.data.isFreePreview,
        sort_order: (count || 0) + 1,
      });
      if (lesErr) {
        handleRouteError(res, 'courses:lessons:create', lesErr, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ lessonId });
      return;
    }

    const course = db.prepare('SELECT teacher_id FROM courses WHERE id = ? AND deleted_at IS NULL').get(courseId) as
      | { teacher_id: string }
      | undefined;
    if (!course) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    if (req.user!.role === 'teacher' && course.teacher_id !== req.user!.id) {
      sendSmartError(res, 403, 'PERMISSION_DENIED');
      return;
    }

    let sectionId = parsed.data.sectionId;
    if (!sectionId) {
      const existingSec = db
        .prepare('SELECT id FROM course_sections WHERE course_id = ? ORDER BY sort_order ASC LIMIT 1')
        .get(courseId) as { id: string } | undefined;
      if (existingSec) {
        sectionId = existingSec.id;
      } else {
        sectionId = randomUUID();
        db.prepare('INSERT INTO course_sections (id, course_id, title_ar, title_en, sort_order) VALUES (?, ?, ?, ?, 1)').run(
          sectionId,
          courseId,
          'الوحدة الأولى',
          'Module 1'
        );
      }
    }

    const count = (
      db.prepare('SELECT COUNT(*) as c FROM lessons WHERE section_id = ? AND deleted_at IS NULL').get(sectionId) as { c: number }
    ).c;
    const lessonId = randomUUID();
    db.prepare(`
      INSERT INTO lessons (id, section_id, course_id, title_ar, title_en, content_ar, content_en, video_provider, video_duration_minutes, is_free_preview, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'local_placeholder', ?, ?, ?)
    `).run(
      lessonId,
      sectionId,
      courseId,
      titleArRes.cleanedText,
      titleEnRes.cleanedText,
      contentArRes.cleanedText,
      contentEnRes.cleanedText,
      parsed.data.durationMinutes,
      parsed.data.isFreePreview ? 1 : 0,
      count + 1
    );

    res.status(201).json({ lessonId });
  })
);

// Teacher submits draft for admin review
coursesRouter.post(
  '/courses/:id/submit-review',
  requireAuth,
  requireRoles('teacher', 'admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: course, error: findErr } = await admin.from('courses').select('id, teacher_id').eq('id', req.params.id).maybeSingle();
      if (findErr) {
        handleRouteError(res, 'courses:submitReview:find', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!course) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      if (req.user!.role === 'teacher' && course.teacher_id !== req.user!.id) {
        sendSmartError(res, 403, 'PERMISSION_DENIED');
        return;
      }
      const { error: updErr } = await admin.from('courses').update({ status: 'pending_review', updated_at: now }).eq('id', course.id);
      if (updErr) {
        handleRouteError(res, 'courses:submitReview:update', updErr, 'DB_WRITE_FAILED');
        return;
      }
      recordAuditLog(req.user!.id, 'course_submitted_review', 'course', course.id);
      broadcastServerEvent('admin:refresh', { type: 'course_review_submitted' }, ['admin', 'super_admin']);
      res.json({ ok: true, status: 'pending_review' });
      return;
    }

    const course = db.prepare('SELECT id, teacher_id, status FROM courses WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
      | { id: string; teacher_id: string; status: string }
      | undefined;
    if (!course) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    if (req.user!.role === 'teacher' && course.teacher_id !== req.user!.id) {
      sendSmartError(res, 403, 'PERMISSION_DENIED');
      return;
    }

    db.prepare("UPDATE courses SET status = 'pending_review', updated_at = ? WHERE id = ?").run(now, course.id);
    recordAuditLog(req.user!.id, 'course_submitted_review', 'course', course.id);
    broadcastServerEvent('admin:refresh', { type: 'course_review_submitted' }, ['admin', 'super_admin']);
    res.json({ ok: true, status: 'pending_review' });
  })
);

// Student enrolls in a course
coursesRouter.post(
  '/courses/:id/enroll',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: course, error: findErr } = await admin
        .from('courses')
        .select('id, title_ar, title_en, price_egp, status')
        .eq('id', req.params.id)
        .is('deleted_at', null)
        .maybeSingle();
      if (findErr) {
        handleRouteError(res, 'courses:enroll:find', findErr, 'DB_READ_FAILED');
        return;
      }
      if (!course || course.status !== 'approved') {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: existing, error: exErr } = await admin
        .from('enrollments')
        .select('id')
        .eq('student_id', req.user!.id)
        .eq('course_id', course.id)
        .maybeSingle();
      if (exErr) {
        handleRouteError(res, 'courses:enroll:check', exErr, 'DB_READ_FAILED');
        return;
      }
      if (existing) {
        res.json({ enrolled: true, message: 'Already enrolled' });
        return;
      }
      if (Number(course.price_egp) > 0) {
        const orderId = randomUUID();
        const { error: orderErr } = await admin.from('orders').insert({
          id: orderId,
          user_id: req.user!.id,
          course_id: course.id,
          total_egp: course.price_egp,
          currency: 'EGP',
          status: 'pending',
          is_test_mode: true,
          idempotency_key: `${req.user!.id}:${course.id}:${Date.now()}`,
          created_at: now,
        });
        if (orderErr) {
          handleRouteError(res, 'courses:enroll:createOrder', orderErr, 'DB_WRITE_FAILED');
          return;
        }
        const { error: itemErr } = await admin.from('order_items').insert({
          id: randomUUID(),
          order_id: orderId,
          course_id: course.id,
          price_egp: course.price_egp,
        });
        if (itemErr) {
          handleRouteError(res, 'courses:enroll:createOrderItem', itemErr, 'DB_WRITE_FAILED');
          return;
        }
        res.status(202).json({
          enrolled: false,
          paymentRequiredFuture: true,
          orderId,
          priceEgp: course.price_egp,
          messageAr: 'هذه الدورة مدفوعة (EGP). معالجة الدفع غير مفعّلة حالياً وتم تسجيل طلب قيد الانتظار بدون أي خصم مالي.',
          messageEn: 'This course has an EGP price. Payment processing is inactive; a pending order record was saved without charging any card.',
        });
        return;
      }
      const { error: insErr } = await admin.from('enrollments').upsert(
        {
          id: randomUUID(),
          student_id: req.user!.id,
          course_id: course.id,
          access_type: 'free',
          enrolled_at: now,
        },
        { onConflict: 'student_id,course_id' }
      );
      if (insErr) {
        handleRouteError(res, 'courses:enroll:insert', insErr, 'DB_WRITE_FAILED');
        return;
      }
      createNotification(
        req.user!.id,
        'تم التسجيل في الدورة',
        'Course Enrolled',
        `تم تسجيلك بنجاح في ${course.title_ar}`,
        `You are now enrolled in ${course.title_en}`
      );
      broadcastServerEvent('admin:refresh', { type: 'enrollment_created' }, ['admin', 'super_admin']);
      res.status(201).json({ enrolled: true });
      return;
    }

    const course = db
      .prepare('SELECT id, title_ar, title_en, price_egp, status FROM courses WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as
      | { id: string; title_ar: string; title_en: string; price_egp: number; status: string }
      | undefined;
    if (!course || course.status !== 'approved') {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }

    const existing = db
      .prepare('SELECT id FROM enrollments WHERE student_id = ? AND course_id = ?')
      .get(req.user!.id, course.id);
    if (existing) {
      res.json({ enrolled: true, message: 'Already enrolled' });
      return;
    }

    if (course.price_egp > 0) {
      const orderId = randomUUID();
      db.prepare(`
        INSERT INTO orders (id, user_id, course_id, total_egp, currency, status, is_test_mode, idempotency_key, created_at)
        VALUES (?, ?, ?, ?, 'EGP', 'pending', 1, ?, ?)
      `).run(orderId, req.user!.id, course.id, course.price_egp, `${req.user!.id}:${course.id}:${Date.now()}`, now);

      res.status(202).json({
        enrolled: false,
        paymentRequiredFuture: true,
        orderId,
        priceEgp: course.price_egp,
        messageAr: 'هذه الدورة مدفوعة (EGP). معالجة الدفع الحقيقية غير مفعّلة وتم إنشاء سجل طلب قيد الانتظار بدون خصم مالي.',
        messageEn: 'This course has an EGP price. Payment processing is not active; a pending order record was created without charging any card.',
      });
      return;
    }

    db.prepare('INSERT INTO enrollments (id, student_id, course_id, access_type, enrolled_at) VALUES (?, ?, ?, ?, ?)').run(
      randomUUID(),
      req.user!.id,
      course.id,
      'free',
      now
    );

    createNotification(
      req.user!.id,
      'تم التسجيل في الدورة',
      'Course Enrolled',
      `تم تسجيلك بنجاح في ${course.title_ar}`,
      `You are now enrolled in ${course.title_en}`
    );
    broadcastServerEvent('admin:refresh', { type: 'enrollment_created' }, ['admin', 'super_admin']);
    res.status(201).json({ enrolled: true });
  })
);

// Toggle favorite
coursesRouter.post(
  '/courses/:id/favorite',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: existing, error: findErr } = await admin
        .from('favorites')
        .select('course_id')
        .eq('student_id', req.user!.id)
        .eq('course_id', req.params.id)
        .maybeSingle();
      if (findErr) {
        handleRouteError(res, 'courses:favorite:check', findErr, 'DB_READ_FAILED');
        return;
      }
      if (existing) {
        const { error: delErr } = await admin.from('favorites').delete().eq('student_id', req.user!.id).eq('course_id', req.params.id);
        if (delErr) {
          handleRouteError(res, 'courses:favorite:delete', delErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ isFavorite: false });
      } else {
        const { error: insErr } = await admin.from('favorites').insert({ student_id: req.user!.id, course_id: req.params.id, created_at: new Date().toISOString() });
        if (insErr) {
          handleRouteError(res, 'courses:favorite:insert', insErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ isFavorite: true });
      }
      return;
    }
    const existing = db
      .prepare('SELECT 1 FROM favorites WHERE student_id = ? AND course_id = ?')
      .get(req.user!.id, req.params.id);
    if (existing) {
      db.prepare('DELETE FROM favorites WHERE student_id = ? AND course_id = ?').run(req.user!.id, req.params.id);
      res.json({ isFavorite: false });
    } else {
      db.prepare('INSERT INTO favorites (student_id, course_id, created_at) VALUES (?, ?, ?)').run(
        req.user!.id,
        req.params.id,
        new Date().toISOString()
      );
      res.json({ isFavorite: true });
    }
  })
);

// Complete lesson + server-verified XP + auto certificate if all lessons complete
coursesRouter.post(
  '/lessons/:lessonId/complete',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.lessonId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: lesson, error: lesErr } = await admin
        .from('lessons')
        .select('id, course_id, title_ar, title_en')
        .eq('id', req.params.lessonId)
        .is('deleted_at', null)
        .maybeSingle();
      if (lesErr) {
        handleRouteError(res, 'lessons:complete:find', lesErr, 'DB_READ_FAILED');
        return;
      }
      if (!lesson) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: enrolled, error: enrErr } = await admin
        .from('enrollments')
        .select('id')
        .eq('student_id', req.user!.id)
        .eq('course_id', lesson.course_id)
        .maybeSingle();
      if (enrErr) {
        handleRouteError(res, 'lessons:complete:checkEnroll', enrErr, 'DB_READ_FAILED');
        return;
      }
      if (!enrolled) {
        sendSmartError(res, 403, 'ENROLLMENT_REQUIRED');
        return;
      }
      const { error: progErr } = await admin
        .from('lesson_progress')
        .upsert({ student_id: req.user!.id, lesson_id: lesson.id, completed_at: now }, { onConflict: 'student_id,lesson_id' });
      if (progErr) {
        handleRouteError(res, 'lessons:complete:upsertProgress', progErr, 'DB_WRITE_FAILED');
        return;
      }
      const xpAwarded = await awardXpServerSide(req.user!.id, 'lesson_complete', 25, lesson.id, `إكمال درس: ${lesson.title_ar}`, `Completed lesson: ${lesson.title_en}`);
      const { data: achFirst } = await admin.from('achievements').select('id').eq('code', 'first_lesson').maybeSingle();
      if (achFirst?.id) {
        await admin
          .from('student_achievements')
          .upsert({ student_id: req.user!.id, achievement_id: achFirst.id, unlocked_at: now }, { onConflict: 'student_id,achievement_id' });
      }
      const { data: courseLessons } = await admin.from('lessons').select('id').eq('course_id', lesson.course_id).is('deleted_at', null);
      const lessonIds = (courseLessons || []).map((l: { id: string }) => l.id);
      const { count: completedLessons } = await admin
        .from('lesson_progress')
        .select('lesson_id', { count: 'exact', head: true })
        .eq('student_id', req.user!.id)
        .in('lesson_id', lessonIds.length ? lessonIds : ['00000000-0000-0000-0000-000000000000']);

      let certificateIssued = false;
      if (lessonIds.length > 0 && (completedLessons || 0) >= lessonIds.length) {
        const { data: existingCert } = await admin
          .from('certificates')
          .select('id')
          .eq('student_id', req.user!.id)
          .eq('course_id', lesson.course_id)
          .maybeSingle();
        if (!existingCert) {
          const { error: certErr } = await admin.from('certificates').insert({
            id: randomUUID(),
            student_id: req.user!.id,
            course_id: lesson.course_id,
            certificate_code: `EDU-${randomUUID().slice(0, 8).toUpperCase()}`,
            issued_at: now,
          });
          if (!certErr) {
            await awardXpServerSide(req.user!.id, 'course_complete', 100, lesson.course_id, 'إتمام دورة تعليمية بالكامل', 'Completed full course');
            certificateIssued = true;
          }
        }
      }
      res.json({
        completed: true,
        xpAwarded: xpAwarded ? 25 : 0,
        completedLessons: completedLessons || 0,
        totalLessons: lessonIds.length,
        certificateIssued,
      });
      return;
    }

    const lesson = db.prepare('SELECT id, course_id, title_ar, title_en FROM lessons WHERE id = ? AND deleted_at IS NULL').get(req.params.lessonId) as
      | { id: string; course_id: string; title_ar: string; title_en: string }
      | undefined;
    if (!lesson) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }

    const enrolled = db
      .prepare('SELECT 1 FROM enrollments WHERE student_id = ? AND course_id = ?')
      .get(req.user!.id, lesson.course_id);
    if (!enrolled) {
      sendSmartError(res, 403, 'ENROLLMENT_REQUIRED');
      return;
    }

    db.prepare('INSERT OR IGNORE INTO lesson_progress (student_id, lesson_id, completed_at) VALUES (?, ?, ?)').run(
      req.user!.id,
      lesson.id,
      now
    );

    const xpAwarded = awardXpServerSide(
      req.user!.id,
      'lesson_complete',
      25,
      lesson.id,
      `إكمال درس: ${lesson.title_ar}`,
      `Completed lesson: ${lesson.title_en}`
    );

    db.prepare('INSERT OR IGNORE INTO student_achievements (student_id, achievement_id, unlocked_at) VALUES (?, ?, ?)').run(
      req.user!.id,
      'ach-1',
      now
    );

    const totalLessons = (
      db.prepare('SELECT COUNT(*) as c FROM lessons WHERE course_id = ? AND deleted_at IS NULL').get(lesson.course_id) as { c: number }
    ).c;
    const completedLessons = (
      db
        .prepare(
          'SELECT COUNT(*) as c FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id WHERE lp.student_id = ? AND l.course_id = ? AND l.deleted_at IS NULL'
        )
        .get(req.user!.id, lesson.course_id) as { c: number }
    ).c;

    let certificateIssued = false;
    if (totalLessons > 0 && completedLessons >= totalLessons) {
      const existingCert = db
        .prepare('SELECT id FROM certificates WHERE student_id = ? AND course_id = ?')
        .get(req.user!.id, lesson.course_id);
      if (!existingCert) {
        const certCode = `EDU-${randomUUID().slice(0, 8).toUpperCase()}`;
        db.prepare('INSERT INTO certificates (id, student_id, course_id, certificate_code, issued_at) VALUES (?, ?, ?, ?, ?)').run(
          randomUUID(),
          req.user!.id,
          lesson.course_id,
          certCode,
          now
        );
        awardXpServerSide(
          req.user!.id,
          'course_complete',
          100,
          lesson.course_id,
          'إتمام دورة تعليمية بالكامل',
          'Completed full course'
        );
        certificateIssued = true;
      }
    }

    res.json({
      completed: true,
      xpAwarded: xpAwarded ? 25 : 0,
      completedLessons,
      totalLessons,
      certificateIssued,
    });
  })
);

// Submit quiz + server-side grading + XP
coursesRouter.post(
  '/quizzes/:quizId/attempt',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      answers: z.record(z.string(), z.number().int().min(0)),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.quizId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: quiz, error: qErr } = await admin
        .from('quizzes')
        .select('id, course_id, title_ar, title_en, passing_score')
        .eq('id', req.params.quizId)
        .maybeSingle();
      if (qErr) {
        handleRouteError(res, 'quizzes:attempt:findQuiz', qErr, 'DB_READ_FAILED');
        return;
      }
      if (!quiz) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: questions, error: qqErr } = await admin
        .from('quiz_questions')
        .select('id, correct_index')
        .eq('quiz_id', quiz.id);
      if (qqErr) {
        handleRouteError(res, 'quizzes:attempt:findQuestions', qqErr, 'DB_READ_FAILED');
        return;
      }
      if (!questions || questions.length === 0) {
        sendSmartError(res, 400, 'NOT_FOUND', {
          overrideAr: 'لا يحتوي هذا الاختبار على أسئلة بعد.',
          overrideEn: 'This quiz does not have any questions yet.',
        });
        return;
      }
      let correct = 0;
      for (const q of questions) {
        if (parsed.data.answers[String(q.id)] === Number(q.correct_index)) correct += 1;
      }
      const scorePercent = Math.round((correct / questions.length) * 100);
      const passed = scorePercent >= Number(quiz.passing_score || 60);

      const { error: insErr } = await admin.from('quiz_attempts').insert({
        id: randomUUID(),
        quiz_id: quiz.id,
        student_id: req.user!.id,
        score_percent: scorePercent,
        passed,
        attempted_at: now,
      });
      if (insErr) {
        handleRouteError(res, 'quizzes:attempt:insert', insErr, 'DB_WRITE_FAILED');
        return;
      }

      let xpAwarded = 0;
      if (passed) {
        const awarded = await awardXpServerSide(
          req.user!.id,
          'quiz_passed',
          50,
          quiz.id,
          `اجتياز اختبار: ${quiz.title_ar}`,
          `Passed quiz: ${quiz.title_en}`
        );
        if (awarded) xpAwarded = 50;
        const { data: achQuiz } = await admin.from('achievements').select('id').eq('code', 'quiz_ace').maybeSingle();
        if (achQuiz?.id) {
          await admin
            .from('student_achievements')
            .upsert({ student_id: req.user!.id, achievement_id: achQuiz.id, unlocked_at: now }, { onConflict: 'student_id,achievement_id' });
        }
      }

      res.json({ scorePercent, passed, correct, total: questions.length, xpAwarded });
      return;
    }

    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(req.params.quizId) as
      | { id: string; course_id: string; title_ar: string; title_en: string; passing_score: number }
      | undefined;
    if (!quiz) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }

    const questions = db
      .prepare('SELECT id, correct_index FROM quiz_questions WHERE quiz_id = ?')
      .all(quiz.id) as Array<{ id: string; correct_index: number }>;

    if (questions.length === 0) {
      sendSmartError(res, 400, 'NOT_FOUND', {
        overrideAr: 'لا يحتوي هذا الاختبار على أسئلة بعد.',
        overrideEn: 'This quiz does not have any questions yet.',
      });
      return;
    }

    let correct = 0;
    for (const q of questions) {
      if (parsed.data.answers[q.id] === q.correct_index) correct += 1;
    }
    const scorePercent = Math.round((correct / questions.length) * 100);
    const passed = scorePercent >= quiz.passing_score;

    db.prepare('INSERT INTO quiz_attempts (id, quiz_id, student_id, score_percent, passed, attempted_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      randomUUID(),
      quiz.id,
      req.user!.id,
      scorePercent,
      passed ? 1 : 0,
      now
    );

    let xpAwarded = 0;
    if (passed) {
      const awarded = await awardXpServerSide(
        req.user!.id,
        'quiz_passed',
        50,
        quiz.id,
        `اجتياز اختبار: ${quiz.title_ar}`,
        `Passed quiz: ${quiz.title_en}`
      );
      if (awarded) xpAwarded = 50;
      db.prepare('INSERT OR IGNORE INTO student_achievements (student_id, achievement_id, unlocked_at) VALUES (?, ?, ?)').run(
        req.user!.id,
        'ach-2',
        now
      );
    }

    res.json({ scorePercent, passed, correct, total: questions.length, xpAwarded });
  })
);

// Submit assignment
coursesRouter.post(
  '/assignments/:assignmentId/submit',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ submissionText: z.string().min(5).max(5000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const cleanText = (await sanitizeUserContent(parsed.data.submissionText.trim())).cleanedText;
    const subId = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.assignmentId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error } = await admin.from('assignment_submissions').insert({
        id: subId,
        assignment_id: req.params.assignmentId,
        student_id: req.user!.id,
        submission_text: cleanText,
        submitted_at: now,
      });
      if (error) {
        handleRouteError(res, 'assignments:submit', error, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ submissionId: subId });
      return;
    }
    db.prepare(
      'INSERT INTO assignment_submissions (id, assignment_id, student_id, submission_text, submitted_at) VALUES (?, ?, ?, ?, ?)'
    ).run(subId, req.params.assignmentId, req.user!.id, cleanText, now);
    res.status(201).json({ submissionId: subId });
  })
);

// Student enrolled courses, favorites, certificates
coursesRouter.get(
  '/student/learning-overview',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const [enrRes, favRes, certRes] = await Promise.all([
        admin
          .from('enrollments')
          .select('enrolled_at, access_type, courses:course_id(*, profiles:teacher_id(full_name))')
          .eq('student_id', req.user!.id)
          .order('enrolled_at', { ascending: false }),
        admin
          .from('favorites')
          .select('courses:course_id(*, profiles:teacher_id(full_name))')
          .eq('student_id', req.user!.id),
        admin
          .from('certificates')
          .select('*, courses:course_id(title_ar, title_en)')
          .eq('student_id', req.user!.id),
      ]);

      const enrolledCourses = [];
      for (const e of enrRes.data || []) {
        const c = (Array.isArray(e.courses) ? e.courses[0] : e.courses) as unknown as Record<string, unknown> | null;
        if (!c || c.deleted_at) continue;
        const { data: lesRows } = await admin.from('lessons').select('id').eq('course_id', c.id as string).is('deleted_at', null);
        const ids = (lesRows || []).map((l: { id: string }) => l.id);
        const { count: completedLessons } = await admin
          .from('lesson_progress')
          .select('lesson_id', { count: 'exact', head: true })
          .eq('student_id', req.user!.id)
          .in('lesson_id', ids.length ? ids : ['none']);
        enrolledCourses.push({
          ...c,
          enrolled_at: e.enrolled_at,
          access_type: e.access_type,
          teacher_name: (c.profiles as { full_name?: string } | null)?.full_name || 'Instructor',
          total_lessons: ids.length,
          completed_lessons: completedLessons || 0,
        });
      }

      const favorites = (favRes.data || [])
        .map((f: Record<string, unknown>) => f.courses as Record<string, unknown> | null)
        .filter((c): c is Record<string, unknown> => Boolean(c && !c.deleted_at))
        .map((c) => ({ ...c, teacher_name: (c.profiles as { full_name?: string } | null)?.full_name || 'Instructor' }));

      const certificates = (certRes.data || []).map((cert: Record<string, unknown>) => ({
        ...cert,
        title_ar: (cert.courses as { title_ar?: string } | null)?.title_ar || '',
        title_en: (cert.courses as { title_en?: string } | null)?.title_en || '',
      }));

      res.json({ enrolledCourses, favorites, certificates });
      return;
    }

    const enrolledCourses = db
      .prepare(
        `SELECT c.*, e.enrolled_at, e.access_type, u.full_name as teacher_name,
                (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.deleted_at IS NULL) as total_lessons,
                (SELECT COUNT(*) FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id WHERE lp.student_id = e.student_id AND l.course_id = c.id AND l.deleted_at IS NULL) as completed_lessons
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
         JOIN users u ON u.id = c.teacher_id
         WHERE e.student_id = ? AND c.deleted_at IS NULL
         ORDER BY e.enrolled_at DESC`
      )
      .all(req.user!.id);

    const favorites = db
      .prepare(
        `SELECT c.*, u.full_name as teacher_name
         FROM favorites f
         JOIN courses c ON c.id = f.course_id
         JOIN users u ON u.id = c.teacher_id
         WHERE f.student_id = ? AND c.deleted_at IS NULL`
      )
      .all(req.user!.id);

    const certificates = db
      .prepare(
        `SELECT cert.*, c.title_ar, c.title_en
         FROM certificates cert
         JOIN courses c ON c.id = cert.course_id
         WHERE cert.student_id = ?`
      )
      .all(req.user!.id);

    res.json({ enrolledCourses, favorites, certificates });
  })
);

// Teacher analytics
coursesRouter.get(
  '/teacher/overview',
  requireAuth,
  requireRoles('teacher', 'admin', 'super_admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: coursesData } = await admin
        .from('courses')
        .select('*')
        .eq('teacher_id', req.user!.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      const courses = [];
      for (const c of coursesData || []) {
        const [stRes, lesRes] = await Promise.all([
          admin.from('enrollments').select('id', { count: 'exact', head: true }).eq('course_id', c.id),
          admin.from('lessons').select('id', { count: 'exact', head: true }).eq('course_id', c.id).is('deleted_at', null),
        ]);
        courses.push({ ...c, students_count: stRes.count || 0, lessons_count: lesRes.count || 0 });
      }
      res.json({ courses, pendingSubmissions: [], ledgerEntries: [] });
      return;
    }

    const courses = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) as students_count,
                (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.deleted_at IS NULL) as lessons_count
         FROM courses c
         WHERE c.teacher_id = ? AND c.deleted_at IS NULL
         ORDER BY c.created_at DESC`
      )
      .all(req.user!.id);

    const pendingSubmissions = db
      .prepare(
        `SELECT s.*, a.title_ar as assignment_title_ar, a.title_en as assignment_title_en, u.full_name as student_name
         FROM assignment_submissions s
         JOIN assignments a ON a.id = s.assignment_id
         JOIN courses c ON c.id = a.course_id
         JOIN users u ON u.id = s.student_id
         WHERE c.teacher_id = ?
         ORDER BY s.submitted_at DESC`
      )
      .all(req.user!.id);

    const ledgerEntries = db
      .prepare('SELECT * FROM financial_ledger WHERE teacher_id = ? ORDER BY created_at DESC')
      .all(req.user!.id);

    res.json({ courses, pendingSubmissions, ledgerEntries });
  })
);
