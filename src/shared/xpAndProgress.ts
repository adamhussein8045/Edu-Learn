export interface LevelInfo {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPercent: number;
}

/**
 * Level curve: Level N requires 100 * (N - 1)^1.5 cumulative XP.
 * L1: 0, L2: 100, L3: 283, L4: 520, L5: 800, etc.
 */
export function getLevelFromXp(xpTotal: number): LevelInfo {
  const safeXp = Math.max(0, Math.floor(xpTotal));
  let level = 1;
  while (true) {
    const nextThreshold = Math.floor(100 * Math.pow(level, 1.5));
    if (safeXp < nextThreshold) {
      const prevThreshold = level === 1 ? 0 : Math.floor(100 * Math.pow(level - 1, 1.5));
      const span = Math.max(1, nextThreshold - prevThreshold);
      const currentLevelXp = safeXp - prevThreshold;
      return {
        level,
        currentLevelXp,
        nextLevelXp: span,
        progressPercent: Math.min(100, Math.round((currentLevelXp / span) * 100)),
      };
    }
    level += 1;
    if (level > 100) {
      return {
        level: 100,
        currentLevelXp: safeXp,
        nextLevelXp: safeXp,
        progressPercent: 100,
      };
    }
  }
}

export interface CourseMetricInput {
  courseId: string;
  courseTitleAr: string;
  courseTitleEn: string;
  subjectAr: string;
  subjectEn: string;
  totalLessons: number;
  completedLessons: number;
  averageQuizScore: number | null; // 0..100
  lastActivityDaysAgo: number | null;
}

export interface SmartProgressRecommendation {
  type: 'strength' | 'needs_improvement' | 'revision_due';
  courseId: string;
  courseTitleAr: string;
  courseTitleEn: string;
  formulaExplanationAr: string;
  formulaExplanationEn: string;
}

export interface SmartProgressAnalysis {
  overallCompletionRate: number;
  averageQuizAccuracy: number | null;
  strengths: SmartProgressRecommendation[];
  areasNeedingImprovement: SmartProgressRecommendation[];
  revisionSuggestions: SmartProgressRecommendation[];
}

/**
 * Transparent, deterministic rules-based progress analyzer (non-AI).
 * Rules:
 * - Strength: completionRate >= 70% OR averageQuizScore >= 80%
 * - Needs improvement: averageQuizScore < 65% OR (totalLessons > 0 && completionRate < 35%)
 * - Revision suggestion: lastActivityDaysAgo >= 7 AND completionRate < 100%
 */
export function analyzeSmartProgress(courses: CourseMetricInput[]): SmartProgressAnalysis {
  if (courses.length === 0) {
    return {
      overallCompletionRate: 0,
      averageQuizAccuracy: null,
      strengths: [],
      areasNeedingImprovement: [],
      revisionSuggestions: [],
    };
  }

  let totalLessonsAll = 0;
  let completedLessonsAll = 0;
  const quizScores: number[] = [];

  const strengths: SmartProgressRecommendation[] = [];
  const areasNeedingImprovement: SmartProgressRecommendation[] = [];
  const revisionSuggestions: SmartProgressRecommendation[] = [];

  for (const c of courses) {
    totalLessonsAll += c.totalLessons;
    completedLessonsAll += c.completedLessons;
    const rate = c.totalLessons > 0 ? Math.round((c.completedLessons / c.totalLessons) * 100) : 0;

    if (c.averageQuizScore !== null) {
      quizScores.push(c.averageQuizScore);
    }

    if (rate >= 70 || (c.averageQuizScore !== null && c.averageQuizScore >= 80)) {
      strengths.push({
        type: 'strength',
        courseId: c.courseId,
        courseTitleAr: c.courseTitleAr,
        courseTitleEn: c.courseTitleEn,
        formulaExplanationAr: `تم احتسابها كنقطة قوة لأن نسبة الإنجاز ${rate}%${c.averageQuizScore !== null ? ` ومتوسط الاختبارات ${Math.round(c.averageQuizScore)}%` : ''} (الحد الأدنى: 70% إنجاز أو 80% اختبارات).`,
        formulaExplanationEn: `Marked as strength because completion is ${rate}%${c.averageQuizScore !== null ? ` and quiz avg is ${Math.round(c.averageQuizScore)}%` : ''} (threshold: >=70% completion or >=80% quiz avg).`,
      });
    }

    if ((c.averageQuizScore !== null && c.averageQuizScore < 65) || (c.totalLessons > 0 && rate < 35)) {
      areasNeedingImprovement.push({
        type: 'needs_improvement',
        courseId: c.courseId,
        courseTitleAr: c.courseTitleAr,
        courseTitleEn: c.courseTitleEn,
        formulaExplanationAr: `تحتاج لتحسين لأن ${c.averageQuizScore !== null && c.averageQuizScore < 65 ? `متوسط الاختبارات ${Math.round(c.averageQuizScore)}% (أقل من 65%)` : `نسبة الإنجاز ${rate}% (أقل من 35%)`}.`,
        formulaExplanationEn: `Flagged for improvement because ${c.averageQuizScore !== null && c.averageQuizScore < 65 ? `quiz avg is ${Math.round(c.averageQuizScore)}% (<65%)` : `completion is ${rate}% (<35%)`}.`,
      });
    }

    if (c.lastActivityDaysAgo !== null && c.lastActivityDaysAgo >= 7 && rate < 100) {
      revisionSuggestions.push({
        type: 'revision_due',
        courseId: c.courseId,
        courseTitleAr: c.courseTitleAr,
        courseTitleEn: c.courseTitleEn,
        formulaExplanationAr: `مقترح للمراجعة لأن آخر نشاط كان منذ ${c.lastActivityDaysAgo} يوماً (7 أيام أو أكثر) والدورة غير مكتملة (${rate}%).`,
        formulaExplanationEn: `Suggested for revision because last activity was ${c.lastActivityDaysAgo} days ago (>=7 days) and course is ${rate}% complete.`,
      });
    }
  }

  const overallCompletionRate =
    totalLessonsAll > 0 ? Math.round((completedLessonsAll / totalLessonsAll) * 100) : 0;
  const averageQuizAccuracy =
    quizScores.length > 0
      ? Math.round(quizScores.reduce((a, b) => a + b, 0) / quizScores.length)
      : null;

  return {
    overallCompletionRate,
    averageQuizAccuracy,
    strengths,
    areasNeedingImprovement,
    revisionSuggestions,
  };
}

export interface RoadmapInterestMatch {
  roadmapId: string;
  score: number;
  matchedInterests: string[];
}

/**
 * Rules-based career roadmap scoring from selected interests (non-AI).
 */
export function rankRoadmapsByInterests(
  roadmaps: Array<{ id: string; tags: string[] }>,
  selectedInterests: string[]
): RoadmapInterestMatch[] {
  const interestSet = new Set(selectedInterests.map((s) => s.trim().toLowerCase()));
  return roadmaps
    .map((r) => {
      const matched = r.tags.filter((tag) => interestSet.has(tag.toLowerCase()));
      return {
        roadmapId: r.id,
        score: matched.length,
        matchedInterests: matched,
      };
    })
    .sort((a, b) => b.score - a.score);
}
