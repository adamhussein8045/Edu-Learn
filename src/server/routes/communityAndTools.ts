import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db';
import { getSupabaseAdmin } from '../supabase';
import { asyncHandler } from '../asyncHandler';
import {
  requireAuth,
  optionalAuth,
  awardXpServerSide,
  type AuthedRequest,
} from '../auth';
import { sanitizeUserContent } from '../moderation';
import { UPLOAD_POLICIES } from '../../shared/errorCatalog';
import {
  handleRouteError,
  sendSmartError,
  sendZodValidationError,
  UnsupportedUploadTypeError,
  wrapMulterUpload,
} from '../errorHandler';
import { isUuid } from '../../shared/authHelpers';
import { computeNextReview, type ReviewRating } from '../../shared/spacedRepetition';
import { analyzeSmartProgress, getLevelFromXp, rankRoadmapsByInterests } from '../../shared/xpAndProgress';

export const communityRouter = Router();

const UPLOAD_DIR = path.resolve(process.cwd(), process.env.STORAGE_UPLOAD_DIR || './uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const projectUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.pdf'].includes(ext) ? ext : '.png';
      cb(null, `proj-${randomUUID()}${safeExt}`);
    },
  }),
  limits: { fileSize: UPLOAD_POLICIES.PROJECT_ATTACHMENT.maxBytes },
  fileFilter: (_req, file, cb) => {
    if (UPLOAD_POLICIES.PROJECT_ATTACHMENT.acceptedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new UnsupportedUploadTypeError(UPLOAD_POLICIES.PROJECT_ATTACHMENT));
    }
  },
});

async function unlockAchievementByCodeSupabase(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  studentId: string,
  code: string,
  unlockedAt: string,
  context: string
): Promise<{ error: unknown | null }> {
  const { data: ach, error: achErr } = await admin
    .from('achievements')
    .select('id')
    .eq('code', code)
    .maybeSingle();
  if (achErr) {
    return { error: achErr };
  }
  if (!ach) {
    return { error: null };
  }
  const { error: upErr } = await admin.from('student_achievements').upsert(
    {
      student_id: studentId,
      achievement_id: ach.id,
      unlocked_at: unlockedAt,
    },
    { onConflict: 'student_id,achievement_id', ignoreDuplicates: true }
  );
  if (upErr) {
    console.warn(`[EduLearn Unlock Achievement Warning] ${context}:`, upErr);
  }
  return { error: upErr };
}

// Friends & Messaging routes are handled by ./messaging.ts

// ==========================================
// SMART FLASHCARDS (MANUAL + SM-2, NO AI)
// ==========================================
communityRouter.get(
  '/flashcards/decks',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    if (admin) {
      const { data: decks, error: decksErr } = await admin
        .from('flashcard_decks')
        .select('*')
        .eq('user_id', req.user!.id)
        .order('created_at', { ascending: false });
      if (decksErr) {
        handleRouteError(res, 'flashcards:listDecks', decksErr, 'DB_READ_FAILED');
        return;
      }

      const deckRows = decks || [];
      const deckIds = deckRows.map((d) => d.id);
      let cards: Array<{ deck_id: string; next_review_at: string }> = [];
      if (deckIds.length > 0) {
        const { data: cardRows, error: cardsErr } = await admin
          .from('flashcards')
          .select('deck_id, next_review_at')
          .in('deck_id', deckIds);
        if (cardsErr) {
          handleRouteError(res, 'flashcards:listDeckCards', cardsErr, 'DB_READ_FAILED');
          return;
        }
        cards = (cardRows || []) as Array<{ deck_id: string; next_review_at: string }>;
      }

      const enriched = deckRows.map((d) => {
        const deckCards = cards.filter((c) => c.deck_id === d.id);
        const dueCount = deckCards.filter((c) => c.next_review_at <= nowIso).length;
        return {
          ...d,
          cards_count: deckCards.length,
          due_count: dueCount,
        };
      });
      res.json({ decks: enriched });
      return;
    }

    const decks = db
      .prepare(
        `SELECT d.*,
                (SELECT COUNT(*) FROM flashcards f WHERE f.deck_id = d.id) as cards_count,
                (SELECT COUNT(*) FROM flashcards f WHERE f.deck_id = d.id AND f.next_review_at <= ?) as due_count
         FROM flashcard_decks d
         WHERE d.user_id = ?
         ORDER BY d.created_at DESC`
      )
      .all(nowIso, req.user!.id);
    res.json({ decks });
  })
);

communityRouter.post(
  '/flashcards/decks',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().min(2).max(120),
      subject: z.string().max(80).default(''),
      courseId: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const deckId = randomUUID();
    const now = new Date().toISOString();
    const courseId = parsed.data.courseId?.trim() || null;

    const admin = getSupabaseAdmin();
    if (admin) {
      if (courseId && !isUuid(courseId)) {
        sendSmartError(res, 400, 'VALIDATION_ERROR', {
          overrideAr: 'معرّف الدورة المحدد غير صالح.',
          overrideEn: 'The specified course ID is invalid.',
        });
        return;
      }
      const { error } = await admin.from('flashcard_decks').insert({
        id: deckId,
        user_id: req.user!.id,
        course_id: courseId,
        subject: parsed.data.subject.trim(),
        title: parsed.data.title.trim(),
        created_at: now,
      });
      if (error) {
        handleRouteError(res, 'flashcards:createDeck', error, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ deckId });
      return;
    }

    db.prepare('INSERT INTO flashcard_decks (id, user_id, course_id, subject, title, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      deckId,
      req.user!.id,
      courseId,
      parsed.data.subject.trim(),
      parsed.data.title.trim(),
      now
    );
    res.status(201).json({ deckId });
  })
);

communityRouter.get(
  '/flashcards/decks/:deckId/cards',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.deckId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: deck, error: deckErr } = await admin
        .from('flashcard_decks')
        .select('*')
        .eq('id', req.params.deckId)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (deckErr) {
        handleRouteError(res, 'flashcards:getDeck', deckErr, 'DB_READ_FAILED');
        return;
      }
      if (!deck) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: cards, error: cardsErr } = await admin
        .from('flashcards')
        .select('*')
        .eq('deck_id', req.params.deckId)
        .order('created_at', { ascending: true });
      if (cardsErr) {
        handleRouteError(res, 'flashcards:getCards', cardsErr, 'DB_READ_FAILED');
        return;
      }
      res.json({ deck, cards: cards || [] });
      return;
    }

    const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(req.params.deckId, req.user!.id);
    if (!deck) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    const cards = db.prepare('SELECT * FROM flashcards WHERE deck_id = ? ORDER BY created_at ASC').all(req.params.deckId);
    res.json({ deck, cards });
  })
);

