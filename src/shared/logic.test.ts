import test from 'node:test';
import assert from 'node:assert/strict';
import { filterProfanity, DEFAULT_MODERATION_DICTIONARY, PROFANITY_MASK } from './profanity';
import { computeMessageReceiptSummary } from './messaging';
import {
  generateFriendshipCode,
  isValidFriendshipCode,
  hashFriendshipCode,
} from './friendshipCode';
import { computeNextReview } from './spacedRepetition';
import { getLevelFromXp, analyzeSmartProgress, rankRoadmapsByInterests } from './xpAndProgress';
import { getDefaultPrivacySettings, resolvePublicProfileView } from './privacy';
import type { UserProfile } from './types';

test('profanity filter masks English & Arabic variants with **** without false positives', () => {
  const clean = filterProfanity(
    'Hello classmates, let us finish our class assignment and assessment in تحليل البيانات الهندسية.',
    DEFAULT_MODERATION_DICTIONARY
  );
  assert.equal(clean.flagged, false);
  assert.equal(
    clean.cleanedText,
    'Hello classmates, let us finish our class assignment and assessment in تحليل البيانات الهندسية.'
  );

  const englishVar = filterProfanity('You are f.u.c.k and stuuuupid!', DEFAULT_MODERATION_DICTIONARY);
  assert.equal(englishVar.flagged, true);
  assert.ok(!englishVar.cleanedText.toLowerCase().includes('fuck'));
  assert.ok(englishVar.cleanedText.includes(PROFANITY_MASK));

  const spacedEn = filterProfanity('Stop being f u c k rude', DEFAULT_MODERATION_DICTIONARY);
  assert.equal(spacedEn.flagged, true);
  assert.ok(spacedEn.cleanedText.includes(PROFANITY_MASK));

  const leetAndWild = filterProfanity('What a b1tch and f*ck sh!t', DEFAULT_MODERATION_DICTIONARY);
  assert.equal(leetAndWild.flagged, true);
  assert.equal((leetAndWild.cleanedText.match(/\*\*\*\*/g) || []).length >= 3, true);

  const zeroWidthAndHomoglyph = filterProfanity('You are а\u200Bsshole and fuuuuuck', DEFAULT_MODERATION_DICTIONARY);
  assert.equal(zeroWidthAndHomoglyph.flagged, true);
  assert.ok(zeroWidthAndHomoglyph.cleanedText.includes(PROFANITY_MASK));

  const arabicVar = filterProfanity('أنت غبيـي يا حمار و ك ل ب', DEFAULT_MODERATION_DICTIONARY);
  assert.equal(arabicVar.flagged, true);
  assert.ok(!arabicVar.cleanedText.includes('حمار'));
  assert.ok(arabicVar.cleanedText.includes(PROFANITY_MASK));

  const disabled = filterProfanity('f u c k', DEFAULT_MODERATION_DICTIONARY, { enabled: false });
  assert.equal(disabled.flagged, false);
  assert.equal(disabled.cleanedText, 'f u c k');
});

test('computeMessageReceiptSummary tracks sent, delivered, and read accurately for 1:1 and groups', () => {
  const sentOnly = computeMessageReceiptSummary([{ deliveredAt: null, readAt: null }]);
  assert.equal(sentOnly.status, 'sent');
  assert.equal(sentOnly.deliveredCount, 0);
  assert.equal(sentOnly.readCount, 0);

  const deliveredOne = computeMessageReceiptSummary([
    { deliveredAt: '2026-05-01T10:01:00.000Z', readAt: null },
  ]);
  assert.equal(deliveredOne.status, 'delivered');
  assert.equal(deliveredOne.deliveredAt, '2026-05-01T10:01:00.000Z');
  assert.equal(deliveredOne.readAt, null);

  const partialGroupRead = computeMessageReceiptSummary([
    { deliveredAt: '2026-05-01T10:01:00.000Z', readAt: '2026-05-01T10:02:00.000Z' },
    { deliveredAt: '2026-05-01T10:01:30.000Z', readAt: null },
  ]);
  assert.equal(partialGroupRead.status, 'delivered');
  assert.equal(partialGroupRead.readCount, 1);
  assert.equal(partialGroupRead.totalRecipients, 2);
  assert.equal(partialGroupRead.readAt, null);

  const allRead = computeMessageReceiptSummary([
    { deliveredAt: '2026-05-01T10:01:00.000Z', readAt: '2026-05-01T10:02:00.000Z' },
    { deliveredAt: '2026-05-01T10:01:30.000Z', readAt: '2026-05-01T10:05:00.000Z' },
  ]);
  assert.equal(allRead.status, 'read');
  assert.equal(allRead.readCount, 2);
  assert.equal(allRead.readAt, '2026-05-01T10:05:00.000Z');
});


