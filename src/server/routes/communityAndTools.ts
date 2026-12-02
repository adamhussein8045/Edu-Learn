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
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only PNG, JPEG, WEBP, or PDF files are permitted (max 5MB)'));
    }
  },
});

// Friends & Messaging routes are handled by ./messaging.ts

// ==========================================
// SMART FLASHCARDS (MANUAL + SM-2, NO AI)
// ==========================================
communityRouter.get('/flashcards/decks', requireAuth, (req: AuthedRequest, res) => {
  const decks = db
    .prepare(
      `SELECT d.*,
              (SELECT COUNT(*) FROM flashcards f WHERE f.deck_id = d.id) as cards_count,
              (SELECT COUNT(*) FROM flashcards f WHERE f.deck_id = d.id AND f.next_review_at <= ?) as due_count
       FROM flashcard_decks d
       WHERE d.user_id = ?
       ORDER BY d.created_at DESC`
    )
    .all(new Date().toISOString(), req.user!.id);
  res.json({ decks });
});

communityRouter.post('/flashcards/decks', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().min(2).max(120),
    subject: z.string().max(80).default(''),
    courseId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid deck title' });
    return;
  }
  const deckId = randomUUID();
  db.prepare('INSERT INTO flashcard_decks (id, user_id, course_id, subject, title, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    deckId,
    req.user!.id,
    parsed.data.courseId || null,
    parsed.data.subject.trim(),
    parsed.data.title.trim(),
    new Date().toISOString()
  );
  res.status(201).json({ deckId });
});

communityRouter.get('/flashcards/decks/:deckId/cards', requireAuth, (req: AuthedRequest, res) => {
  const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(req.params.deckId, req.user!.id);
  if (!deck) {
    res.status(404).json({ error: 'Deck not found' });
    return;
  }
  const cards = db.prepare('SELECT * FROM flashcards WHERE deck_id = ? ORDER BY created_at ASC').all(req.params.deckId);
  res.json({ deck, cards });
});