communityRouter.post(
  '/flashcards/decks/:deckId/cards',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      front: z.string().min(1).max(1000),
      back: z.string().min(1).max(2000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const cardId = randomUUID();
    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      if (!isUuid(req.params.deckId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: deck, error: deckErr } = await admin
        .from('flashcard_decks')
        .select('id')
        .eq('id', req.params.deckId)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (deckErr) {
        handleRouteError(res, 'flashcards:createCardDeckLookup', deckErr, 'DB_READ_FAILED');
        return;
      }
      if (!deck) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error: insErr } = await admin.from('flashcards').insert({
        id: cardId,
        deck_id: req.params.deckId,
        front: parsed.data.front.trim(),
        back: parsed.data.back.trim(),
        repetitions: 0,
        interval_days: 0,
        ease_factor: 2.5,
        next_review_at: now,
        created_at: now,
      });
      if (insErr) {
        handleRouteError(res, 'flashcards:createCard', insErr, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ cardId });
      return;
    }

    const deck = db.prepare('SELECT id FROM flashcard_decks WHERE id = ? AND user_id = ?').get(req.params.deckId, req.user!.id);
    if (!deck) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    db.prepare(
      'INSERT INTO flashcards (id, deck_id, front, back, repetitions, interval_days, ease_factor, next_review_at, created_at) VALUES (?, ?, ?, ?, 0, 0, 2.5, ?, ?)'
    ).run(cardId, req.params.deckId, parsed.data.front.trim(), parsed.data.back.trim(), now, now);
    res.status(201).json({ cardId });
  })
);

communityRouter.patch(
  '/flashcards/cards/:cardId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ front: z.string().min(1).max(1000), back: z.string().min(1).max(2000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.cardId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: card, error: cardErr } = await admin
        .from('flashcards')
        .select('id, deck_id')
        .eq('id', req.params.cardId)
        .maybeSingle();
      if (cardErr) {
        handleRouteError(res, 'flashcards:updateLookup', cardErr, 'DB_READ_FAILED');
        return;
      }
      if (!card) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: deck, error: deckErr } = await admin
        .from('flashcard_decks')
        .select('id')
        .eq('id', card.deck_id)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (deckErr) {
        handleRouteError(res, 'flashcards:updateDeckLookup', deckErr, 'DB_READ_FAILED');
        return;
      }
      if (!deck) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error: updErr } = await admin
        .from('flashcards')
        .update({ front: parsed.data.front.trim(), back: parsed.data.back.trim() })
        .eq('id', req.params.cardId);
      if (updErr) {
        handleRouteError(res, 'flashcards:updateCard', updErr, 'DB_WRITE_FAILED');
        return;
      }
      res.json({ ok: true });
      return;
    }

    const card = db
      .prepare(
        'SELECT f.id FROM flashcards f JOIN flashcard_decks d ON d.id = f.deck_id WHERE f.id = ? AND d.user_id = ?'
      )
      .get(req.params.cardId, req.user!.id);
    if (!card) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    db.prepare('UPDATE flashcards SET front = ?, back = ? WHERE id = ?').run(
      parsed.data.front.trim(),
      parsed.data.back.trim(),
      req.params.cardId
    );
    res.json({ ok: true });
  })
);

communityRouter.delete(
  '/flashcards/cards/:cardId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.cardId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: card, error: cardErr } = await admin
        .from('flashcards')
        .select('id, deck_id')
        .eq('id', req.params.cardId)
        .maybeSingle();
      if (cardErr) {
        handleRouteError(res, 'flashcards:deleteLookup', cardErr, 'DB_READ_FAILED');
        return;
      }
      if (card) {
        const { data: deck, error: deckErr } = await admin
          .from('flashcard_decks')
          .select('id')
          .eq('id', card.deck_id)
          .eq('user_id', req.user!.id)
          .maybeSingle();
        if (deckErr) {
          handleRouteError(res, 'flashcards:deleteDeckLookup', deckErr, 'DB_READ_FAILED');
          return;
        }
        if (deck) {
          const { error: delErr } = await admin.from('flashcards').delete().eq('id', req.params.cardId);
          if (delErr) {
            handleRouteError(res, 'flashcards:deleteCard', delErr, 'DB_WRITE_FAILED');
            return;
          }
        }
      }
      res.json({ ok: true });
      return;
    }

    db.prepare(
      'DELETE FROM flashcards WHERE id = ? AND deck_id IN (SELECT id FROM flashcard_decks WHERE user_id = ?)'
    ).run(req.params.cardId, req.user!.id);
    res.json({ ok: true });
  })
);

communityRouter.post(
  '/flashcards/cards/:cardId/review',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ rating: z.enum(['again', 'hard', 'good', 'easy']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const now = new Date().toISOString();
    const admin = getSupabaseAdmin();

    if (admin) {
      if (!isUuid(req.params.cardId)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: card, error: cardErr } = await admin
        .from('flashcards')
        .select('*')
        .eq('id', req.params.cardId)
        .maybeSingle();
      if (cardErr) {
        handleRouteError(res, 'flashcards:reviewLookup', cardErr, 'DB_READ_FAILED');
        return;
      }
      if (!card) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: deck, error: deckErr } = await admin
        .from('flashcard_decks')
        .select('id')
        .eq('id', card.deck_id)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (deckErr) {
        handleRouteError(res, 'flashcards:reviewDeckLookup', deckErr, 'DB_READ_FAILED');
        return;
      }
      if (!deck) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }

      const next = computeNextReview(
        {
          repetitions: Number(card.repetitions || 0),
          intervalDays: Number(card.interval_days || 0),
          easeFactor: Number(card.ease_factor || 2.5),
        },
        parsed.data.rating as ReviewRating
      );

      const { error: updErr } = await admin
        .from('flashcards')
        .update({
          repetitions: next.repetitions,
          interval_days: next.intervalDays,
          ease_factor: next.easeFactor,
          next_review_at: next.nextReviewAt,
        })
        .eq('id', card.id);
      if (updErr) {
        handleRouteError(res, 'flashcards:reviewUpdate', updErr, 'DB_WRITE_FAILED');
        return;
      }

      const { error: revErr } = await admin.from('flashcard_reviews').insert({
        id: randomUUID(),
        card_id: card.id,
        user_id: req.user!.id,
        rating: parsed.data.rating,
        reviewed_at: now,
      });
      if (revErr) {
        handleRouteError(res, 'flashcards:reviewInsert', revErr, 'DB_WRITE_FAILED');
        return;
      }

      const { count, error: countErr } = await admin
        .from('flashcard_reviews')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', req.user!.id);
      if (countErr) {
        handleRouteError(res, 'flashcards:reviewCount', countErr, 'DB_READ_FAILED');
        return;
      }

      const reviewCount = count || 0;
      if (reviewCount >= 10) {
        await unlockAchievementByCodeSupabase(admin, req.user!.id, 'flashcard_master', now, 'flashcards:reviewAchievement');
      }

      res.json({ schedule: next, reviewCount });
      return;
    }

    const card = db
      .prepare(
        'SELECT f.* FROM flashcards f JOIN flashcard_decks d ON d.id = f.deck_id WHERE f.id = ? AND d.user_id = ?'
      )
      .get(req.params.cardId, req.user!.id) as
      | { id: string; repetitions: number; interval_days: number; ease_factor: number }
      | undefined;
    if (!card) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }

    const next = computeNextReview(
      { repetitions: card.repetitions, intervalDays: card.interval_days, easeFactor: card.ease_factor },
      parsed.data.rating as ReviewRating
    );

    db.prepare(
      'UPDATE flashcards SET repetitions = ?, interval_days = ?, ease_factor = ?, next_review_at = ? WHERE id = ?'
    ).run(next.repetitions, next.intervalDays, next.easeFactor, next.nextReviewAt, card.id);

    db.prepare('INSERT INTO flashcard_reviews (id, card_id, user_id, rating, reviewed_at) VALUES (?, ?, ?, ?, ?)').run(
      randomUUID(),
      card.id,
      req.user!.id,
      parsed.data.rating,
      now
    );

    const reviewCount = (
      db.prepare('SELECT COUNT(*) as c FROM flashcard_reviews WHERE user_id = ?').get(req.user!.id) as { c: number }
    ).c;
    if (reviewCount >= 10) {
      db.prepare('INSERT OR IGNORE INTO student_achievements (student_id, achievement_id, unlocked_at) VALUES (?, ?, ?)').run(
        req.user!.id,
        'ach-4',
        now
      );
    }

    res.json({ schedule: next, reviewCount });
  })
);