test('friendship code adheres to [A-Z]{3}[0-9]{4} and deterministic hashing', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateFriendshipCode();
    assert.equal(isValidFriendshipCode(code), true, `Invalid code: ${code}`);
  }
  assert.equal(isValidFriendshipCode('ABC1234'), true);
  assert.equal(isValidFriendshipCode('AB12345'), false);
  assert.equal(isValidFriendshipCode('123ABCD'), false);
  assert.equal(
    hashFriendshipCode('abc1234', 'pepper'),
    hashFriendshipCode('ABC1234', 'pepper')
  );
});

test('SM-2 spaced repetition advances and resets accurately', () => {
  const now = new Date('2026-01-01T00:00:00.000Z').getTime();
  const first = computeNextReview({ repetitions: 0, intervalDays: 0, easeFactor: 2.5 }, 'good', now);
  assert.equal(first.repetitions, 1);
  assert.equal(first.intervalDays, 1);

  const second = computeNextReview(first, 'good', now);
  assert.equal(second.repetitions, 2);
  assert.equal(second.intervalDays, 6);

  const lapse = computeNextReview(second, 'again', now);
  assert.equal(lapse.repetitions, 0);
  assert.equal(lapse.intervalDays, 1);
});

test('XP level progression and Smart Progress transparent rules', () => {
  assert.equal(getLevelFromXp(0).level, 1);
  assert.equal(getLevelFromXp(100).level, 2);
  assert.ok(getLevelFromXp(600).level >= 4);

  const analysis = analyzeSmartProgress([
    {
      courseId: 'c1',
      courseTitleAr: 'أساسيات البرمجة',
      courseTitleEn: 'Programming Basics',
      subjectAr: 'برمجة',
      subjectEn: 'Programming',
      totalLessons: 10,
      completedLessons: 8,
      averageQuizScore: 90,
      lastActivityDaysAgo: 1,
    },
    {
      courseId: 'c2',
      courseTitleAr: 'الفيزياء',
      courseTitleEn: 'Physics',
      subjectAr: 'علوم',
      subjectEn: 'Science',
      totalLessons: 10,
      completedLessons: 2,
      averageQuizScore: 55,
      lastActivityDaysAgo: 10,
    },
  ]);

  assert.equal(analysis.overallCompletionRate, 50);
  assert.equal(analysis.averageQuizAccuracy, 73);
  assert.equal(analysis.strengths.length, 1);
  assert.equal(analysis.areasNeedingImprovement.length, 1);
  assert.equal(analysis.revisionSuggestions.length, 1);

  const ranked = rankRoadmapsByInterests(
    [
      { id: 'prog', tags: ['coding', 'logic', 'web'] },
      { id: 'design', tags: ['art', 'ui'] },
    ],
    ['coding', 'web']
  );
  assert.equal(ranked[0].roadmapId, 'prog');
  assert.equal(ranked[0].score, 2);
});

test('privacy defaults protect child/student accounts and block enforcement hides restricted fields', () => {
  const childDefaults = getDefaultPrivacySettings('u1', 'child');
  assert.equal(childDefaults.discoverability, 'hidden');
  assert.equal(childDefaults.friendRequestPolicy, 'nobody');
  assert.equal(childDefaults.lastSeenVisibility, 'nobody');

  const profile: UserProfile = {
    id: 'u1',
    email: 'child@example.com',
    fullName: 'Omar',
    role: 'student',
    accountTypeLabel: 'child',
    avatarUrl: '/uploads/omar.png',
    bio: 'Love robotics',
    teacherStatus: 'none',
    xpTotal: 50,
    isOnline: true,
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  const strangerView = resolvePublicProfileView(profile, childDefaults, 3, {
    isSelf: false,
    isAdmin: false,
    isFriend: false,
    isFriendOfFriend: false,
    isBlocked: false,
  });
  assert.equal(strangerView.avatarUrl, null);
  assert.equal(strangerView.bio, null);
  assert.equal(strangerView.friendsCount, null);
  assert.equal(strangerView.canSendFriendRequest, false);

  const friendView = resolvePublicProfileView(profile, childDefaults, 3, {
    isSelf: false,
    isAdmin: false,
    isFriend: true,
    isFriendOfFriend: false,
    isBlocked: false,
  });
  assert.equal(friendView.avatarUrl, '/uploads/omar.png');
  assert.equal(friendView.bio, 'Love robotics');
  assert.equal(friendView.friendsCount, null); // only_me!

  const blockedView = resolvePublicProfileView(profile, childDefaults, 3, {
    isSelf: false,
    isAdmin: false,
    isFriend: true,
    isFriendOfFriend: true,
    isBlocked: true,
  });
  assert.equal(blockedView.isBlocked, true);
  assert.equal(blockedView.avatarUrl, null);
});