communityRouter.post('/flashcards/decks/:deckId/cards', requireAuth, (req: AuthedRequest, res) => {
  const deck = db.prepare('SELECT id FROM flashcard_decks WHERE id = ? AND user_id = ?').get(req.params.deckId, req.user!.id);
  if (!deck) {
    res.status(404).json({ error: 'Deck not found' });
    return;
  }
  const schema = z.object({
    front: z.string().min(1).max(1000),
    back: z.string().min(1).max(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Front and back text are required' });
    return;
  }
  const cardId = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO flashcards (id, deck_id, front, back, repetitions, interval_days, ease_factor, next_review_at, created_at) VALUES (?, ?, ?, ?, 0, 0, 2.5, ?, ?)'
  ).run(cardId, req.params.deckId, parsed.data.front.trim(), parsed.data.back.trim(), now, now);
  res.status(201).json({ cardId });
});

communityRouter.patch('/flashcards/cards/:cardId', requireAuth, (req: AuthedRequest, res) => {
  const card = db
    .prepare(
      'SELECT f.id FROM flashcards f JOIN flashcard_decks d ON d.id = f.deck_id WHERE f.id = ? AND d.user_id = ?'
    )
    .get(req.params.cardId, req.user!.id);
  if (!card) {
    res.status(404).json({ error: 'Card not found' });
    return;
  }
  const schema = z.object({ front: z.string().min(1).max(1000), back: z.string().min(1).max(2000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid card content' });
    return;
  }
  db.prepare('UPDATE flashcards SET front = ?, back = ? WHERE id = ?').run(
    parsed.data.front.trim(),
    parsed.data.back.trim(),
    req.params.cardId
  );
  res.json({ ok: true });
});

communityRouter.delete('/flashcards/cards/:cardId', requireAuth, (req: AuthedRequest, res) => {
  db.prepare(
    'DELETE FROM flashcards WHERE id = ? AND deck_id IN (SELECT id FROM flashcard_decks WHERE user_id = ?)'
  ).run(req.params.cardId, req.user!.id);
  res.json({ ok: true });
});

communityRouter.post('/flashcards/cards/:cardId/review', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({ rating: z.enum(['again', 'hard', 'good', 'easy']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid review rating' });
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
    res.status(404).json({ error: 'Card not found' });
    return;
  }

  const next = computeNextReview(
    { repetitions: card.repetitions, intervalDays: card.interval_days, easeFactor: card.ease_factor },
    parsed.data.rating as ReviewRating
  );
  const now = new Date().toISOString();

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
});

// ==========================================
// SMART PROGRESS (TRANSPARENT NON-AI ANALYTICS)
// ==========================================
communityRouter.get('/progress/summary', requireAuth, (req: AuthedRequest, res) => {
  const targetUserId = String(req.query.userId || req.user!.id);

  if (targetUserId !== req.user!.id) {
    const isAdmin = req.user!.role === 'admin' || req.user!.role === 'super_admin';
    const isParent = Boolean(
      db
        .prepare('SELECT 1 FROM parent_child_links WHERE parent_id = ? AND child_id = ? AND guardian_consent_verified = 1')
        .get(req.user!.id, targetUserId)
    );
    if (!isAdmin && !isParent) {
      res.status(403).json({ error: 'Parents can only view linked children progress' });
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

  // Weekly & Monthly historical breakdown (real counts from DB)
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
});

// ==========================================
// XP & ACHIEVEMENTS
// ==========================================
communityRouter.get('/xp/overview', requireAuth, (req: AuthedRequest, res) => {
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
});

// ==========================================
// CAREER ROADMAP (RULES-BASED, NON-AI)
// ==========================================
const CAREER_ROADMAPS = [
  {
    id: 'roadmap-programming',
    field: 'Programming',
    titleAr: 'مسار هندسة البرمجيات وتطوير الويب',
    titleEn: 'Software Engineering & Web Development',
    tags: ['coding', 'logic', 'web', 'typescript'],
    prerequisitesAr: 'مهارات استخدام الحاسوب الأساسية والتفكير المنطقي',
    prerequisitesEn: 'Basic computer literacy and logical problem solving',
    skills: ['HTML & CSS', 'TypeScript', 'React & State Architecture', 'PostgreSQL & Security'],
    milestones: [
      { id: 'm1', titleAr: 'إتقان أساسيات البرمجة والأنواع', titleEn: 'Master Language & Type Foundations' },
      { id: 'm2', titleAr: 'بناء واجهة تفاعلية متجاوبة', titleEn: 'Build a Responsive Interactive Frontend' },
      { id: 'm3', titleAr: 'نشر مشروع تطبيقي في معرض المشاريع', titleEn: 'Publish a Portfolio Project' },
    ],
  },
  {
    id: 'roadmap-engineering',
    field: 'Engineering',
    titleAr: 'مسار الهندسة التطبيقية والأنظمة',
    titleEn: 'Applied Engineering & Systems',
    tags: ['engineering', 'math', 'systems', 'hardware'],
    prerequisitesAr: 'أساسيات الرياضيات والفيزياء للمرحلة الإعدادية/الثانوية',
    prerequisitesEn: 'Foundational school mathematics and physics',
    skills: ['Systems Modeling', 'Applied Linear Algebra', 'CAD & Prototyping', 'Safety & Standards'],
    milestones: [
      { id: 'm1', titleAr: 'فهم المبادئ الهندسية وتحليل النظم', titleEn: 'Systems Thinking & Analysis' },
      { id: 'm2', titleAr: 'تطبيق النمذجة الرياضية', titleEn: 'Mathematical Modeling Practice' },
      { id: 'm3', titleAr: 'توثيق مشروع هندسي مصغر', titleEn: 'Document a Mini Engineering Design' },
    ],
  },
  {
    id: 'roadmap-design',
    field: 'Design',
    titleAr: 'مسار تصميم واجهات وتجربة المستخدم',
    titleEn: 'UI/UX & Digital Product Design',
    tags: ['design', 'art', 'ui', 'accessibility'],
    prerequisitesAr: 'الاهتمام بالتصميم البصري والوضوح التنظيمي',
    prerequisitesEn: 'Interest in visual hierarchy and usability',
    skills: ['Typography & RTL/LTR', 'Color Contrast & WCAG', 'Wireframing', 'Design Systems'],
    milestones: [
      { id: 'm1', titleAr: 'دراسة التباين والشبكات البصرية', titleEn: 'Study Grid & Contrast Systems' },
      { id: 'm2', titleAr: 'تصميم نموذج تفاعلي ثنائي اللغة', titleEn: 'Design a Bilingual Prototype' },
    ],
  },
  {
    id: 'roadmap-science',
    field: 'Science',
    titleAr: 'مسار العلوم والرياضيات التطبيقية',
    titleEn: 'Applied Science & Mathematics',
    tags: ['science', 'math', 'physics', 'research'],
    prerequisitesAr: 'حب الاستكشاف العلمي والقياس التجريبي',
    prerequisitesEn: 'Curiosity in scientific method and quantitative reasoning',
    skills: ['Scientific Method', 'Algebra & Geometry', 'Data Interpretation', 'Lab Documentation'],
    milestones: [
      { id: 'm1', titleAr: 'إكمال مساق الرياضيات التأسيسية', titleEn: 'Complete Foundational Math Module' },
      { id: 'm2', titleAr: 'كتابة تقرير تجربة علمية', titleEn: 'Write a Structured Experiment Report' },
    ],
  },
  {
    id: 'roadmap-languages',
    field: 'Languages',
    titleAr: 'مسار اللغات والتواصل الأكاديمي',
    titleEn: 'Languages & Academic Communication',
    tags: ['languages', 'writing', 'arabic', 'english'],
    prerequisitesAr: 'مستوى أساسي في القراءة والكتابة',
    prerequisitesEn: 'Basic reading and writing fluency',
    skills: ['Structured Writing', 'Bilingual Presentation', 'Technical Vocabulary', 'Critical Reading'],
    milestones: [
      { id: 'm1', titleAr: 'بناء مجموعة بطاقات مفردات شخصية', titleEn: 'Build a Personal Vocabulary Deck' },
      { id: 'm2', titleAr: 'إعداد عرض تقديمي متكامل', titleEn: 'Prepare a Structured Presentation' },
    ],
  },
];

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
      const { data } = await admin
        .from('learning_paths')
        .select('*')
        .is('deleted_at', null)
        .eq('is_published', true)
        .order('sort_order', { ascending: true });
      dbPaths = (data || []) as typeof dbPaths;

      if (req.user) {
        const { data: progRows } = await admin
          .from('roadmap_progress')
          .select('roadmap_id, milestone_id')
          .eq('user_id', req.user.id);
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
    const schema = z.object({ roadmapId: z.string(), milestoneId: z.string() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid milestone' });
      return;
    }

    const admin = getSupabaseAdmin();
    if (admin) {
      const { data: existing } = await admin
        .from('roadmap_progress')
        .select('milestone_id')
        .eq('user_id', req.user!.id)
        .eq('roadmap_id', parsed.data.roadmapId)
        .eq('milestone_id', parsed.data.milestoneId)
        .maybeSingle();
      if (existing) {
        await admin
          .from('roadmap_progress')
          .delete()
          .eq('user_id', req.user!.id)
          .eq('roadmap_id', parsed.data.roadmapId)
          .eq('milestone_id', parsed.data.milestoneId);
        res.json({ completed: false });
      } else {
        await admin.from('roadmap_progress').insert({
          user_id: req.user!.id,
          roadmap_id: parsed.data.roadmapId,
          milestone_id: parsed.data.milestoneId,
          completed_at: new Date().toISOString(),
        });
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
communityRouter.get('/projects', optionalAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim();
  const mine = req.query.mine === '1';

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
});

communityRouter.post(
  '/projects',
  requireAuth,
  projectUpload.single('attachment'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().min(3).max(150),
      description: z.string().min(10).max(3000),
      category: z.string().min(2).max(60),
      visibility: z.enum(['public', 'private']).default('public'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project details' });
      return;
    }

    const cleanTitle = (await sanitizeUserContent(parsed.data.title.trim())).cleanedText;
    const cleanDesc = (await sanitizeUserContent(parsed.data.description.trim())).cleanedText;

    const projectId = randomUUID();
    const now = new Date().toISOString();
    const attachmentUrl = req.file ? `/uploads/${req.file.filename}` : null;

    db.prepare(
      'INSERT INTO projects (id, student_id, title, description, category, visibility, attachment_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(projectId, req.user!.id, cleanTitle, cleanDesc, parsed.data.category.trim(), parsed.data.visibility, attachmentUrl, now);

    awardXpServerSide(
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

communityRouter.delete('/projects/:id', requireAuth, (req: AuthedRequest, res) => {
  const proj = db.prepare('SELECT student_id FROM projects WHERE id = ?').get(req.params.id) as
    | { student_id: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  if (proj.student_id !== req.user!.id && req.user!.role !== 'admin' && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Not authorized' });
    return;
  }
  db.prepare('DELETE FROM projects WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

communityRouter.post('/projects/:id/like', requireAuth, (req: AuthedRequest, res) => {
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
});

communityRouter.get('/projects/:id/comments', optionalAuth, (req, res) => {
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
});

communityRouter.post(
  '/projects/:id/comments',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const schema = z.object({ body: z.string().min(1).max(1000) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Comment cannot be empty' });
      return;
    }
    const filtered = await sanitizeUserContent(parsed.data.body.trim());
    const commentId = randomUUID();
    db.prepare('INSERT INTO project_comments (id, project_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
      commentId,
      req.params.id,
      req.user!.id,
      filtered.cleanedText,
      new Date().toISOString()
    );
    res.status(201).json({ commentId, body: filtered.cleanedText });
  })
);

communityRouter.post(
  '/projects/:id/feedback',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!['teacher', 'teaching_assistant', 'admin', 'super_admin'].includes(req.user!.role)) {
      res.status(403).json({ error: 'Only teachers or authorized staff can post official project feedback' });
      return;
    }
    const schema = z.object({ feedback: z.string().min(3).max(1500) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Feedback is required' });
      return;
    }
    const filtered = await sanitizeUserContent(parsed.data.feedback.trim());
    db.prepare('UPDATE projects SET teacher_feedback = ? WHERE id = ?').run(filtered.cleanedText, req.params.id);
    res.json({ ok: true });
  })
);

// ==========================================
// EDU LEARN LIVE & WHITEBOARDS
// ==========================================
communityRouter.get('/live/meetings', requireAuth, (_req, res) => {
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
});

communityRouter.post('/live/meetings', requireAuth, (req: AuthedRequest, res) => {
  if (!['teacher', 'admin', 'super_admin'].includes(req.user!.role)) {
    res.status(403).json({ error: 'Only teachers or administrators can schedule live classes' });
    return;
  }
  const schema = z.object({
    title: z.string().min(3).max(150),
    courseId: z.string().nullable().optional(),
    scheduledFor: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid meeting title' });
    return;
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO live_meetings (id, host_id, course_id, title, scheduled_for, status, recording_consent_required, created_at) VALUES (?, ?, ?, ?, ?, 'active', 1, ?)"
  ).run(id, req.user!.id, parsed.data.courseId || null, parsed.data.title.trim(), parsed.data.scheduledFor || now, now);

  res.status(201).json({ meetingId: id });
});

communityRouter.get('/live/meetings/:id', requireAuth, (req: AuthedRequest, res) => {
  const meeting = db
    .prepare('SELECT m.*, u.full_name as host_name FROM live_meetings m JOIN users u ON u.id = m.host_id WHERE m.id = ?')
    .get(req.params.id);
  if (!meeting) {
    res.status(404).json({ error: 'Live classroom not found' });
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
});

communityRouter.get('/whiteboards', requireAuth, (req: AuthedRequest, res) => {
  const boards = db
    .prepare('SELECT id, owner_id, meeting_id, title, updated_at FROM whiteboards WHERE owner_id = ? ORDER BY updated_at DESC')
    .all(req.user!.id);
  res.json({ boards });
});

communityRouter.get('/whiteboards/:id', requireAuth, (req: AuthedRequest, res) => {
  const board = db.prepare('SELECT * FROM whiteboards WHERE id = ?').get(req.params.id) as
    | { id: string; owner_id: string; meeting_id: string | null; title: string; pages_json: string; updated_at: string }
    | undefined;
  if (!board) {
    res.status(404).json({ error: 'Whiteboard not found' });
    return;
  }
  res.json({
    board: {
      ...board,
      pages: JSON.parse(board.pages_json),
    },
  });
});

communityRouter.post('/whiteboards', requireAuth, (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().min(1).max(150),
    meetingId: z.string().nullable().optional(),
    pages: z.array(z.unknown()).default([{ id: 'page-1', elements: [] }]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid whiteboard payload' });
    return;
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO whiteboards (id, owner_id, meeting_id, title, pages_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    req.user!.id,
    parsed.data.meetingId || null,
    parsed.data.title.trim(),
    JSON.stringify(parsed.data.pages),
    now
  );
  res.status(201).json({ boardId: id });
});

communityRouter.put('/whiteboards/:id', requireAuth, (req: AuthedRequest, res) => {
  const board = db.prepare('SELECT owner_id FROM whiteboards WHERE id = ?').get(req.params.id) as
    | { owner_id: string }
    | undefined;
  if (!board) {
    res.status(404).json({ error: 'Whiteboard not found' });
    return;
  }
  if (board.owner_id !== req.user!.id) {
    res.status(403).json({ error: 'Only the whiteboard owner can overwrite saved pages' });
    return;
  }
  const schema = z.object({
    title: z.string().min(1).max(150).optional(),
    pages: z.array(z.unknown()),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid whiteboard pages' });
    return;
  }
  db.prepare('UPDATE whiteboards SET title = COALESCE(?, title), pages_json = ?, updated_at = ? WHERE id = ?').run(
    parsed.data.title?.trim() || null,
    JSON.stringify(parsed.data.pages),
    new Date().toISOString(),
    req.params.id
  );
  res.json({ ok: true });
});