// ==========================================
// SMART PROGRESS (TRANSPARENT NON-AI ANALYTICS)
// ==========================================
communityRouter.get(
  '/progress/summary',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const targetUserId = String(req.query.userId || req.user!.id);
    const admin = getSupabaseAdmin();

    if (admin) {
      if (targetUserId !== req.user!.id) {
        if (!isUuid(targetUserId)) {
          sendSmartError(res, 404, 'NOT_FOUND');
          return;
        }
        const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
        let isParent = false;
        if (!isAdmin) {
          const { data: rel, error: relErr } = await admin
            .from('parent_child_relationships')
            .select('id')
            .eq('parent_id', req.user!.id)
            .eq('child_id', targetUserId)
            .eq('guardian_consent_verified', true)
            .maybeSingle();
          if (relErr) {
            handleRouteError(res, 'progress:parentCheck', relErr, 'DB_READ_FAILED');
            return;
          }
          isParent = Boolean(rel);
        }
        if (!isAdmin && !isParent) {
          sendSmartError(res, 403, 'PERMISSION_DENIED', {
            overrideAr: 'يمكن لأولياء الأمور عرض تقدم الأبناء المرتبطين بحسابهم فقط.',
            overrideEn: 'Parents can only view progress for linked child accounts.',
          });
          return;
        }
      }

      const { data: enrollments, error: enrErr } = await admin
        .from('enrollments')
        .select('course_id')
        .eq('student_id', targetUserId);
      if (enrErr) {
        handleRouteError(res, 'progress:enrollments', enrErr, 'DB_READ_FAILED');
        return;
      }

      const courseIds = (enrollments || []).map((e) => String(e.course_id));
      let courses: Array<{ id: string; category_id: string | null; title_ar: string; title_en: string }> = [];
      let categories: Array<{ id: string; name_ar: string; name_en: string }> = [];
      let lessons: Array<{ id: string; course_id: string }> = [];
      let quizzes: Array<{ id: string; course_id: string; title_ar: string; title_en: string }> = [];

      if (courseIds.length > 0) {
        const [cRes, catRes, lRes, qRes] = await Promise.all([
          admin.from('courses').select('id, category_id, title_ar, title_en').in('id', courseIds),
          admin.from('categories').select('id, name_ar, name_en'),
          admin.from('lessons').select('id, course_id').in('course_id', courseIds).is('deleted_at', null),
          admin.from('quizzes').select('id, course_id, title_ar, title_en').in('course_id', courseIds),
        ]);
        if (cRes.error || catRes.error || lRes.error || qRes.error) {
          handleRouteError(
            res,
            'progress:courseData',
            cRes.error || catRes.error || lRes.error || qRes.error,
            'DB_READ_FAILED'
          );
          return;
        }
        courses = (cRes.data || []) as typeof courses;
        categories = (catRes.data || []) as typeof categories;
        lessons = (lRes.data || []) as typeof lessons;
        quizzes = (qRes.data || []) as typeof quizzes;
      }

      const [lpRes, qaRes] = await Promise.all([
        admin.from('lesson_progress').select('lesson_id, completed_at').eq('student_id', targetUserId),
        admin
          .from('quiz_attempts')
          .select('quiz_id, score_percent, passed, attempted_at')
          .eq('student_id', targetUserId)
          .order('attempted_at', { ascending: false }),
      ]);
      if (lpRes.error || qaRes.error) {
        handleRouteError(res, 'progress:activity', lpRes.error || qaRes.error, 'DB_READ_FAILED');
        return;
      }

      const lpRows = (lpRes.data || []) as Array<{ lesson_id: string; completed_at: string }>;
      const qaRows = (qaRes.data || []) as Array<{
        quiz_id: string;
        score_percent: number;
        passed: boolean;
        attempted_at: string;
      }>;

      const catMap = new Map(categories.map((c) => [c.id, c]));
      const lpSet = new Map(lpRows.map((l) => [l.lesson_id, l.completed_at]));
      const quizCourseMap = new Map(quizzes.map((q) => [q.id, q.course_id]));
      const quizTitleMap = new Map(quizzes.map((q) => [q.id, q]));

      const nowMs = Date.now();
      const metricInputs = courses.map((c) => {
        const cat = c.category_id ? catMap.get(c.category_id) : undefined;
        const courseLessons = lessons.filter((l) => l.course_id === c.id);
        let completedCount = 0;
        let lastActivity: string | null = null;
        for (const les of courseLessons) {
          const completedAt = lpSet.get(les.id);
          if (completedAt) {
            completedCount += 1;
            if (!lastActivity || completedAt > lastActivity) lastActivity = completedAt;
          }
        }
        const courseAttempts = qaRows.filter((qa) => quizCourseMap.get(qa.quiz_id) === c.id);
        const avgQuiz =
          courseAttempts.length > 0
            ? courseAttempts.reduce((sum, a) => sum + Number(a.score_percent || 0), 0) / courseAttempts.length
            : null;
        return {
          courseId: c.id,
          courseTitleAr: c.title_ar,
          courseTitleEn: c.title_en,
          subjectAr: cat?.name_ar || '',
          subjectEn: cat?.name_en || '',
          totalLessons: courseLessons.length,
          completedLessons: completedCount,
          averageQuizScore: avgQuiz,
          lastActivityDaysAgo: lastActivity
            ? Math.floor((nowMs - new Date(lastActivity).getTime()) / (24 * 60 * 60 * 1000))
            : null,
        };
      });

      const analysis = analyzeSmartProgress(metricInputs);
      const sevenDaysAgoIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
      const weeklyMap = new Map<string, number>();
      const monthlyMap = new Map<string, number>();
      for (const lp of lpRows) {
        if (!lp.completed_at) continue;
        if (lp.completed_at >= sevenDaysAgoIso) {
          const day = lp.completed_at.slice(0, 10);
          weeklyMap.set(day, (weeklyMap.get(day) || 0) + 1);
        }
        const month = lp.completed_at.slice(0, 7);
        monthlyMap.set(month, (monthlyMap.get(month) || 0) + 1);
      }

      const weeklyCompletions = Array.from(weeklyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, count]) => ({ day, count }));
      const monthlyCompletions = Array.from(monthlyMap.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .slice(0, 6)
        .map(([month, count]) => ({ month, count }));

      const missingQuizIds = Array.from(new Set(qaRows.slice(0, 10).map((q) => q.quiz_id).filter((id) => !quizTitleMap.has(id))));
      if (missingQuizIds.length > 0) {
        const { data: extraQuizzes } = await admin.from('quizzes').select('id, title_ar, title_en').in('id', missingQuizIds);
        for (const eq of extraQuizzes || []) {
          quizTitleMap.set(eq.id, eq as { id: string; course_id: string; title_ar: string; title_en: string });
        }
      }

      const quizHistory = qaRows.slice(0, 10).map((qa) => {
        const qz = quizTitleMap.get(qa.quiz_id);
        return {
          score_percent: qa.score_percent,
          passed: qa.passed,
          attempted_at: qa.attempted_at,
          title_ar: qz?.title_ar || '',
          title_en: qz?.title_en || '',
        };
      });

      res.json({
        analysis,
        courseBreakdown: metricInputs,
        weeklyCompletions,
        monthlyCompletions,
        quizHistory,
      });
      return;
    }

    if (targetUserId !== req.user!.id) {
      const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
      const isParent = Boolean(
        db
          .prepare('SELECT 1 FROM parent_child_links WHERE parent_id = ? AND child_id = ? AND guardian_consent_verified = 1')
          .get(req.user!.id, targetUserId)
      );
      if (!isAdmin && !isParent) {
        sendSmartError(res, 403, 'PERMISSION_DENIED', {
          overrideAr: 'يمكن لأولياء الأمور عرض تقدم الأبناء المرتبطين بحسابهم فقط.',
          overrideEn: 'Parents can only view progress for linked child accounts.',
        });
        return;
      }
    }

    const enrolled = db
      .prepare(
        `SELECT c.id as courseId, c.title_ar as courseTitleAr, c.title_en as courseTitleEn,
                cat.name_ar as subjectAr, cat.name_en as subjectEn,
                (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id) as totalLessons,
                (SELECT COUNT(*) FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id WHERE lp.student_id = ? AND l.course_id = c.id) as completedLessons,
                (SELECT AVG(qa.score_percent) FROM quiz_attempts qa JOIN quizzes q ON q.id = qa.quiz_id WHERE qa.student_id = ? AND q.course_id = c.id) as averageQuizScore,
                (SELECT MAX(lp.completed_at) FROM lesson_progress lp JOIN lessons l ON l.id = lp.lesson_id WHERE lp.student_id = ? AND l.course_id = c.id) as lastActivity
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
         JOIN categories cat ON cat.id = c.category_id
         WHERE e.student_id = ?`
      )
      .all(targetUserId, targetUserId, targetUserId, targetUserId) as Array<{
      courseId: string;
      courseTitleAr: string;
      courseTitleEn: string;
      subjectAr: string;
      subjectEn: string;
      totalLessons: number;
      completedLessons: number;
      averageQuizScore: number | null;
      lastActivity: string | null;
    }>;

    const nowMs = Date.now();
    const metricInputs = enrolled.map((c) => ({
      courseId: c.courseId,
      courseTitleAr: c.courseTitleAr,
      courseTitleEn: c.courseTitleEn,
      subjectAr: c.subjectAr,
      subjectEn: c.subjectEn,
      totalLessons: c.totalLessons,
      completedLessons: c.completedLessons,
      averageQuizScore: c.averageQuizScore,
      lastActivityDaysAgo: c.lastActivity
        ? Math.floor((nowMs - new Date(c.lastActivity).getTime()) / (24 * 60 * 60 * 1000))
        : null,
    }));

    const analysis = analyzeSmartProgress(metricInputs);

    const weeklyCompletions = db
      .prepare(
        `SELECT substr(completed_at, 1, 10) as day, COUNT(*) as count
         FROM lesson_progress
         WHERE student_id = ? AND completed_at >= date('now', '-7 days')
         GROUP BY day ORDER BY day ASC`
      )
      .all(targetUserId);

    const monthlyCompletions = db
      .prepare(
        `SELECT substr(completed_at, 1, 7) as month, COUNT(*) as count
         FROM lesson_progress
         WHERE student_id = ?
         GROUP BY month ORDER BY month DESC LIMIT 6`
      )
      .all(targetUserId);

    const quizHistory = db
      .prepare(
        `SELECT qa.score_percent, qa.passed, qa.attempted_at, q.title_ar, q.title_en
         FROM quiz_attempts qa
         JOIN quizzes q ON q.id = qa.quiz_id
         WHERE qa.student_id = ?
         ORDER BY qa.attempted_at DESC LIMIT 10`
      )
      .all(targetUserId);

    res.json({
      analysis,
      courseBreakdown: metricInputs,
      weeklyCompletions,
      monthlyCompletions,
      quizHistory,
    });
  })
);

