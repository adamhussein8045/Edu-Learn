import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Flag, Heart, Plus, RotateCw, Trash2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { apiFetch, getFriendlyClientError, validateUploadFile } from '../../lib/api';
import { UPLOAD_POLICIES } from '../../shared/errorCatalog';
import { EmptyState, ErrorBanner, FieldError, LoadingSkeleton } from '../../components/common/States';
import { SuperAdminEditShortcut } from '../../components/common/ConfirmDialog';

// ==========================================
// MANUAL SMART FLASHCARDS (SM-2, NO AI)
// ==========================================
export function FlashcardsPage() {
  const { lang, t, notify, openAiComingSoon } = useApp();
  const [decks, setDecks] = useState<Array<{ id: string; title: string; subject: string; cards_count: number; due_count: number }>>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [cards, setCards] = useState<Array<{ id: string; front: string; back: string; interval_days: number; next_review_at: string }>>([]);
  const [newDeckTitle, setNewDeckTitle] = useState('');
  const [newDeckSubject, setNewDeckSubject] = useState('');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [reviewIdx, setReviewIdx] = useState<number | null>(null);
  const [showBack, setShowBack] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [deckError, setDeckError] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDecks = () => {
    setLoadError(null);
    apiFetch<{ decks: typeof decks }>('/api/flashcards/decks')
      .then((res) => {
        setDecks(res.decks);
        if (!selectedDeckId && res.decks[0]) setSelectedDeckId(res.decks[0].id);
      })
      .catch((err) => {
        setLoadError(err);
      });
  };

  const loadCards = (deckId: string) => {
    apiFetch<{ cards: typeof cards }>(`/api/flashcards/decks/${deckId}/cards`)
      .then((res) => setCards(res.cards))
      .catch((err) => notify(err, 'error'));
  };

  useEffect(() => {
    loadDecks();
  }, []);

  useEffect(() => {
    if (selectedDeckId) loadCards(selectedDeckId);
  }, [selectedDeckId]);

  const handleCreateDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeckTitle.trim()) {
      setDeckError(lang === 'ar' ? 'يرجى إدخال عنوان للمجموعة.' : 'Please enter a deck title.');
      return;
    }
    setDeckError(null);
    setBusy(true);
    try {
      await apiFetch('/api/flashcards/decks', {
        method: 'POST',
        body: JSON.stringify({ title: newDeckTitle.trim(), subject: newDeckSubject.trim() }),
      });
      setNewDeckTitle('');
      setNewDeckSubject('');
      notify(lang === 'ar' ? 'تم إنشاء المجموعة' : 'Deck created', 'success');
      loadDecks();
    } catch (err) {
      const friendly = getFriendlyClientError(err, lang);
      setDeckError(friendly.fieldErrors.title || friendly.message);
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDeckId) return;
    if (!front.trim() || !back.trim()) {
      setCardError(
        lang === 'ar'
          ? 'يرجى إدخال السؤال (الوجه الأمامي) والإجابة (الوجه الخلفي).'
          : 'Please enter both the front question and back answer.'
      );
      return;
    }
    setCardError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/flashcards/decks/${selectedDeckId}/cards`, {
        method: 'POST',
        body: JSON.stringify({ front: front.trim(), back: back.trim() }),
      });
      setFront('');
      setBack('');
      loadCards(selectedDeckId);
      loadDecks();
    } catch (err) {
      const friendly = getFriendlyClientError(err, lang);
      setCardError(friendly.fieldErrors.front || friendly.fieldErrors.back || friendly.message);
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/flashcards/cards/${cardId}`, { method: 'DELETE' });
      if (selectedDeckId) loadCards(selectedDeckId);
      loadDecks();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (cardId: string, rating: 'again' | 'hard' | 'good' | 'easy') => {
    setBusy(true);
    try {
      await apiFetch(`/api/flashcards/cards/${cardId}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating }),
      });
      setShowBack(false);
      if (reviewIdx !== null && reviewIdx + 1 < cards.length) {
        setReviewIdx(reviewIdx + 1);
      } else {
        setReviewIdx(null);
        notify(lang === 'ar' ? 'انتهت جلسة المراجعة!' : 'Review session complete!', 'success');
      }
      if (selectedDeckId) loadCards(selectedDeckId);
      loadDecks();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.flashcards}</h1>
          <p className="text-xs text-slate-500">
            {lang === 'ar'
              ? 'مراجعة يدوية بتقنية التكرار المتباعد (SM-2) بدون ذكاء اصطناعي.'
              : 'Manual decks powered by deterministic SM-2 spaced repetition.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => openAiComingSoon(t.ai.studentFeatures[2])}
          className="px-4 py-2 rounded-xl border border-[#7547E8] text-[#7547E8] text-xs font-semibold"
        >
          {lang === 'ar' ? 'توليد بطاقات بالـ AI (قريباً)' : 'AI Flashcard Generation (Coming Soon)'}
        </button>
      </div>

      {Boolean(loadError) && <ErrorBanner error={loadError} onRetry={loadDecks} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-4">
          <form noValidate onSubmit={handleCreateDeck} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <h2 className="text-sm font-bold">{lang === 'ar' ? 'مجموعة جديدة' : 'New Deck'}</h2>
            <input
              placeholder={lang === 'ar' ? 'عنوان المجموعة' : 'Deck title'}
              value={newDeckTitle}
              onChange={(e) => {
                setNewDeckTitle(e.target.value);
                setDeckError(null);
              }}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
            <input
              placeholder={lang === 'ar' ? 'المادة / التخصص' : 'Subject'}
              value={newDeckSubject}
              onChange={(e) => setNewDeckSubject(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
            <FieldError message={deckError} />
            <button type="submit" disabled={busy} className="w-full py-2 rounded-xl bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-60">
              {busy ? t.common.loading : t.common.create}
            </button>
          </form>

          <div className="space-y-2">
            {decks.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setSelectedDeckId(d.id);
                  setReviewIdx(null);
                }}
                className={`w-full text-start p-4 rounded-2xl border transition-colors ${
                  selectedDeckId === d.id
                    ? 'border-[#1769FF] bg-[#1769FF]/5'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <p className="font-bold text-sm text-[#071A3D] dark:text-white">{d.title}</p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {d.subject ? `${d.subject} · ` : ''}
                  {d.cards_count} {lang === 'ar' ? 'بطاقات' : 'cards'} · {d.due_count} {lang === 'ar' ? 'مستحقة' : 'due'}
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-8 space-y-5">
          {!selectedDeckId ? (
            <EmptyState title={lang === 'ar' ? 'أنشئ مجموعة للبدء' : 'Create a deck to begin'} />
          ) : reviewIdx !== null && cards[reviewIdx] ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-6">
              <p className="text-xs text-slate-500 tabular-nums">
                {reviewIdx + 1} / {cards.length}
              </p>
              <p className="text-xl font-bold text-[#071A3D] dark:text-white">{cards[reviewIdx].front}</p>
              {showBack ? (
                <>
                  <p className="text-base text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-4">
                    {cards[reviewIdx].back}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {(['again', 'hard', 'good', 'easy'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        disabled={busy}
                        onClick={() => handleReview(cards[reviewIdx].id, r)}
                        className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold hover:border-[#1769FF] disabled:opacity-60"
                      >
                        {r.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowBack(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold"
                >
                  <RotateCw className="w-4 h-4" />
                  <span>{lang === 'ar' ? 'إظهار الإجابة' : 'Reveal Answer'}</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <form noValidate onSubmit={handleAddCard} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold">{lang === 'ar' ? 'إضافة بطاقة يدوياً' : 'Add Card Manually'}</h2>
                  {cards.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewIdx(0);
                        setShowBack(false);
                      }}
                      className="px-4 py-1.5 rounded-xl bg-[#071A3D] dark:bg-[#1769FF] text-white text-xs font-semibold"
                    >
                      {lang === 'ar' ? 'بدء المراجعة' : 'Start Review'}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    placeholder={lang === 'ar' ? 'الوجه الأمامي (السؤال / المصطلح)' : 'Front (Question / Term)'}
                    value={front}
                    onChange={(e) => {
                      setFront(e.target.value);
                      setCardError(null);
                    }}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                  />
                  <input
                    placeholder={lang === 'ar' ? 'الوجه الخلفي (الإجابة)' : 'Back (Answer)'}
                    value={back}
                    onChange={(e) => {
                      setBack(e.target.value);
                      setCardError(null);
                    }}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                  />
                </div>
                <FieldError message={cardError} />
                <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60">
                  <Plus className="w-3.5 h-3.5" />
                  <span>{busy ? t.common.loading : lang === 'ar' ? 'إضافة بطاقة' : 'Add Card'}</span>
                </button>
              </form>

              <div className="space-y-2">
                {cards.map((card) => (
                  <div
                    key={card.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-4"
                  >
                    <div className="space-y-0.5 text-sm">
                      <p className="font-bold text-[#071A3D] dark:text-white">{card.front}</p>
                      <p className="text-slate-600 dark:text-slate-300">{card.back}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteCard(card.id)}
                      aria-label={`Delete ${card.front}`}
                      className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ==========================================
// SMART PROGRESS PAGE (TRANSPARENT NON-AI)
// ==========================================
export function SmartProgressPage() {
  const { lang, t } = useApp();
  const [searchParams] = useSearchParams();
  const targetUserId = searchParams.get('userId');
  const [data, setData] = useState<{
    analysis: {
      overallCompletionRate: number;
      averageQuizAccuracy: number | null;
      strengths: Array<{ courseId: string; courseTitleAr: string; courseTitleEn: string; formulaExplanationAr: string; formulaExplanationEn: string }>;
      areasNeedingImprovement: Array<{ courseId: string; courseTitleAr: string; courseTitleEn: string; formulaExplanationAr: string; formulaExplanationEn: string }>;
      revisionSuggestions: Array<{ courseId: string; courseTitleAr: string; courseTitleEn: string; formulaExplanationAr: string; formulaExplanationEn: string }>;
    };
    courseBreakdown: Array<{ courseId: string; courseTitleAr: string; courseTitleEn: string; totalLessons: number; completedLessons: number; averageQuizScore: number | null }>;
    weeklyCompletions: Array<{ day: string; count: number }>;
  } | null>(null);

  const [loadError, setLoadError] = useState<unknown>(null);

  const loadProgress = useCallback(() => {
    setLoadError(null);
    const qs = targetUserId ? `?userId=${encodeURIComponent(targetUserId)}` : '';
    apiFetch<NonNullable<typeof data>>(`/api/progress/summary${qs}`)
      .then(setData)
      .catch((err) => setLoadError(err));
  }, [targetUserId]);

  useEffect(() => {
    loadProgress();
  }, [loadProgress]);

  if (!data && loadError) return <ErrorBanner error={loadError} onRetry={loadProgress} />;
  if (!data) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.progress}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">{t.home.progressIntroDesc}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500">{lang === 'ar' ? 'معدل الإنجاز الكلي' : 'Overall Completion Rate'}</p>
          <p className="text-3xl font-bold text-[#1769FF] tabular-nums">{data.analysis.overallCompletionRate}%</p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs text-slate-500">{lang === 'ar' ? 'متوسط درجات الاختبارات' : 'Average Quiz Accuracy'}</p>
          <p className="text-3xl font-bold text-[#071A3D] dark:text-white tabular-nums">
            {data.analysis.averageQuizAccuracy !== null ? `${data.analysis.averageQuizAccuracy}%` : '—'}
          </p>
        </div>
      </div>

      {/* Course Progress Chart (Clean SVG Bars) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-base font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'التقدم حسب الدورة' : 'Course Completion Breakdown'}
        </h2>
        {data.courseBreakdown.length === 0 ? (
          <p className="text-sm text-slate-500">{t.common.empty}</p>
        ) : (
          <div className="space-y-3">
            {data.courseBreakdown.map((c) => {
              const pct = c.totalLessons > 0 ? Math.round((c.completedLessons / c.totalLessons) * 100) : 0;
              return (
                <div key={c.courseId} className="space-y-1">
                  <div className="flex justify-between text-xs font-medium">
                    <span>{lang === 'ar' ? c.courseTitleAr : c.courseTitleEn}</span>
                    <span className="tabular-nums">{c.completedLessons}/{c.totalLessons} ({pct}%)</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-[#1769FF]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Transparent Rules Explanations */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <h3 className="font-bold text-sm text-emerald-700 dark:text-emerald-400">
            {lang === 'ar' ? 'نقاط القوة' : 'Strengths'}
          </h3>
          {data.analysis.strengths.length === 0 ? (
            <p className="text-xs text-slate-500">{t.common.empty}</p>
          ) : (
            data.analysis.strengths.map((s) => (
              <div key={s.courseId} className="text-xs space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                <p className="font-semibold">{lang === 'ar' ? s.courseTitleAr : s.courseTitleEn}</p>
                <p className="text-slate-500">{lang === 'ar' ? s.formulaExplanationAr : s.formulaExplanationEn}</p>
              </div>
            ))
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <h3 className="font-bold text-sm text-amber-700 dark:text-amber-400">
            {lang === 'ar' ? 'مجالات تحتاج تحسيناً' : 'Areas Needing Improvement'}
          </h3>
          {data.analysis.areasNeedingImprovement.length === 0 ? (
            <p className="text-xs text-slate-500">{t.common.empty}</p>
          ) : (
            data.analysis.areasNeedingImprovement.map((s) => (
              <div key={s.courseId} className="text-xs space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                <p className="font-semibold">{lang === 'ar' ? s.courseTitleAr : s.courseTitleEn}</p>
                <p className="text-slate-500">{lang === 'ar' ? s.formulaExplanationAr : s.formulaExplanationEn}</p>
              </div>
            ))
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <h3 className="font-bold text-sm text-[#1769FF]">
            {lang === 'ar' ? 'اقتراحات المراجعة' : 'Revision Suggestions'}
          </h3>
          {data.analysis.revisionSuggestions.length === 0 ? (
            <p className="text-xs text-slate-500">{t.common.empty}</p>
          ) : (
            data.analysis.revisionSuggestions.map((s) => (
              <div key={s.courseId} className="text-xs space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                <p className="font-semibold">{lang === 'ar' ? s.courseTitleAr : s.courseTitleEn}</p>
                <p className="text-slate-500">{lang === 'ar' ? s.formulaExplanationAr : s.formulaExplanationEn}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ==========================================
// CAREER ROADMAP (RULES-BASED, NON-AI)
// ==========================================
export function CareerRoadmapPage() {
  const { lang, t, user, notify } = useApp();
  const [interests, setInterests] = useState<string[]>([]);
  const [roadmaps, setRoadmaps] = useState<
    Array<{
      id: string;
      field: string;
      titleAr: string;
      titleEn: string;
      prerequisitesAr: string;
      prerequisitesEn: string;
      skills: string[];
      matchScore: number;
      milestones: Array<{ id: string; titleAr: string; titleEn: string; completed: boolean }>;
    }>
  >([]);

  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const interestOptions = ['coding', 'web', 'engineering', 'math', 'design', 'science', 'languages'];

  const loadRoadmaps = (selected: string[]) => {
    setLoadError(null);
    const qs = selected.length > 0 ? `?interests=${encodeURIComponent(selected.join(','))}` : '';
    apiFetch<{ roadmaps: typeof roadmaps }>(`/api/roadmap${qs}`)
      .then((res) => setRoadmaps(res.roadmaps))
      .catch((err) => setLoadError(err));
  };

  useEffect(() => {
    loadRoadmaps(interests);
  }, [interests]);

  const toggleInterest = (tag: string) => {
    setInterests((prev) => (prev.includes(tag) ? prev.filter((i) => i !== tag) : [...prev, tag]));
  };

  const toggleMilestone = async (roadmapId: string, milestoneId: string) => {
    if (!user) {
      notify(lang === 'ar' ? 'سجل الدخول لحفظ تقدم المسار' : 'Sign in to track roadmap milestones', 'info');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/roadmap/milestone/toggle', {
        method: 'POST',
        body: JSON.stringify({ roadmapId, milestoneId }),
      });
      loadRoadmaps(interests);
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.roadmap}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{t.home.roadmapIntroDesc}</p>
        </div>
        <SuperAdminEditShortcut tab="education" labelAr="إدارة المسارات" labelEn="Manage Paths" />
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <p className="text-xs font-semibold text-slate-500">
          {lang === 'ar' ? 'اختر اهتماماتك لترتيب المسارات الأنسب (بناءً على القواعد):' : 'Select interests to rank matching roadmaps (rules-based):'}
        </p>
        <div className="flex flex-wrap gap-2">
          {interestOptions.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => toggleInterest(tag)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                interests.includes(tag)
                  ? 'bg-[#1769FF] border-[#1769FF] text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      {Boolean(loadError) && roadmaps.length === 0 ? (
        <ErrorBanner error={loadError} onRetry={() => loadRoadmaps(interests)} />
      ) : roadmaps.length === 0 ? (
        <EmptyState title={t.common.empty} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {roadmaps.map((rm) => (
          <div
            key={rm.id}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs text-[#1769FF] font-semibold">{rm.field}</p>
                <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
                  {lang === 'ar' ? rm.titleAr : rm.titleEn}
                </h2>
              </div>
              {rm.matchScore > 0 && (
                <span className="text-xs font-semibold text-emerald-600 tabular-nums">
                  +{rm.matchScore} match
                </span>
              )}
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              <strong>{lang === 'ar' ? 'المتطلبات المسبقة:' : 'Prerequisites:'}</strong>{' '}
              {lang === 'ar' ? rm.prerequisitesAr : rm.prerequisitesEn}
            </p>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              <strong>{lang === 'ar' ? 'المهارات:' : 'Skills:'}</strong> {rm.skills.join(' · ')}
            </p>

            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {rm.milestones.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={busy}
                  onClick={() => toggleMilestone(rm.id, m.id)}
                  className="w-full text-start flex items-center gap-2.5 text-sm py-1.5 disabled:opacity-60"
                >
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${m.completed ? 'text-emerald-600' : 'text-slate-300 dark:text-slate-600'}`}
                  />
                  <span className={m.completed ? 'line-through text-slate-400' : ''}>
                    {lang === 'ar' ? m.titleAr : m.titleEn}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
        </div>
      )}
    </div>
  );
}

// ==========================================
// STUDENT PROJECTS PORTFOLIO
// ==========================================
export function ProjectsPage() {
  const { lang, t, user, notify, refreshUser } = useApp();
  const [projects, setProjects] = useState<
    Array<{
      id: string;
      student_id: string;
      title: string;
      description: string;
      category: string;
      visibility: string;
      attachment_url: string | null;
      teacher_feedback: string | null;
      author_name: string;
      likes_count: number;
      comments_count: number;
    }>
  >([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Programming');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [file, setFile] = useState<File | null>(null);
  const [commentText, setCommentText] = useState<Record<string, string>>({});
  const [commentsMap, setCommentsMap] = useState<Record<string, Array<{ id: string; author_name: string; body: string }>>>({});
  const [loadError, setLoadError] = useState<unknown>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [descError, setDescError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadProjects = () => {
    setLoadError(null);
    apiFetch<{ projects: typeof projects }>('/api/projects')
      .then((res) => setProjects(res.projects))
      .catch((err) => setLoadError(err));
  };

  useEffect(() => {
    loadProjects();
  }, []);

  const handleAttachmentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] || null;
    if (!selected) {
      setFile(null);
      setFileError(null);
      return;
    }
    const check = validateUploadFile(selected, UPLOAD_POLICIES.PROJECT_ATTACHMENT, lang);
    if (!check.valid) {
      const msg = check.hint ? `${check.error} ${check.hint}` : check.error || '';
      setFileError(msg);
      notify(check.error || msg, 'error', check.hint);
      setFile(null);
      e.target.value = '';
      return;
    }
    setFileError(null);
    setFile(selected);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    let hasError = false;
    if (title.trim().length < 3) {
      setTitleError(lang === 'ar' ? 'يجب أن يكون عنوان المشروع 3 أحرف على الأقل.' : 'Project title must be at least 3 characters.');
      hasError = true;
    } else {
      setTitleError(null);
    }
    if (description.trim().length < 10) {
      setDescError(lang === 'ar' ? 'يجب أن يكون وصف المشروع 10 أحرف على الأقل.' : 'Project description must be at least 10 characters.');
      hasError = true;
    } else {
      setDescError(null);
    }
    if (file) {
      const check = validateUploadFile(file, UPLOAD_POLICIES.PROJECT_ATTACHMENT, lang);
      if (!check.valid) {
        const msg = check.hint ? `${check.error} ${check.hint}` : check.error || '';
        setFileError(msg);
        notify(check.error || msg, 'error', check.hint);
        hasError = true;
      }
    }
    if (hasError) return;

    const fd = new FormData();
    fd.append('title', title.trim());
    fd.append('description', description.trim());
    fd.append('category', category);
    fd.append('visibility', visibility);
    if (file) fd.append('attachment', file);

    setBusy(true);
    try {
      await apiFetch('/api/projects', { method: 'POST', body: fd });
      setTitle('');
      setDescription('');
      setFile(null);
      setFileError(null);
      notify(lang === 'ar' ? 'تم نشر المشروع (+60 XP)' : 'Project published (+60 XP)', 'success');
      await refreshUser();
      loadProjects();
    } catch (err) {
      const friendly = getFriendlyClientError(err, lang);
      if (friendly.fieldErrors.title) setTitleError(friendly.fieldErrors.title);
      if (friendly.fieldErrors.description) setDescError(friendly.fieldErrors.description);
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLike = async (id: string) => {
    if (!user) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${id}/like`, { method: 'POST' });
      loadProjects();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadComments = async (id: string) => {
    try {
      const res = await apiFetch<{ comments: Array<{ id: string; author_name: string; body: string }> }>(
        `/api/projects/${id}/comments`
      );
      setCommentsMap((prev) => ({ ...prev, [id]: res.comments }));
    } catch (err) {
      notify(err, 'error');
    }
  };

  const handleComment = async (id: string) => {
    const body = commentText[id]?.trim();
    if (!body) {
      notify(lang === 'ar' ? 'اكتب تعليقاً قبل الإرسال.' : 'Write a comment before submitting.', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      setCommentText((prev) => ({ ...prev, [id]: '' }));
      loadComments(id);
      loadProjects();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReportProject = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ targetType: 'project', targetId: id, reason: 'Reported project' }),
      });
      notify(lang === 'ar' ? 'تم إرسال البلاغ للمراجعة' : 'Report submitted for review', 'info');
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.projects}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">{t.home.projectsIntroDesc}</p>
      </div>

      {user && (
        <form
          noValidate
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <h2 className="font-bold text-base text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'إضافة مشروع طلابي جديد' : 'Add Student Project'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <input
                placeholder={lang === 'ar' ? 'عنوان المشروع' : 'Project title'}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleError(null);
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={titleError} />
            </div>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm h-10"
            >
              <option value="Programming">Programming</option>
              <option value="Engineering">Engineering</option>
              <option value="Science">Science</option>
              <option value="Design">Design</option>
            </select>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm h-10"
            >
              <option value="public">{lang === 'ar' ? 'عام' : 'Public'}</option>
              <option value="private">{lang === 'ar' ? 'خاص' : 'Private'}</option>
            </select>
          </div>
          <div>
            <textarea
              rows={2}
              placeholder={lang === 'ar' ? 'وصف المشروع والأدوات المستخدمة' : 'Project description'}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setDescError(null);
              }}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
            <FieldError message={descError} />
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                onChange={handleAttachmentChange}
                className="text-xs"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                {lang === 'ar'
                  ? `الصيغ المسموحة: ${UPLOAD_POLICIES.PROJECT_ATTACHMENT.acceptedFormatsAr} (بحد أقصى ${UPLOAD_POLICIES.PROJECT_ATTACHMENT.maxSizeMb} ميجابايت)`
                  : `Accepted: ${UPLOAD_POLICIES.PROJECT_ATTACHMENT.acceptedFormatsEn} (max ${UPLOAD_POLICIES.PROJECT_ATTACHMENT.maxSizeMb} MB)`}
              </p>
              <FieldError message={fileError} />
            </div>
            <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-60">
              {busy ? t.common.loading : lang === 'ar' ? 'نشر المشروع' : 'Publish Project'}
            </button>
          </div>
        </form>
      )}

      {Boolean(loadError) && projects.length === 0 ? (
        <ErrorBanner error={loadError} onRetry={loadProjects} />
      ) : projects.length === 0 ? (
        <EmptyState title={t.common.empty} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {projects.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{p.category} · {p.author_name}</span>
                <span>{p.visibility}</span>
              </div>
              <h3 className="text-lg font-bold text-[#071A3D] dark:text-white">{p.title}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">{p.description}</p>
              {p.attachment_url && (
                <a
                  href={p.attachment_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-xs font-semibold text-[#1769FF] hover:underline"
                >
                  {lang === 'ar' ? 'عرض المرفق' : 'View Attachment'}
                </a>
              )}
              {p.teacher_feedback && (
                <p className="text-xs p-3 rounded-xl bg-[#F5F8FF] dark:bg-slate-800">
                  <strong>{lang === 'ar' ? 'ملاحظات المعلم:' : 'Teacher Feedback:'}</strong> {p.teacher_feedback}
                </p>
              )}

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-4">
                  <button type="button" disabled={busy} onClick={() => handleLike(p.id)} className="inline-flex items-center gap-1 hover:text-red-600 disabled:opacity-60">
                    <Heart className="w-4 h-4" />
                    <span className="tabular-nums">{p.likes_count}</span>
                  </button>
                  <button type="button" onClick={() => loadComments(p.id)} className="text-[#1769FF] hover:underline tabular-nums">
                    {p.comments_count} {lang === 'ar' ? 'تعليقات' : 'comments'}
                  </button>
                </div>
                {user && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Report ${p.title}`}
                    onClick={() => handleReportProject(p.id)}
                    className="text-amber-600 hover:underline inline-flex items-center gap-1 disabled:opacity-60"
                  >
                    <Flag className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {commentsMap[p.id] && (
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {commentsMap[p.id].map((cm) => (
                    <p key={cm.id} className="text-xs text-slate-600 dark:text-slate-300">
                      <strong>{cm.author_name}:</strong> {cm.body}
                    </p>
                  ))}
                  {user && (
                    <div className="flex gap-2">
                      <input
                        value={commentText[p.id] || ''}
                        onChange={(e) => setCommentText((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder={lang === 'ar' ? 'أضف تعليقاً...' : 'Write a comment...'}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleComment(p.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60"
                      >
                        {t.common.submit}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
