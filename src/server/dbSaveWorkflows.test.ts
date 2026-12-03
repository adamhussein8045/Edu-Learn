import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edulearn-db-save-test-'));
process.env.DATABASE_PATH = path.join(tempDir, 'test.db');
process.env.SESSION_SECRET = 'edulearn-db-save-test-secret-32-chars-minimum';

// Clear Supabase env vars initially so Part A runs strictly against SQLite
delete process.env.SUPABASE_URL;
delete process.env.VITE_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.VITE_SUPABASE_ANON_KEY;
delete process.env.ADMIN_BOOTSTRAP_PASSCODE;

// Install delegating fetch BEFORE supabase client module ever gets created in Part B
type FetchHandler = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const originalFetch = globalThis.fetch;
let supabaseMockHandler: FetchHandler | null = null;

globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (supabaseMockHandler && urlStr.includes('mock.supabase.co')) {
    return supabaseMockHandler(input, init);
  }
  return originalFetch(input, init);
}) as typeof fetch;

const { createExpressApp } = await import('./app');
const { db } = await import('./db');

function startTestServer() {
  const app = createExpressApp();
  const server = http.createServer(app);
  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  route: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data: data as T };
}

test('Part A: Complete database save and persistence workflows (SQLite)', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Bootstrap status & setup SQL endpoint
    const status0 = await reqJson<{ hasSuperAdmin: boolean; schemaReady: boolean }>(baseUrl, '/api/bootstrap/status');
    assert.equal(status0.status, 200);
    assert.equal(status0.data.hasSuperAdmin, false);
    assert.equal(status0.data.schemaReady, true);

    const sqlRes = await reqJson<{ sql: string }>(baseUrl, '/api/bootstrap/setup-sql');
    assert.equal(sqlRes.status, 200);
    assert.ok(sqlRes.data.sql.includes('create table if not exists public.profiles'));
    assert.ok(sqlRes.data.sql.includes("notify pgrst, 'reload schema'"));

    // 2. Super Admin bootstrap + lock check
    const boot = await reqJson<{ token: string; user: { id: string; role: string } }>(
      baseUrl,
      '/api/bootstrap/super-admin',
      {
        method: 'POST',
        body: {
          fullName: 'Root Super Admin',
          email: 'root@edulearn.test',
          password: 'RootPassword123!',
        },
      }
    );
    assert.equal(boot.status, 201);
    assert.equal(boot.data.user.role, 'super_admin');
    const superToken = boot.data.token;

    const bootAgain = await reqJson<{ code: string }>(baseUrl, '/api/bootstrap/super-admin', {
      method: 'POST',
      body: {
        fullName: 'Duplicate Super Admin',
        email: 'dup@edulearn.test',
        password: 'RootPassword123!',
      },
    });
    assert.equal(bootAgain.status, 409);

    // 3. Register Student, Teacher, Parent, TA & approve Teacher
    const stuReg = await reqJson<{ token: string; user: { id: string; role: string } }>(
      baseUrl,
      '/api/auth/register',
      {
        method: 'POST',
        body: {
          fullName: 'Sara Student',
          email: 'sara@edulearn.test',
          password: 'Password123!',
          role: 'student',
          accountTypeLabel: 'student',
        },
      }
    );
    assert.equal(stuReg.status, 201);
    const stuToken = stuReg.data.token;
    const stuId = stuReg.data.user.id;

    const teaReg = await reqJson<{ token: string; user: { id: string } }>(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Tarek Teacher',
        email: 'tarek@edulearn.test',
        password: 'Password123!',
        role: 'teacher',
        accountTypeLabel: 'teacher',
      },
    });
    assert.equal(teaReg.status, 201);
    const teaToken = teaReg.data.token;
    const teaId = teaReg.data.user.id;

    const parReg = await reqJson<{ token: string; user: { id: string } }>(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Mona Parent',
        email: 'mona@edulearn.test',
        password: 'Password123!',
        role: 'parent',
        accountTypeLabel: 'other_professional',
      },
    });
    assert.equal(parReg.status, 201);
    const parToken = parReg.data.token;

    const taReg = await reqJson<{ token: string; user: { id: string } }>(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Hadi TA',
        email: 'hadi@edulearn.test',
        password: 'Password123!',
        role: 'teaching_assistant',
        accountTypeLabel: 'teacher',
      },
    });
    assert.equal(taReg.status, 201);
    const taToken = taReg.data.token;
    const taId = taReg.data.user.id;

    const approveTeacher = await reqJson(baseUrl, `/api/admin/teachers/${teaId}/decision`, {
      method: 'POST',
      token: superToken,
      body: { status: 'approved' },
    });
    assert.equal(approveTeacher.status, 200);

    // 4. Profile & Privacy save persistence
    const patchProf = await reqJson(baseUrl, '/api/profile', {
      method: 'PATCH',
      token: stuToken,
      body: { fullName: 'Sara Student Updated', bio: 'STEM learner' },
    });
    assert.equal(patchProf.status, 200);

    const meAfter = await reqJson<{ user: { fullName: string; bio: string } }>(baseUrl, '/api/auth/me', {
      token: stuToken,
    });
    assert.equal(meAfter.data.user.fullName, 'Sara Student Updated');
    assert.equal(meAfter.data.user.bio, 'STEM learner');

    const putPriv = await reqJson(baseUrl, '/api/profile/privacy', {
      method: 'PUT',
      token: stuToken,
      body: {
        profilePhotoVisibility: 'friends',
        biographyVisibility: 'only_me',
        friendsListVisibility: 'friends',
        accountTypeVisibility: 'friends',
        onlineStatusVisibility: 'nobody',
        lastSeenVisibility: 'nobody',
        discoverability: 'hidden',
        friendRequestPolicy: 'friends_of_friends',
      },
    });
    assert.equal(putPriv.status, 200);

    const getPriv = await reqJson<{ settings: { discoverability: string; biographyVisibility: string } }>(
      baseUrl,
      '/api/profile/privacy',
      { token: stuToken }
    );
    assert.equal(getPriv.data.settings.discoverability, 'hidden');
    assert.equal(getPriv.data.settings.biographyVisibility, 'only_me');

    // 5. Super Admin education saves: category, course, lesson, learning path
    const createCat = await reqJson<{ id?: string }>(baseUrl, '/api/super-admin/categories', {
      method: 'POST',
      token: superToken,
      body: {
        slug: 'data-engineering',
        nameAr: 'هندسة البيانات',
        nameEn: 'Data Engineering',
        descriptionAr: 'بناء خطوط البيانات',
        descriptionEn: 'Data pipelines and warehousing',
        sortOrder: 10,
      },
    });
    assert.equal(createCat.status, 201);
    const catId = createCat.data.id!;
    assert.ok(catId);

    const createCourse = await reqJson<{ courseId: string }>(baseUrl, '/api/super-admin/courses', {
      method: 'POST',
      token: superToken,
      body: {
        categoryId: catId,
        teacherId: teaId,
        titleAr: 'أساسيات بايثون والبيانات',
        titleEn: 'Python Data Fundamentals',
        descriptionAr: 'دورة عملية لبناء نماذج البيانات والتحليل',
        descriptionEn: 'Hands-on course for building data pipelines',
        difficulty: 'beginner',
        language: 'bilingual',
        priceEgp: 0,
        status: 'approved',
      },
    });
    assert.equal(createCourse.status, 201);
    const courseId = createCourse.data.courseId;

    const addLesson = await reqJson<{ lessonId: string }>(baseUrl, `/api/courses/${courseId}/lessons`, {
      method: 'POST',
      token: teaToken,
      body: {
        titleAr: 'الدرس الأول: القوائم والقواميس',
        titleEn: 'Lesson 1: Lists and Dictionaries',
        contentAr: 'مقدمة عملية',
        contentEn: 'Practical introduction',
        durationMinutes: 15,
        isFreePreview: true,
      },
    });
    assert.equal(addLesson.status, 201);
    const lessonId = addLesson.data.lessonId;

    // Seed a quiz + question directly for course so quiz grading & submission save are tested
    const quizId = randomUUID();
    const q1Id = randomUUID();
    db.prepare('INSERT INTO quizzes (id, course_id, title_ar, title_en, passing_score) VALUES (?, ?, ?, ?, ?)').run(
      quizId,
      courseId,
      'اختبار سريع',
      'Quick Quiz',
      60
    );
    db.prepare(
      'INSERT INTO quiz_questions (id, quiz_id, question_ar, question_en, options_json, correct_index) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(q1Id, quizId, 'سؤال؟', 'Question?', JSON.stringify(['A', 'B']), 1);

    const assignId = randomUUID();
    db.prepare('INSERT INTO assignments (id, course_id, title_ar, title_en, instructions_ar, instructions_en) VALUES (?, ?, ?, ?, ?, ?)').run(
      assignId,
      courseId,
      'واجب أول',
      'Assignment 1',
      'اكتب حلاً',
      'Write a solution'
    );

    const createPath = await reqJson(baseUrl, '/api/super-admin/learning-paths', {
      method: 'POST',
      token: superToken,
      body: {
        slug: 'path-data-eng',
        titleAr: 'مسار مهندس البيانات',
        titleEn: 'Data Engineer Path',
        descriptionAr: 'مسار عملي',
        descriptionEn: 'Practical roadmap',
        interestTags: ['data', 'python'],
        milestones: [{ id: 'm1', titleAr: 'أساسيات SQL', titleEn: 'SQL Basics' }],
        isPublished: true,
      },
    });
    assert.equal(createPath.status, 201);

    // 6. Student learning saves: enroll, complete lesson, quiz attempt, assignment, review
    const enrollRes = await reqJson<{ enrolled: boolean }>(baseUrl, `/api/courses/${courseId}/enroll`, {
      method: 'POST',
      token: stuToken,
    });
    assert.equal(enrollRes.status, 201);
    assert.equal(enrollRes.data.enrolled, true);

    const completeLesson = await reqJson<{ completed: boolean; certificateIssued: boolean; xpAwarded: number }>(
      baseUrl,
      `/api/lessons/${lessonId}/complete`,
      { method: 'POST', token: stuToken }
    );
    assert.equal(completeLesson.status, 200);
    assert.equal(completeLesson.data.completed, true);
    assert.equal(completeLesson.data.xpAwarded, 25);

    const quizRes = await reqJson<{ passed: boolean; scorePercent: number }>(
      baseUrl,
      `/api/quizzes/${quizId}/attempt`,
      { method: 'POST', token: stuToken, body: { answers: { [q1Id]: 1 } } }
    );
    assert.equal(quizRes.status, 200);
    assert.equal(quizRes.data.passed, true);
    assert.equal(quizRes.data.scorePercent, 100);

    const assignRes = await reqJson<{ submissionId: string }>(
      baseUrl,
      `/api/assignments/${assignId}/submit`,
      { method: 'POST', token: stuToken, body: { submissionText: 'My complete Python data solution.' } }
    );
    assert.equal(assignRes.status, 201);

    const reviewRes = await reqJson(baseUrl, `/api/courses/${courseId}/reviews`, {
      method: 'POST',
      token: stuToken,
      body: { rating: 5, comment: 'Very helpful and well structured course!' },
    });
    assert.equal(reviewRes.status, 201);

    // Verify detail persistence
    const detailRes = await reqJson<{ isEnrolled: boolean; sections: Array<{ lessons: unknown[] }>; reviews: unknown[] }>(
      baseUrl,
      `/api/courses/${courseId}`,
      { token: stuToken }
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.isEnrolled, true);
    assert.ok(detailRes.data.sections[0].lessons.length >= 1);
    assert.ok(detailRes.data.reviews.length >= 1);

    // 7. Parent link + TA permissions + Governance + CMS
    const linkChild = await reqJson(baseUrl, '/api/parent/link-child', {
      method: 'POST',
      token: parToken,
      body: { childEmail: 'sara@edulearn.test', consentConfirmed: true },
    });
    assert.equal(linkChild.status, 201);

    const childrenRes = await reqJson<{ children: Array<{ id: string }> }>(baseUrl, '/api/parent/children', {
      token: parToken,
    });
    assert.equal(childrenRes.status, 200);
    assert.ok(childrenRes.data.children.some((c) => c.id === stuId));

    const taPermPut = await reqJson(baseUrl, `/api/admin/ta/${taId}/permissions`, {
      method: 'PUT',
      token: superToken,
      body: {
        manageLessons: true,
        gradeAssignments: true,
        moderateComments: false,
        manageLiveAttendance: true,
      },
    });
    assert.equal(taPermPut.status, 200);

    const taPermGet = await reqJson<{ permissions: { manage_lessons: number; grade_assignments: number } }>(
      baseUrl,
      '/api/ta/my-permissions',
      { token: taToken }
    );
    assert.equal(taPermGet.status, 200);
    assert.equal(taPermGet.data.permissions.manage_lessons, 1);
    assert.equal(taPermGet.data.permissions.grade_assignments, 1);

    const cmsDraft = await reqJson(baseUrl, '/api/admin/cms/site_config/draft', {
      method: 'PUT',
      token: superToken,
      body: { content: { heroTitle: 'EduLearn Updated Hero' } },
    });
    assert.equal(cmsDraft.status, 200);

    const cmsPublish = await reqJson(baseUrl, '/api/admin/cms/site_config/publish', {
      method: 'POST',
      token: superToken,
    });
    assert.equal(cmsPublish.status, 200);

    const setSetting = await reqJson(baseUrl, '/api/super-admin/settings/registration_enabled', {
      method: 'PUT',
      token: superToken,
      body: { value: 'true' },
    });
    assert.equal(setSetting.status, 200);

    // 8. Community & tools saves: flashcards, roadmap toggle, projects, live meetings, whiteboards
    const createDeck = await reqJson<{ deckId: string }>(baseUrl, '/api/flashcards/decks', {
      method: 'POST',
      token: stuToken,
      body: { subject: 'Python', title: 'Core Syntax' },
    });
    assert.equal(createDeck.status, 201);
    const deckId = createDeck.data.deckId;

    const addCard = await reqJson<{ cardId: string }>(baseUrl, `/api/flashcards/decks/${deckId}/cards`, {
      method: 'POST',
      token: stuToken,
      body: { front: 'What is a dict?', back: 'A key-value hash map' },
    });
    assert.equal(addCard.status, 201);
    const cardId = addCard.data.cardId;

    const revCard = await reqJson(baseUrl, `/api/flashcards/cards/${cardId}/review`, {
      method: 'POST',
      token: stuToken,
      body: { rating: 'good' },
    });
    assert.equal(revCard.status, 200);

    const roadmapList = await reqJson<{ roadmaps: Array<{ id: string; milestones: Array<{ id: string; completed: boolean }> }> }>(
      baseUrl,
      '/api/roadmap',
      { token: stuToken }
    );
    assert.equal(roadmapList.status, 200);
    const targetRm = roadmapList.data.roadmaps.find((r) => r.milestones.some((m) => m.id === 'm1'));
    assert.ok(targetRm);

    const toggleMs = await reqJson<{ completed: boolean }>(baseUrl, '/api/roadmap/milestone/toggle', {
      method: 'POST',
      token: stuToken,
      body: { roadmapId: targetRm.id, milestoneId: 'm1' },
    });
    assert.equal(toggleMs.status, 200);
    assert.equal(toggleMs.data.completed, true);

    const createProj = await reqJson<{ projectId: string }>(baseUrl, '/api/projects', {
      method: 'POST',
      token: stuToken,
      body: {
        title: 'Weather Pipeline App',
        description: 'Collects weather telemetry and builds daily climate charts.',
        category: 'Data',
        visibility: 'public',
      },
    });
    assert.equal(createProj.status, 201);
    const projectId = createProj.data.projectId;

    const likeProj = await reqJson<{ liked: boolean }>(baseUrl, `/api/projects/${projectId}/like`, {
      method: 'POST',
      token: teaToken,
    });
    assert.equal(likeProj.status, 200);
    assert.equal(likeProj.data.liked, true);

    const liveCreate = await reqJson<{ meetingId: string }>(baseUrl, '/api/live/meetings', {
      method: 'POST',
      token: teaToken,
      body: { title: 'Weekly Python Q&A', courseId },
    });
    assert.equal(liveCreate.status, 201);

    const wbCreate = await reqJson<{ boardId: string }>(baseUrl, '/api/whiteboards', {
      method: 'POST',
      token: stuToken,
      body: {
        title: 'System Diagram',
        pages: [{ id: 'page-1', elements: [{ type: 'rect', x: 10, y: 20 }] }],
      },
    });
    assert.equal(wbCreate.status, 201);
    const boardId = wbCreate.data.boardId;

    const wbUpdate = await reqJson(baseUrl, `/api/whiteboards/${boardId}`, {
      method: 'PUT',
      token: stuToken,
      body: {
        title: 'System Diagram v2',
        pages: [{ id: 'page-1', elements: [{ type: 'rect', x: 50, y: 60 }] }],
      },
    });
    assert.equal(wbUpdate.status, 200);

    const wbGet = await reqJson<{ board: { title: string; pages: Array<{ elements: Array<{ x: number }> }> } }>(
      baseUrl,
      `/api/whiteboards/${boardId}`,
      { token: stuToken }
    );
    assert.equal(wbGet.status, 200);
    assert.equal(wbGet.data.board.title, 'System Diagram v2');
    assert.equal(wbGet.data.board.pages[0].elements[0].x, 50);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Part B: Supabase error propagation, DB_SCHEMA_NOT_READY, and auth user rollback', async () => {
  process.env.SUPABASE_URL = 'https://mock.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'mock-anon-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';

  const { server, baseUrl } = await startTestServer();
  const deletedUserIds: string[] = [];
  const createdUserId = '11111111-1111-4111-8111-111111111111';
  const authedUserId = '22222222-2222-4222-8222-222222222222';
  const boardUuid = '33333333-3333-4333-8333-333333333333';

  let mode:
    | 'schema_missing'
    | 'bootstrap_insert_fails'
    | 'register_insert_fails'
    | 'rls_denied_on_writes' = 'schema_missing';

  supabaseMockHandler = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method || 'GET').toUpperCase();
    const pathname = url.pathname;

    // Auth verify token endpoint
    if (pathname === '/auth/v1/user' && method === 'GET') {
      return new Response(
        JSON.stringify({ id: authedUserId, email: 'stu@edulearn.test', role: 'authenticated', user_metadata: {} }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Auth Admin createUser & Anon signUp
    if ((pathname === '/auth/v1/admin/users' || pathname === '/auth/v1/signup') && method === 'POST') {
      return new Response(
        JSON.stringify({
          user: { id: createdUserId, email: 'newuser@edulearn.test', created_at: new Date().toISOString() },
          id: createdUserId,
          email: 'newuser@edulearn.test',
          created_at: new Date().toISOString(),
          session: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Auth Admin deleteUser rollback tracker
    if (pathname.startsWith('/auth/v1/admin/users/') && method === 'DELETE') {
      const uid = pathname.split('/').pop() || '';
      deletedUserIds.push(uid);
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (pathname === '/rest/v1/site_settings' && method === 'GET') {
      return new Response(JSON.stringify({ registration_enabled: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (pathname === '/rest/v1/profiles' && method === 'GET') {
      if (mode === 'schema_missing') {
        return new Response(
          JSON.stringify({
            code: 'PGRST205',
            details: null,
            hint: null,
            message: "Could not find the table 'public.profiles' in the schema cache",
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.searchParams.get('id') === `eq.${authedUserId}`) {
        return new Response(
          JSON.stringify({
            id: authedUserId,
            email: 'stu@edulearn.test',
            full_name: 'Student Test',
            role: 'student',
            account_type_label: 'student',
            teacher_status: 'none',
            account_status: 'active',
            xp_total: 0,
            avatar_url: null,
            bio: '',
            created_at: new Date().toISOString(),
            last_sign_in_at: null,
            deleted_at: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.searchParams.get('email')) {
        return new Response(JSON.stringify(null), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      // Probe query returns empty array
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (pathname === '/rest/v1/profiles' && method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: { 'Content-Range': '0-0/0', 'Content-Type': 'application/json' },
      });
    }

    if (pathname === '/rest/v1/profiles' && method === 'POST') {
      if (mode === 'bootstrap_insert_fails' || mode === 'register_insert_fails') {
        return new Response(
          JSON.stringify({ code: '42501', message: 'new row violates row-level security policy for table "profiles"' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    if (pathname === '/rest/v1/platform_settings' && method === 'GET') {
      return new Response(JSON.stringify({ value: 'true' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (pathname === '/rest/v1/profiles' && method === 'PATCH') {
      // Touch online succeeds unless strict payload update is failing
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      if (bodyStr.includes('"full_name"')) {
        return new Response(
          JSON.stringify({ code: '42501', message: 'permission denied for table profiles' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (pathname === '/rest/v1/flashcard_decks' && method === 'POST') {
      return new Response(
        JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (pathname === '/rest/v1/roadmap_progress' && method === 'GET') {
      return new Response(JSON.stringify(null), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (pathname === '/rest/v1/roadmap_progress' && method === 'POST') {
      return new Response(
        JSON.stringify({ code: '23503', message: 'insert or update on table "roadmap_progress" violates foreign key constraint' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (pathname === '/rest/v1/whiteboards' && method === 'GET') {
      return new Response(JSON.stringify({ owner_id: authedUserId, title: 'Board' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (pathname === '/rest/v1/whiteboards' && method === 'PATCH') {
      return new Response(
        JSON.stringify({ code: '42501', message: 'new row violates row-level security policy for table "whiteboards"' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    // 1. Missing schema reports schemaReady: false & bootstrap returns 503 DB_SCHEMA_NOT_READY without creating Auth user
    mode = 'schema_missing';
    const st = await reqJson<{ schemaReady: boolean; supabaseConnected: boolean }>(baseUrl, '/api/bootstrap/status');
    assert.equal(st.status, 200);
    assert.equal(st.data.supabaseConnected, true);
    assert.equal(st.data.schemaReady, false);

    const bootMissing = await reqJson<{ code: string }>(baseUrl, '/api/bootstrap/super-admin', {
      method: 'POST',
      body: { fullName: 'Admin', email: 'a@edulearn.test', password: 'Password123!' },
    });
    assert.equal(bootMissing.status, 503);
    assert.equal(bootMissing.data.code, 'DB_SCHEMA_NOT_READY');

    // 2. If Auth user created and profiles insert fails on bootstrap, Auth user is rolled back!
    mode = 'bootstrap_insert_fails';
    deletedUserIds.length = 0;
    const bootFail = await reqJson<{ code: string }>(baseUrl, '/api/bootstrap/super-admin', {
      method: 'POST',
      body: { fullName: 'Admin', email: 'a@edulearn.test', password: 'Password123!' },
    });
    assert.equal(bootFail.status, 403);
    assert.ok(deletedUserIds.includes(createdUserId), 'Expected created auth user to be rolled back on profile insert failure');

    // 3. Same rollback guarantee on /api/auth/register
    mode = 'register_insert_fails';
    deletedUserIds.length = 0;
    const regFail = await reqJson<{ code: string }>(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'New Student',
        email: 'new@edulearn.test',
        password: 'Password123!',
        role: 'student',
        accountTypeLabel: 'student',
      },
    });
    assert.equal(regFail.status, 403);
    assert.ok(deletedUserIds.includes(createdUserId), 'Expected auth user rollback when register profile insert fails');

    // 4. Write errors (RLS 42501, unique 23505, FK 23503) are never swallowed into fake 200/201
    mode = 'rls_denied_on_writes';
    const profErr = await reqJson<{ code: string }>(baseUrl, '/api/profile', {
      method: 'PATCH',
      token: 'mock-supabase-jwt',
      body: { fullName: 'Updated Name', bio: 'Bio' },
    });
    assert.equal(profErr.status, 403);
    assert.equal(profErr.data.code, 'PERMISSION_DENIED');

    const deckErr = await reqJson<{ code: string }>(baseUrl, '/api/flashcards/decks', {
      method: 'POST',
      token: 'mock-supabase-jwt',
      body: { subject: 'Math', title: 'Algebra' },
    });
    assert.equal(deckErr.status, 409);

    const rmErr = await reqJson<{ code: string }>(baseUrl, '/api/roadmap/milestone/toggle', {
      method: 'POST',
      token: 'mock-supabase-jwt',
      body: { roadmapId: 'path-1', milestoneId: 'm1' },
    });
    assert.ok(rmErr.status >= 400 && rmErr.status < 500);

    const wbErr = await reqJson<{ code: string }>(baseUrl, `/api/whiteboards/${boardUuid}`, {
      method: 'PUT',
      token: 'mock-supabase-jwt',
      body: { title: 'Board', pages: [{ id: 'page-1', elements: [] }] },
    });
    assert.equal(wbErr.status, 403);
    assert.equal(wbErr.data.code, 'PERMISSION_DENIED');
  } finally {
    supabaseMockHandler = null;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