// ==========================================
// XP & ACHIEVEMENTS
// ==========================================
communityRouter.get(
  '/xp/overview',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const [profileRes, histRes, achRes, saRes] = await Promise.all([
        admin.from('profiles').select('xp_total').eq('id', req.user!.id).maybeSingle(),
        admin
          .from('xp_transactions')
          .select('*')
          .eq('user_id', req.user!.id)
          .order('created_at', { ascending: false })
          .limit(30),
        admin.from('achievements').select('*'),
        admin.from('student_achievements').select('achievement_id, unlocked_at').eq('student_id', req.user!.id),
      ]);
      if (profileRes.error || histRes.error || achRes.error || saRes.error) {
        handleRouteError(
          res,
          'xp:overview',
          profileRes.error || histRes.error || achRes.error || saRes.error,
          'DB_READ_FAILED'
        );
        return;
      }
      const xpTotal = Number(profileRes.data?.xp_total ?? req.user!.xpTotal ?? 0);
      const levelInfo = getLevelFromXp(xpTotal);
      const unlockedMap = new Map(
        (saRes.data || []).map((row) => [String(row.achievement_id), String(row.unlocked_at)])
      );
      const achievements = (achRes.data || []).map((a) => ({
        ...a,
        unlocked_at: unlockedMap.get(String(a.id)) || null,
      }));
      res.json({
        xpTotal,
        levelInfo,
        history: histRes.data || [],
        achievements,
      });
      return;
    }

    const user = db.prepare('SELECT xp_total FROM users WHERE id = ?').get(req.user!.id) as { xp_total: number };
    const levelInfo = getLevelFromXp(user.xp_total);
    const history = db
      .prepare('SELECT * FROM xp_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(req.user!.id);
    const achievements = db
      .prepare(
        `SELECT a.*, sa.unlocked_at
         FROM achievements a
         LEFT JOIN student_achievements sa ON sa.achievement_id = a.id AND sa.student_id = ?`
      )
      .all(req.user!.id);
    res.json({ xpTotal: user.xp_total, levelInfo, history, achievements });
  })
);

