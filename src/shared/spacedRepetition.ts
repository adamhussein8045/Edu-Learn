export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

export interface FlashcardScheduleState {
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  nextReviewAt: string;
}

const RATING_TO_QUALITY: Record<ReviewRating, number> = {
  again: 1,
  hard: 3,
  good: 4,
  easy: 5,
};

/**
 * Pure SM-2 spaced repetition calculation (deterministic, non-AI).
 */
export function computeNextReview(
  current: { repetitions: number; intervalDays: number; easeFactor: number },
  rating: ReviewRating,
  nowMs: number = Date.now()
): FlashcardScheduleState {
  const quality = RATING_TO_QUALITY[rating];
  let repetitions = current.repetitions;
  let intervalDays = current.intervalDays;
  let easeFactor = current.easeFactor;

  if (quality < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.round(intervalDays * easeFactor);
    }
    repetitions += 1;
  }

  easeFactor = easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  if (easeFactor < 1.3) {
    easeFactor = 1.3;
  }
  easeFactor = Math.round(easeFactor * 100) / 100;

  if (rating === 'hard' && intervalDays > 1) {
    intervalDays = Math.max(1, Math.round(intervalDays * 0.8));
  } else if (rating === 'easy') {
    intervalDays = Math.max(intervalDays + 1, Math.round(intervalDays * 1.25));
  }

  const nextReviewAt = new Date(nowMs + intervalDays * 24 * 60 * 60 * 1000).toISOString();
  return {
    repetitions,
    intervalDays,
    easeFactor,
    nextReviewAt,
  };
}