// ==========================================
// CAREER ROADMAP (RULES-BASED, NON-AI)
// ==========================================
communityRouter.get(
  '/roadmap',
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const interests = String(req.query.interests || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const admin = getSupabaseAdmin();
    let dbPaths: Array<{
      id: string;
      slug: string;
      title_ar: string;
      title_en: string;
      description_ar: string;
      description_en: string;
      interest_tags: string[];
      prerequisites_ar: string[];
      prerequisites_en: string[];
      milestones_json: Array<{ id: string; titleAr: string; titleEn: string }>;
    }> = [];

    const completedMap = new Set<string>();

    if (admin) {
      const { data, error: pathsErr } = await admin
        .from('learning_paths')
        .select('*')
        .is('deleted_at', null)
        .eq('is_published', true)
        .order('sort_order', { ascending: true });
      if (pathsErr) {
        handleRouteError(res, 'roadmap:list', pathsErr, 'DB_READ_FAILED');
        return;
      }
      dbPaths = (data || []) as typeof dbPaths;

      if (req.user) {
        const { data: progRows, error: progErr } = await admin
          .from('roadmap_progress')
          .select('roadmap_id, milestone_id')
          .eq('user_id', req.user.id);
        if (progErr) {
          handleRouteError(res, 'roadmap:progress', progErr, 'DB_READ_FAILED');
          return;
        }
        for (const r of progRows || []) completedMap.add(`${r.roadmap_id}:${r.milestone_id}`);
      }
    } else {
      const rows = db
        .prepare('SELECT * FROM learning_paths WHERE deleted_at IS NULL AND is_published = 1 ORDER BY sort_order ASC')
        .all() as Array<Record<string, unknown>>;
      dbPaths = rows.map((r) => ({
        id: String(r.id),
        slug: String(r.slug),
        title_ar: String(r.title_ar),
        title_en: String(r.title_en),
        description_ar: String(r.description_ar || ''),
        description_en: String(r.description_en || ''),
        interest_tags: JSON.parse(String(r.interest_tags_json || '[]')) as string[],
        prerequisites_ar: JSON.parse(String(r.prerequisites_ar_json || '[]')) as string[],
        prerequisites_en: JSON.parse(String(r.prerequisites_en_json || '[]')) as string[],
        milestones_json: JSON.parse(String(r.milestones_json || '[]')) as Array<{ id: string; titleAr: string; titleEn: string }>,
      }));

      if (req.user) {
        const rowsProg = db
          .prepare('SELECT roadmap_id, milestone_id FROM roadmap_progress WHERE user_id = ?')
          .all(req.user.id) as Array<{ roadmap_id: string; milestone_id: string }>;
        for (const r of rowsProg) completedMap.add(`${r.roadmap_id}:${r.milestone_id}`);
      }
    }

    const mapped = dbPaths.map((p) => ({
      id: p.id,
      slug: p.slug,
      field: p.slug.replace(/^path-/, '').toUpperCase(),
      titleAr: p.title_ar,
      titleEn: p.title_en,
      descriptionAr: p.description_ar,
      descriptionEn: p.description_en,
      tags: Array.isArray(p.interest_tags) ? p.interest_tags : [],
      prerequisitesAr: Array.isArray(p.prerequisites_ar) ? p.prerequisites_ar.join(' · ') : '',
      prerequisitesEn: Array.isArray(p.prerequisites_en) ? p.prerequisites_en.join(' · ') : '',
      skills: Array.isArray(p.interest_tags) ? p.interest_tags : [],
      milestones: Array.isArray(p.milestones_json) ? p.milestones_json : [],
    }));

    const rankings = interests.length > 0 ? rankRoadmapsByInterests(mapped, interests) : [];
    const scoreById = new Map(rankings.map((r) => [r.roadmapId, r]));

    const roadmaps = mapped
      .map((rm) => ({
        ...rm,
        matchScore: scoreById.get(rm.id)?.score || 0,
        matchedInterests: scoreById.get(rm.id)?.matchedInterests || [],
        milestones: rm.milestones.map((m) => ({
          ...m,
          completed: completedMap.has(`${rm.id}:${m.id}`),
        })),
      }))
      .sort((a, b) => b.matchScore - a.matchScore);

    res.json({ roadmaps });
  })
);

communityRouter.post(
  '/roadmap/milestone/toggle',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ roadmapId: z.string().min(1), milestoneId: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: existing, error: selErr } = await admin
        .from('roadmap_progress')
        .select('milestone_id')
        .eq('user_id', req.user!.id)
        .eq('roadmap_id', parsed.data.roadmapId)
        .eq('milestone_id', parsed.data.milestoneId)
        .maybeSingle();
      if (selErr) {
        handleRouteError(res, 'roadmap:toggleLookup', selErr, 'DB_READ_FAILED');
        return;
      }
      if (existing) {
        const { error: delErr } = await admin
          .from('roadmap_progress')
          .delete()
          .eq('user_id', req.user!.id)
          .eq('roadmap_id', parsed.data.roadmapId)
          .eq('milestone_id', parsed.data.milestoneId);
        if (delErr) {
          handleRouteError(res, 'roadmap:toggleDelete', delErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ completed: false });
      } else {
        const { error: insErr } = await admin.from('roadmap_progress').insert({
          user_id: req.user!.id,
          roadmap_id: parsed.data.roadmapId,
          milestone_id: parsed.data.milestoneId,
          completed_at: new Date().toISOString(),
        });
        if (insErr) {
          handleRouteError(res, 'roadmap:toggleInsert', insErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ completed: true });
      }
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM roadmap_progress WHERE user_id = ? AND roadmap_id = ? AND milestone_id = ?')
      .get(req.user!.id, parsed.data.roadmapId, parsed.data.milestoneId);

    if (existing) {
      db.prepare('DELETE FROM roadmap_progress WHERE user_id = ? AND roadmap_id = ? AND milestone_id = ?').run(
        req.user!.id,
        parsed.data.roadmapId,
        parsed.data.milestoneId
      );
      res.json({ completed: false });
    } else {
      db.prepare('INSERT INTO roadmap_progress (user_id, roadmap_id, milestone_id, completed_at) VALUES (?, ?, ?, ?)').run(
        req.user!.id,
        parsed.data.roadmapId,
        parsed.data.milestoneId,
        new Date().toISOString()
      );
      res.json({ completed: true });
    }
  })
);

// ==========================================
// STUDENT PROJECTS
// ==========================================
communityRouter.get(
  '/projects',
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const mine = req.query.mine === '1';

    const admin = getSupabaseAdmin();
    if (admin) {
      let query = admin.from('projects').select('*').order('created_at', { ascending: false });
      if (mine && req.user) {
        query = query.eq('student_id', req.user.id);
      } else if (req.user) {
        query = query.or(`visibility.eq.public,student_id.eq.${req.user.id}`);
      } else {
        query = query.eq('visibility', 'public');
      }
      if (category) {
        query = query.eq('category', category);
      }
      const { data: rows, error: projErr } = await query;
      if (projErr) {
        handleRouteError(res, 'projects:list', projErr, 'DB_READ_FAILED');
        return;
      }

      let filtered = rows || [];
      if (q) {
        filtered = filtered.filter(
          (p) =>
            String(p.title || '').toLowerCase().includes(q) ||
            String(p.description || '').toLowerCase().includes(q)
        );
      }

      const projectIds = filtered.map((p) => String(p.id));
      const authorIds = Array.from(new Set(filtered.map((p) => String(p.student_id))));

      const [profRes, likesRes, commentsRes] = await Promise.all([
        authorIds.length > 0
          ? admin.from('profiles').select('id, full_name, avatar_url').in('id', authorIds)
          : Promise.resolve({ data: [], error: null }),
        projectIds.length > 0
          ? admin.from('project_likes').select('project_id').in('project_id', projectIds)
          : Promise.resolve({ data: [], error: null }),
        projectIds.length > 0
          ? admin.from('project_comments').select('project_id').in('project_id', projectIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (profRes.error || likesRes.error || commentsRes.error) {
        handleRouteError(
          res,
          'projects:hydrate',
          profRes.error || likesRes.error || commentsRes.error,
          'DB_READ_FAILED'
        );
        return;
      }

      const authorMap = new Map((profRes.data || []).map((a) => [String(a.id), a]));
      const likeCounts = new Map<string, number>();
      for (const l of likesRes.data || []) {
        const pid = String(l.project_id);
        likeCounts.set(pid, (likeCounts.get(pid) || 0) + 1);
      }
      const commentCounts = new Map<string, number>();
      for (const c of commentsRes.data || []) {
        const pid = String(c.project_id);
        commentCounts.set(pid, (commentCounts.get(pid) || 0) + 1);
      }

      const projects = filtered.map((p) => {
        const author = authorMap.get(String(p.student_id));
        return {
          ...p,
          author_name: author?.full_name || 'Student',
          author_avatar: author?.avatar_url || null,
          likes_count: likeCounts.get(String(p.id)) || 0,
          comments_count: commentCounts.get(String(p.id)) || 0,
        };
      });
      res.json({ projects });
      return;
    }

    let sql = `
      SELECT p.*, u.full_name as author_name, u.avatar_url as author_avatar,
             (SELECT COUNT(*) FROM project_likes pl WHERE pl.project_id = p.id) as likes_count,
             (SELECT COUNT(*) FROM project_comments pc WHERE pc.project_id = p.id) as comments_count
      FROM projects p
      JOIN users u ON u.id = p.student_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (mine && req.user) {
      sql += ' AND p.student_id = ?';
      params.push(req.user.id);
    } else {
      sql += " AND (p.visibility = 'public' OR p.student_id = ?)";
      params.push(req.user?.id || '');
    }

    if (category) {
      sql += ' AND p.category = ?';
      params.push(category);
    }
    if (q) {
      sql += ' AND (LOWER(p.title) LIKE ? OR LOWER(p.description) LIKE ?)';
      params.push(`%${q}%`, `%${q}%`);
    }

    sql += ' ORDER BY p.created_at DESC';
    const projects = db.prepare(sql).all(...params);
    res.json({ projects });
  })
);

communityRouter.post(
  '/projects',
  requireAuth,
  wrapMulterUpload(projectUpload.single('attachment'), UPLOAD_POLICIES.PROJECT_ATTACHMENT),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().min(3).max(150),
      description: z.string().min(10).max(3000),
      category: z.string().min(2).max(60),
      visibility: z.enum(['public', 'private']).default('public'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const cleanTitle = (await sanitizeUserContent(parsed.data.title.trim())).cleanedText;
    const cleanDesc = (await sanitizeUserContent(parsed.data.description.trim())).cleanedText;

    const projectId = randomUUID();
    const now = new Date().toISOString();
    const attachmentUrl = req.file ? `/uploads/${req.file.filename}` : null;

    const admin = getSupabaseAdmin();
    if (admin) {
      const { error: insErr } = await admin.from('projects').insert({
        id: projectId,
        student_id: req.user!.id,
        title: cleanTitle,
        description: cleanDesc,
        category: parsed.data.category.trim(),
        visibility: parsed.data.visibility,
        attachment_url: attachmentUrl,
        created_at: now,
      });
      if (insErr) {
        handleRouteError(res, 'projects:create', insErr, 'DB_WRITE_FAILED');
        return;
      }

      await awardXpServerSide(
        req.user!.id,
        'project_created',
        60,
        projectId,
        `نشر مشروع طلابي: ${cleanTitle}`,
        `Published student project: ${cleanTitle}`
      );
      await unlockAchievementByCodeSupabase(admin, req.user!.id, 'project_builder', now, 'projects:achievement');
      res.status(201).json({ projectId });
      return;
    }

    db.prepare(
      'INSERT INTO projects (id, student_id, title, description, category, visibility, attachment_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(projectId, req.user!.id, cleanTitle, cleanDesc, parsed.data.category.trim(), parsed.data.visibility, attachmentUrl, now);

    await awardXpServerSide(
      req.user!.id,
      'project_created',
      60,
      projectId,
      `نشر مشروع طلابي: ${cleanTitle}`,
      `Published student project: ${cleanTitle}`
    );
    db.prepare('INSERT OR IGNORE INTO student_achievements (student_id, achievement_id, unlocked_at) VALUES (?, ?, ?)').run(
      req.user!.id,
      'ach-3',
      now
    );

    res.status(201).json({ projectId });
  })
);

communityRouter.delete(
  '/projects/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: proj, error: selErr } = await admin
        .from('projects')
        .select('student_id')
        .eq('id', req.params.id)
        .maybeSingle();
      if (selErr) {
        handleRouteError(res, 'projects:deleteLookup', selErr, 'DB_READ_FAILED');
        return;
      }
      if (!proj) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      if (proj.student_id !== req.user!.id && req.user!.role !== 'admin' && req.user!.role !== 'super_admin') {
        sendSmartError(res, 403, 'PERMISSION_DENIED');
        return;
      }
      const { error: delErr } = await admin.from('projects').delete().eq('id', req.params.id);
      if (delErr) {
        handleRouteError(res, 'projects:delete', delErr, 'DB_WRITE_FAILED');
        return;
      }
      res.json({ ok: true });
      return;
    }

    const proj = db.prepare('SELECT student_id FROM projects WHERE id = ?').get(req.params.id) as
      | { student_id: string }
      | undefined;
    if (!proj) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    if (proj.student_id !== req.user!.id && req.user!.role !== 'admin' && req.user!.role !== 'super_admin') {
      sendSmartError(res, 403, 'PERMISSION_DENIED');
      return;
    }
    db.prepare('DELETE FROM projects WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  })
);

communityRouter.post(
  '/projects/:id/like',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: proj, error: projErr } = await admin
        .from('projects')
        .select('id')
        .eq('id', req.params.id)
        .maybeSingle();
      if (projErr) {
        handleRouteError(res, 'projects:likeProjLookup', projErr, 'DB_READ_FAILED');
        return;
      }
      if (!proj) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: existing, error: selErr } = await admin
        .from('project_likes')
        .select('project_id')
        .eq('project_id', req.params.id)
        .eq('user_id', req.user!.id)
        .maybeSingle();
      if (selErr) {
        handleRouteError(res, 'projects:likeLookup', selErr, 'DB_READ_FAILED');
        return;
      }
      if (existing) {
        const { error: delErr } = await admin
          .from('project_likes')
          .delete()
          .eq('project_id', req.params.id)
          .eq('user_id', req.user!.id);
        if (delErr) {
          handleRouteError(res, 'projects:unlike', delErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ liked: false });
      } else {
        const { error: insErr } = await admin.from('project_likes').insert({
          project_id: req.params.id,
          user_id: req.user!.id,
          created_at: new Date().toISOString(),
        });
        if (insErr) {
          handleRouteError(res, 'projects:like', insErr, 'DB_WRITE_FAILED');
          return;
        }
        res.json({ liked: true });
      }
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM project_likes WHERE project_id = ? AND user_id = ?')
      .get(req.params.id, req.user!.id);
    if (existing) {
      db.prepare('DELETE FROM project_likes WHERE project_id = ? AND user_id = ?').run(req.params.id, req.user!.id);
      res.json({ liked: false });
    } else {
      db.prepare('INSERT INTO project_likes (project_id, user_id, created_at) VALUES (?, ?, ?)').run(
        req.params.id,
        req.user!.id,
        new Date().toISOString()
      );
      res.json({ liked: true });
    }
  })
);

communityRouter.get(
  '/projects/:id/comments',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: rows, error: cmErr } = await admin
        .from('project_comments')
        .select('*')
        .eq('project_id', req.params.id)
        .order('created_at', { ascending: true });
      if (cmErr) {
        handleRouteError(res, 'projects:listComments', cmErr, 'DB_READ_FAILED');
        return;
      }
      const authorIds = Array.from(new Set((rows || []).map((c) => String(c.author_id))));
      const authorMap = new Map<string, { full_name: string; role: string }>();
      if (authorIds.length > 0) {
        const { data: authors, error: authErr } = await admin
          .from('profiles')
          .select('id, full_name, role')
          .in('id', authorIds);
        if (authErr) {
          handleRouteError(res, 'projects:commentAuthors', authErr, 'DB_READ_FAILED');
          return;
        }
        for (const a of authors || []) {
          authorMap.set(String(a.id), { full_name: String(a.full_name), role: String(a.role) });
        }
      }
      const comments = (rows || []).map((c) => ({
        ...c,
        author_name: authorMap.get(String(c.author_id))?.full_name || 'User',
        author_role: authorMap.get(String(c.author_id))?.role || 'student',
      }));
      res.json({ comments });
      return;
    }

    const comments = db
      .prepare(
        `SELECT pc.*, u.full_name as author_name, u.role as author_role
         FROM project_comments pc
         JOIN users u ON u.id = pc.author_id
         WHERE pc.project_id = ?
         ORDER BY pc.created_at ASC`
      )
      .all(req.params.id);
    res.json({ comments });
  })
);

communityRouter.post(
  '/projects/:id/comments',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ body: z.string().min(1).max(1000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error, 'EMPTY_MESSAGE');
      return;
    }
    const filtered = await sanitizeUserContent(parsed.data.body.trim());
    const commentId = randomUUID();
    const now = new Date().toISOString();

    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: proj, error: projErr } = await admin
        .from('projects')
        .select('id')
        .eq('id', req.params.id)
        .maybeSingle();
      if (projErr) {
        handleRouteError(res, 'projects:commentLookup', projErr, 'DB_READ_FAILED');
        return;
      }
      if (!proj) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { error: insErr } = await admin.from('project_comments').insert({
        id: commentId,
        project_id: req.params.id,
        author_id: req.user!.id,
        body: filtered.cleanedText,
        created_at: now,
      });
      if (insErr) {
        handleRouteError(res, 'projects:addComment', insErr, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ commentId, body: filtered.cleanedText });
      return;
    }

    db.prepare('INSERT INTO project_comments (id, project_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
      commentId,
      req.params.id,
      req.user!.id,
      filtered.cleanedText,
      now
    );
    res.status(201).json({ commentId, body: filtered.cleanedText });
  })
);

communityRouter.post(
  '/projects/:id/feedback',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['teacher', 'teaching_assistant', 'admin', 'super_admin'].includes(req.user!.role)) {
      sendSmartError(res, 403, 'PERMISSION_DENIED');
      return;
    }
    const schema = z.object({ feedback: z.string().min(3).max(1500) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }
    const filtered = await sanitizeUserContent(parsed.data.feedback.trim());

    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: updated, error: updErr } = await admin
        .from('projects')
        .update({ teacher_feedback: filtered.cleanedText })
        .eq('id', req.params.id)
        .select('id')
        .maybeSingle();
      if (updErr) {
        handleRouteError(res, 'projects:feedback', updErr, 'DB_WRITE_FAILED');
        return;
      }
      if (!updated) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      res.json({ ok: true });
      return;
    }

    const result = db.prepare('UPDATE projects SET teacher_feedback = ? WHERE id = ?').run(filtered.cleanedText, req.params.id);
    if (result.changes === 0) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    res.json({ ok: true });
  })
);

// ==========================================
// EDU LEARN LIVE & WHITEBOARDS
// ==========================================
communityRouter.get(
  '/live/meetings',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: rows, error: mtErr } = await admin
        .from('live_meetings')
        .select('*')
        .order('scheduled_for', { ascending: false });
      if (mtErr) {
        handleRouteError(res, 'live:listMeetings', mtErr, 'DB_READ_FAILED');
        return;
      }
      const list = rows || [];
      const hostIds = Array.from(new Set(list.map((m) => String(m.host_id))));
      const meetingIds = list.map((m) => String(m.id));
      const [hostsRes, attRes] = await Promise.all([
        hostIds.length > 0
          ? admin.from('profiles').select('id, full_name').in('id', hostIds)
          : Promise.resolve({ data: [], error: null }),
        meetingIds.length > 0
          ? admin.from('meeting_attendance').select('meeting_id').in('meeting_id', meetingIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (hostsRes.error || attRes.error) {
        handleRouteError(res, 'live:hydrateMeetings', hostsRes.error || attRes.error, 'DB_READ_FAILED');
        return;
      }
      const hostMap = new Map((hostsRes.data || []).map((h) => [String(h.id), String(h.full_name)]));
      const attCountMap = new Map<string, number>();
      for (const a of attRes.data || []) {
        const mid = String(a.meeting_id);
        attCountMap.set(mid, (attCountMap.get(mid) || 0) + 1);
      }
      const meetings = list.map((m) => ({
        ...m,
        host_name: hostMap.get(String(m.host_id)) || 'Instructor',
        attendance_count: attCountMap.get(String(m.id)) || 0,
      }));
      res.json({ meetings });
      return;
    }

    const meetings = db
      .prepare(
        `SELECT m.*, u.full_name as host_name,
                (SELECT COUNT(*) FROM meeting_attendance ma WHERE ma.meeting_id = m.id) as attendance_count
         FROM live_meetings m
         JOIN users u ON u.id = m.host_id
         ORDER BY m.scheduled_for DESC`
      )
      .all();
    res.json({ meetings });
  })
);

communityRouter.post(
  '/live/meetings',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['teacher', 'admin', 'super_admin'].includes(req.user!.role)) {
      sendSmartError(res, 403, 'PERMISSION_DENIED');
      return;
    }
    const schema = z.object({
      title: z.string().min(3).max(150),
      courseId: z.string().nullable().optional(),
      scheduledFor: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const courseId = parsed.data.courseId?.trim() || null;

    const admin = getSupabaseAdmin();
    if (admin) {
      if (courseId && !isUuid(courseId)) {
        sendSmartError(res, 400, 'VALIDATION_ERROR', {
          overrideAr: 'معرّف الدورة المحدد غير صالح.',
          overrideEn: 'The specified course ID is invalid.',
        });
        return;
      }
      const { error: insErr } = await admin.from('live_meetings').insert({
        id,
        host_id: req.user!.id,
        course_id: courseId,
        title: parsed.data.title.trim(),
        scheduled_for: parsed.data.scheduledFor || now,
        status: 'active',
        recording_consent_required: true,
        created_at: now,
      });
      if (insErr) {
        handleRouteError(res, 'live:createMeeting', insErr, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ meetingId: id });
      return;
    }

    db.prepare(
      "INSERT INTO live_meetings (id, host_id, course_id, title, scheduled_for, status, recording_consent_required, created_at) VALUES (?, ?, ?, ?, ?, 'active', 1, ?)"
    ).run(id, req.user!.id, courseId, parsed.data.title.trim(), parsed.data.scheduledFor || now, now);

    res.status(201).json({ meetingId: id });
  })
);

communityRouter.get(
  '/live/meetings/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: meetingRow, error: mtErr } = await admin
        .from('live_meetings')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (mtErr) {
        handleRouteError(res, 'live:getMeeting', mtErr, 'DB_READ_FAILED');
        return;
      }
      if (!meetingRow) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }

      const [hostRes, attRes] = await Promise.all([
        admin.from('profiles').select('full_name').eq('id', meetingRow.host_id).maybeSingle(),
        admin
          .from('meeting_attendance')
          .select('*')
          .eq('meeting_id', req.params.id)
          .order('joined_at', { ascending: true }),
      ]);
      if (hostRes.error || attRes.error) {
        handleRouteError(res, 'live:getAttendance', hostRes.error || attRes.error, 'DB_READ_FAILED');
        return;
      }

      const attUserIds = Array.from(new Set((attRes.data || []).map((a) => String(a.user_id))));
      const userMap = new Map<string, { full_name: string; role: string }>();
      if (attUserIds.length > 0) {
        const { data: attUsers, error: uErr } = await admin
          .from('profiles')
          .select('id, full_name, role')
          .in('id', attUserIds);
        if (uErr) {
          handleRouteError(res, 'live:getAttendanceUsers', uErr, 'DB_READ_FAILED');
          return;
        }
        for (const u of attUsers || []) {
          userMap.set(String(u.id), { full_name: String(u.full_name), role: String(u.role) });
        }
      }

      const meeting = {
        ...meetingRow,
        host_name: hostRes.data?.full_name || 'Instructor',
      };
      const attendance = (attRes.data || []).map((a) => ({
        ...a,
        full_name: userMap.get(String(a.user_id))?.full_name || 'Participant',
        role: userMap.get(String(a.user_id))?.role || 'student',
      }));
      res.json({ meeting, attendance });
      return;
    }

    const meeting = db
      .prepare('SELECT m.*, u.full_name as host_name FROM live_meetings m JOIN users u ON u.id = m.host_id WHERE m.id = ?')
      .get(req.params.id);
    if (!meeting) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    const attendance = db
      .prepare(
        `SELECT ma.*, u.full_name, u.role
         FROM meeting_attendance ma
         JOIN users u ON u.id = ma.user_id
         WHERE ma.meeting_id = ?
         ORDER BY ma.joined_at ASC`
      )
      .all(req.params.id);
    res.json({ meeting, attendance });
  })
);

communityRouter.get(
  '/whiteboards',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: boards, error } = await admin
        .from('whiteboards')
        .select('id, owner_id, meeting_id, title, updated_at')
        .eq('owner_id', req.user!.id)
        .order('updated_at', { ascending: false });
      if (error) {
        handleRouteError(res, 'whiteboards:list', error, 'DB_READ_FAILED');
        return;
      }
      res.json({ boards: boards || [] });
      return;
    }

    const boards = db
      .prepare('SELECT id, owner_id, meeting_id, title, updated_at FROM whiteboards WHERE owner_id = ? ORDER BY updated_at DESC')
      .all(req.user!.id);
    res.json({ boards });
  })
);

communityRouter.get(
  '/whiteboards/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = getSupabaseAdmin();
    if (admin) {
      if (!isUuid(req.params.id)) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      const { data: board, error } = await admin
        .from('whiteboards')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (error) {
        handleRouteError(res, 'whiteboards:get', error, 'DB_READ_FAILED');
        return;
      }
      if (!board) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      let pages: unknown[] = [{ id: 'page-1', elements: [] }];
      if (Array.isArray(board.pages_json)) {
        pages = board.pages_json;
      } else if (typeof board.pages_json === 'string') {
        try {
          const parsedPages = JSON.parse(board.pages_json);
          if (Array.isArray(parsedPages)) pages = parsedPages;
        } catch {
          pages = [{ id: 'page-1', elements: [] }];
        }
      }
      res.json({
        board: {
          ...board,
          pages,
        },
      });
      return;
    }

    const board = db.prepare('SELECT * FROM whiteboards WHERE id = ?').get(req.params.id) as
      | { id: string; owner_id: string; meeting_id: string | null; title: string; pages_json: string; updated_at: string }
      | undefined;
    if (!board) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    let pages: unknown[] = [{ id: 'page-1', elements: [] }];
    try {
      const parsedPages = JSON.parse(board.pages_json);
      if (Array.isArray(parsedPages)) pages = parsedPages;
    } catch {
      pages = [{ id: 'page-1', elements: [] }];
    }
    res.json({
      board: {
        ...board,
        pages,
      },
    });
  })
);

communityRouter.post(
  '/whiteboards',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().min(1).max(150),
      meetingId: z.string().nullable().optional(),
      pages: z.array(z.unknown()).default([{ id: 'page-1', elements: [] }]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendZodValidationError(res, parsed.error);
      return;
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const meetingId = parsed.data.meetingId?.trim() || null;

    const admin = getSupabaseAdmin();
    if (admin) {
      if (meetingId && !isUuid(meetingId)) {
        sendSmartError(res, 400, 'VALIDATION_ERROR', {
          overrideAr: 'معرّف الجلسة المباشرة غير صالح.',
          overrideEn: 'The specified meeting ID is invalid.',
        });
        return;
      }
      const { error } = await admin.from('whiteboards').insert({
        id,
        owner_id: req.user!.id,
        meeting_id: meetingId,
        title: parsed.data.title.trim(),
        pages_json: parsed.data.pages,
        updated_at: now,
      });
      if (error) {
        handleRouteError(res, 'whiteboards:create', error, 'DB_WRITE_FAILED');
        return;
      }
      res.status(201).json({ boardId: id });
      return;
    }

    db.prepare('INSERT INTO whiteboards (id, owner_id, meeting_id, title, pages_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      req.user!.id,
      meetingId,
      parsed.data.title.trim(),
      JSON.stringify(parsed.data.pages),
      now
    );
    res.status(201).json({ boardId: id });
  })
);

communityRouter.put(
  '/whiteboards/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().min(1).max(150).optional(),
      pages: z.array(z.unknown()),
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
      const { data: board, error: selErr } = await admin
        .from('whiteboards')
        .select('owner_id, title')
        .eq('id', req.params.id)
        .maybeSingle();
      if (selErr) {
        handleRouteError(res, 'whiteboards:updateLookup', selErr, 'DB_READ_FAILED');
        return;
      }
      if (!board) {
        sendSmartError(res, 404, 'NOT_FOUND');
        return;
      }
      if (board.owner_id !== req.user!.id) {
        sendSmartError(res, 403, 'PERMISSION_DENIED');
        return;
      }
      const { error: updErr } = await admin
        .from('whiteboards')
        .update({
          title: parsed.data.title?.trim() || board.title,
          pages_json: parsed.data.pages,
          updated_at: new Date().toISOString(),
        })
        .eq('id', req.params.id);
      if (updErr) {
        handleRouteError(res, 'whiteboards:update', updErr, 'DB_WRITE_FAILED');
        return;
      }
      res.json({ ok: true });
      return;
    }

    const board = db.prepare('SELECT owner_id FROM whiteboards WHERE id = ?').get(req.params.id) as
      | { owner_id: string }
      | undefined;
    if (!board) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    if (board.owner_id !== req.user!.id) {
      sendSmartError(res, 403, 'PERMISSION_DENIED');
      return;
    }
    db.prepare('UPDATE whiteboards SET title = COALESCE(?, title), pages_json = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.title?.trim() || null,
      JSON.stringify(parsed.data.pages),
      new Date().toISOString(),
      req.params.id
    );
    res.json({ ok: true });
  })
);

