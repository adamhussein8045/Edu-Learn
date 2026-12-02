import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_MODERATION_DICTIONARY } from '../shared/profanity';
import { isSupabaseServerEnabled } from './supabase';

let dbInstance: Database.Database | null = null;

function createSqliteConnection(): Database.Database {
  const dbPath = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/edulearn.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const conn = new Database(dbPath);
  conn.pragma('journal_mode = WAL');
  conn.pragma('foreign_keys = ON');
  return conn;
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    dbInstance = createSqliteConnection();
  }
  return dbInstance;
}

export const db: Database.Database = new Proxy({} as Database.Database, {
  get(_target, prop) {
    const conn = getDb();
    const val = Reflect.get(conn, prop, conn);
    return typeof val === 'function' ? val.bind(conn) : val;
  },
});

function safeAddColumn(table: string, column: string, defSql: string): void {
  const cols = getDb().prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    getDb().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${defSql}`);
  }
}

export function initDatabase(): void {
  if (isSupabaseServerEnabled() && process.env.VERCEL) {
    return;
  }
  const conn = getDb();
  conn.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'parent', 'teaching_assistant', 'admin', 'super_admin')) DEFAULT 'student',
      account_type_label TEXT NOT NULL CHECK (account_type_label IN ('child', 'student', 'teacher', 'engineer', 'other_professional')) DEFAULT 'student',
      avatar_url TEXT,
      bio TEXT NOT NULL DEFAULT '',
      teacher_status TEXT NOT NULL CHECK (teacher_status IN ('none', 'pending', 'approved', 'rejected')) DEFAULT 'none',
      account_status TEXT NOT NULL CHECK (account_status IN ('active', 'inactive', 'suspended')) DEFAULT 'active',
      email_verified INTEGER NOT NULL DEFAULT 0,
      xp_total INTEGER NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
      is_online INTEGER NOT NULL DEFAULT 0,
      last_seen_at TEXT NOT NULL,
      last_sign_in_at TEXT,
      is_dev_sample INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'parent', 'teaching_assistant', 'admin', 'super_admin')),
      assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      UNIQUE (user_id, role)
    );

    CREATE TABLE IF NOT EXISTS ta_permissions (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      assigned_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      manage_lessons INTEGER NOT NULL DEFAULT 0,
      grade_assignments INTEGER NOT NULL DEFAULT 0,
      moderate_comments INTEGER NOT NULL DEFAULT 0,
      manage_live_attendance INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parent_child_links (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      child_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      guardian_consent_verified INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE (parent_id, child_id)
    );

    CREATE TABLE IF NOT EXISTS privacy_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      profile_photo_visibility TEXT NOT NULL DEFAULT 'friends',
      biography_visibility TEXT NOT NULL DEFAULT 'friends',
      friends_list_visibility TEXT NOT NULL DEFAULT 'only_me',
      account_type_visibility TEXT NOT NULL DEFAULT 'friends',
      online_status_visibility TEXT NOT NULL DEFAULT 'friends',
      last_seen_visibility TEXT NOT NULL DEFAULT 'nobody',
      discoverability TEXT NOT NULL DEFAULT 'discoverable',
      friend_request_policy TEXT NOT NULL DEFAULT 'everyone',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS friendship_codes (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      code TEXT NOT NULL UNIQUE,
      code_hash TEXT NOT NULL UNIQUE,
      rotated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS friend_requests (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')) DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS friendships (
      user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_a, user_b)
    );

    CREATE TABLE IF NOT EXISTS blocked_users (
      blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id)
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('direct', 'group')) DEFAULT 'direct',
      title TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')) DEFAULT 'member',
      joined_at TEXT NOT NULL DEFAULT '',
      last_read_at TEXT NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      was_filtered INTEGER NOT NULL DEFAULT 0,
      is_edited INTEGER NOT NULL DEFAULT 0,
      edited_at TEXT,
      edit_history_json TEXT NOT NULL DEFAULT '[]',
      deleted_for_everyone INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_receipts (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      delivered_at TEXT,
      read_at TEXT,
      deleted_for_user_at TEXT,
      PRIMARY KEY (message_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS moderation_dictionary (
      id TEXT PRIMARY KEY,
      term TEXT NOT NULL UNIQUE,
      language TEXT NOT NULL CHECK (language IN ('ar', 'en', 'other')),
      severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')) DEFAULT 'medium',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS moderation_reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL CHECK (target_type IN ('user', 'message', 'project', 'comment')),
      target_id TEXT NOT NULL,
      reason text NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'reviewed', 'resolved', 'dismissed')) DEFAULT 'open',
      reviewed_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      icon_name TEXT NOT NULL DEFAULT 'BookOpen',
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL REFERENCES categories(id),
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_ar TEXT NOT NULL,
      description_en TEXT NOT NULL,
      thumbnail_url TEXT,
      difficulty TEXT NOT NULL CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')) DEFAULT 'beginner',
      language TEXT NOT NULL CHECK (language IN ('ar', 'en', 'bilingual')) DEFAULT 'bilingual',
      price_egp REAL NOT NULL DEFAULT 0 CHECK (price_egp >= 0),
      status TEXT NOT NULL CHECK (status IN ('draft', 'pending_review', 'approved', 'rejected')) DEFAULT 'draft',
      is_published INTEGER NOT NULL DEFAULT 0,
      rejection_reason TEXT,
      is_dev_sample INTEGER NOT NULL DEFAULT 0,
      views_count INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS course_sections (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL REFERENCES course_sections(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      content_ar TEXT NOT NULL DEFAULT '',
      content_en TEXT NOT NULL DEFAULT '',
      video_provider TEXT NOT NULL DEFAULT 'local_placeholder',
      video_url TEXT NOT NULL DEFAULT '',
      video_duration_minutes INTEGER NOT NULL DEFAULT 10,
      attachment_url TEXT,
      resource_url TEXT NOT NULL DEFAULT '',
      is_free_preview INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS course_resources (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      lesson_id TEXT REFERENCES lessons(id) ON DELETE SET NULL,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      file_url TEXT NOT NULL,
      resource_type TEXT NOT NULL DEFAULT 'document',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS course_reviews (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      review_text TEXT NOT NULL DEFAULT '',
      is_approved INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (course_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS learning_paths (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      interest_tags_json TEXT NOT NULL DEFAULT '[]',
      prerequisites_ar_json TEXT NOT NULL DEFAULT '[]',
      prerequisites_en_json TEXT NOT NULL DEFAULT '[]',
      milestones_json TEXT NOT NULL DEFAULT '[]',
      is_published INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS enrollments (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      access_type TEXT NOT NULL DEFAULT 'free',
      enrolled_at TEXT NOT NULL,
      UNIQUE (student_id, course_id)
    );

    CREATE TABLE IF NOT EXISTS lesson_progress (
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      completed_at TEXT NOT NULL,
      PRIMARY KEY (student_id, lesson_id)
    );

    CREATE TABLE IF NOT EXISTS favorites (
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (student_id, course_id)
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      passing_score INTEGER NOT NULL DEFAULT 60
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      question_ar TEXT NOT NULL,
      question_en TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_index INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      score_percent INTEGER NOT NULL,
      passed INTEGER NOT NULL,
      attempted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      instructions_ar TEXT NOT NULL,
      instructions_en TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      submission_text TEXT NOT NULL,
      attachment_url TEXT,
      grade_score INTEGER,
      teacher_feedback TEXT,
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS certificates (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      certificate_code TEXT NOT NULL UNIQUE,
      issued_at TEXT NOT NULL,
      UNIQUE (student_id, course_id)
    );

    CREATE TABLE IF NOT EXISTS xp_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action_key TEXT NOT NULL,
      xp_amount INTEGER NOT NULL CHECK (xp_amount > 0),
      source_ref TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (user_id, action_key, source_ref)
    );

    CREATE TABLE IF NOT EXISTS achievements (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_ar TEXT NOT NULL,
      description_en TEXT NOT NULL,
      xp_reward INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS student_achievements (
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      achievement_id TEXT NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
      unlocked_at TEXT NOT NULL,
      PRIMARY KEY (student_id, achievement_id)
    );

    CREATE TABLE IF NOT EXISTS flashcard_decks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      subject TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flashcards (
      id TEXT PRIMARY KEY,
      deck_id TEXT NOT NULL REFERENCES flashcard_decks(id) ON DELETE CASCADE,
      front TEXT NOT NULL,
      back TEXT NOT NULL,
      repetitions INTEGER NOT NULL DEFAULT 0,
      interval_days INTEGER NOT NULL DEFAULT 0,
      ease_factor REAL NOT NULL DEFAULT 2.5,
      next_review_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flashcard_reviews (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL REFERENCES flashcards(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating TEXT NOT NULL,
      reviewed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      visibility text NOT NULL CHECK (visibility IN ('public', 'private')) default 'public',
      attachment_url TEXT,
      teacher_feedback TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_comments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_likes (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (project_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS roadmap_progress (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      roadmap_id TEXT NOT NULL,
      milestone_id TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, roadmap_id, milestone_id)
    );

    CREATE TABLE IF NOT EXISTS live_meetings (
      id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      scheduled_for TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'ended')) DEFAULT 'scheduled',
      recording_consent_required INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meeting_attendance (
      meeting_id TEXT NOT NULL REFERENCES live_meetings(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (meeting_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS whiteboards (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      meeting_id TEXT REFERENCES live_meetings(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      pages_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      body_ar TEXT NOT NULL,
      body_en TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'resolved')) DEFAULT 'open',
      created_at TEXT NOT NULL
    );

    -- NEW FULL CMS TABLES
    CREATE TABLE IF NOT EXISTS site_settings (
      id TEXT PRIMARY KEY DEFAULT 'default',
      site_name TEXT NOT NULL DEFAULT 'EDU LEARN',
      site_description_ar TEXT NOT NULL DEFAULT 'منصة تعليمية رقمية متكاملة.',
      site_description_en TEXT NOT NULL DEFAULT 'A complete digital educational platform.',
      slogan_ar TEXT NOT NULL DEFAULT 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
      slogan_en TEXT NOT NULL DEFAULT 'Learn. Build. Grow. Shape Your Future.',
      logo_url TEXT NOT NULL DEFAULT '/assets/edulearn-logo.webp',
      logo_width INTEGER NOT NULL DEFAULT 40,
      logo_height INTEGER NOT NULL DEFAULT 40,
      favicon_url TEXT NOT NULL DEFAULT '/assets/edulearn-logo.webp',
      primary_color TEXT NOT NULL DEFAULT '#1769FF',
      secondary_color TEXT NOT NULL DEFAULT '#00A8FF',
      accent_color TEXT NOT NULL DEFAULT '#7547E8',
      navy_color TEXT NOT NULL DEFAULT '#071A3D',
      default_theme TEXT NOT NULL DEFAULT 'light',
      font_ar TEXT NOT NULL DEFAULT 'Cairo',
      font_en TEXT NOT NULL DEFAULT 'Plus Jakarta Sans',
      footer_text_ar TEXT NOT NULL DEFAULT 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
      footer_text_en TEXT NOT NULL DEFAULT 'Learn. Build. Grow. Shape Your Future.',
      copyright_ar TEXT NOT NULL DEFAULT 'EDU LEARN — منصة تعليمية رقمية متكاملة',
      copyright_en TEXT NOT NULL DEFAULT 'EDU LEARN — Digital Learning Platform',
      registration_enabled INTEGER NOT NULL DEFAULT 1,
      maintenance_mode INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_pages (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_ar TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      is_visible INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_sections (
      id TEXT PRIMARY KEY,
      page_slug TEXT NOT NULL DEFAULT 'home',
      section_key TEXT NOT NULL,
      section_type TEXT NOT NULL DEFAULT 'custom_text_image',
      title_ar TEXT NOT NULL DEFAULT '',
      title_en TEXT NOT NULL DEFAULT '',
      subtitle_ar TEXT NOT NULL DEFAULT '',
      subtitle_en TEXT NOT NULL DEFAULT '',
      body_ar TEXT NOT NULL DEFAULT '',
      body_en TEXT NOT NULL DEFAULT '',
      cta_label_ar TEXT NOT NULL DEFAULT '',
      cta_label_en TEXT NOT NULL DEFAULT '',
      cta_href TEXT NOT NULL DEFAULT '',
      background_style TEXT NOT NULL DEFAULT 'default',
      layout_variant TEXT NOT NULL DEFAULT 'split',
      image_url TEXT,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_visible INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (page_slug, section_key)
    );

    CREATE TABLE IF NOT EXISTS site_content (
      id TEXT PRIMARY KEY,
      content_key TEXT NOT NULL UNIQUE,
      group_name TEXT NOT NULL DEFAULT 'general',
      element_type TEXT NOT NULL DEFAULT 'label',
      value_ar TEXT NOT NULL DEFAULT '',
      value_en TEXT NOT NULL DEFAULT '',
      deleted_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS navigation_items (
      id TEXT PRIMARY KEY,
      location TEXT NOT NULL CHECK (location IN ('header', 'footer_platform', 'footer_support')) DEFAULT 'header',
      label_ar TEXT NOT NULL,
      label_en TEXT NOT NULL,
      href TEXT NOT NULL,
      icon_name TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_visible INTEGER NOT NULL DEFAULT 1,
      open_in_new_tab INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL,
      body_ar TEXT NOT NULL DEFAULT '',
      body_en TEXT NOT NULL DEFAULT '',
      link_url TEXT NOT NULL DEFAULT '',
      link_label_ar TEXT NOT NULL DEFAULT '',
      link_label_en TEXT NOT NULL DEFAULT '',
      variant TEXT NOT NULL CHECK (variant IN ('info', 'brand', 'warning')) DEFAULT 'brand',
      is_active INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      file_url TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      folder TEXT NOT NULL DEFAULT 'general',
      alt_ar TEXT NOT NULL DEFAULT '',
      alt_en TEXT NOT NULL DEFAULT '',
      uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      deleted_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_revisions (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      edited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cms_pages (
      slug TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('draft', 'published')) DEFAULT 'published',
      draft_content_json TEXT NOT NULL,
      published_content_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cms_revisions (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL REFERENCES cms_pages(slug) ON DELETE CASCADE,
      content_json TEXT NOT NULL,
      edited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_courses_status ON courses(status);
    CREATE INDEX IF NOT EXISTS idx_lessons_course ON lessons(course_id);
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_message_receipts_user ON message_receipts(user_id, read_at);
    CREATE INDEX IF NOT EXISTS idx_xp_user ON xp_transactions(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
  `);

  // Safe column upgrades for existing local DB files
  safeAddColumn('users', 'account_status', "TEXT NOT NULL DEFAULT 'active'");
  safeAddColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('users', 'last_sign_in_at', 'TEXT');
  safeAddColumn('users', 'deleted_at', 'TEXT');
  safeAddColumn('categories', 'icon_name', "TEXT NOT NULL DEFAULT 'BookOpen'");
  safeAddColumn('categories', 'sort_order', 'INTEGER NOT NULL DEFAULT 1');
  safeAddColumn('categories', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
  safeAddColumn('categories', 'deleted_at', 'TEXT');
  safeAddColumn('courses', 'is_published', 'INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('courses', 'deleted_at', 'TEXT');
  safeAddColumn('lessons', 'video_url', "TEXT NOT NULL DEFAULT ''");
  safeAddColumn('lessons', 'resource_url', "TEXT NOT NULL DEFAULT ''");
  safeAddColumn('lessons', 'deleted_at', 'TEXT');
  safeAddColumn('conversations', 'type', "TEXT NOT NULL DEFAULT 'direct'");
  safeAddColumn('conversations', 'title', "TEXT NOT NULL DEFAULT ''");
  safeAddColumn('conversations', 'avatar_url', 'TEXT');
  safeAddColumn('conversations', 'created_by', 'TEXT');
  safeAddColumn('conversations', 'updated_at', "TEXT NOT NULL DEFAULT ''");
  safeAddColumn('conversation_members', 'role', "TEXT NOT NULL DEFAULT 'member'");
  safeAddColumn('conversation_members', 'joined_at', "TEXT NOT NULL DEFAULT ''");
  safeAddColumn('messages', 'is_edited', 'INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('messages', 'edited_at', 'TEXT');
  safeAddColumn('messages', 'edit_history_json', "TEXT NOT NULL DEFAULT '[]'");
  safeAddColumn('messages', 'deleted_for_everyone', 'INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('messages', 'deleted_at', 'TEXT');
  safeAddColumn('messages', 'deleted_by', 'TEXT');
  safeAddColumn('moderation_dictionary', 'is_active', 'INTEGER NOT NULL DEFAULT 1');

  // Remove any legacy fake/sample records (Requirement §1: Zero fake/sample content)
  conn.prepare('DELETE FROM courses WHERE is_dev_sample = 1').run();
  conn.prepare('DELETE FROM users WHERE is_dev_sample = 1').run();

  ensureStructuralSeeds();
}

function ensureStructuralSeeds(): void {
  const conn = getDb();
  const now = new Date().toISOString();

  // Categories
  const catCount = (conn.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number }).c;
  if (catCount === 0) {
    const insertCat = conn.prepare(
      'INSERT INTO categories (id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)'
    );
    insertCat.run('cat-prog', 'programming', 'البرمجة وعلوم الحاسب', 'Programming & CS', 'تطوير الويب والخوارزميات وهندسة البرمجيات', 'Web development, algorithms, and software engineering', 'Code2', 1);
    insertCat.run('cat-eng', 'engineering', 'الهندسة والتصميم', 'Engineering & Design', 'مبادئ التصميم الهندسي والأنظمة', 'Applied engineering principles and system design', 'Compass', 2);
    insertCat.run('cat-sci', 'science', 'العلوم والرياضيات', 'Science & Mathematics', 'الرياضيات التطبيقية والفيزياء', 'Applied mathematics and physics', 'Atom', 3);
    insertCat.run('cat-lang', 'languages', 'اللغات والتواصل', 'Languages & Communication', 'إتقان العربية والإنجليزية ومهارات العرض', 'Arabic, English, and structured communication', 'Languages', 4);
  }

  // Achievements
  const achCount = (conn.prepare('SELECT COUNT(*) as c FROM achievements').get() as { c: number }).c;
  if (achCount === 0) {
    const insertAch = conn.prepare(
      'INSERT INTO achievements (id, code, title_ar, title_en, description_ar, description_en, xp_reward) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertAch.run('ach-1', 'first_lesson', 'الخطوة الأولى', 'First Step', 'أكمل درسك الأول في أي دورة', 'Complete your first lesson in any course', 25);
    insertAch.run('ach-2', 'quiz_master', 'متقن الاختبارات', 'Quiz Achiever', 'اجتز اختبار دورة بنجاح (60% فأكثر)', 'Pass a course quiz (60% or higher)', 50);
    insertAch.run('ach-3', 'project_builder', 'صانع المشاريع', 'Project Builder', 'أنشئ ونفّذ مشروعاً طلابياً في معرض المشاريع', 'Create and share a student project', 60);
    insertAch.run('ach-4', 'flashcard_reviewer', 'ذاكرة متقدة', 'Consistent Reviewer', 'راجع بطاقات المراجعة الذكية', 'Complete spaced repetition flashcard reviews', 40);
  }

  // Moderation dictionary
  const modCount = (conn.prepare('SELECT COUNT(*) as c FROM moderation_dictionary').get() as { c: number }).c;
  if (modCount === 0) {
    const insertMod = conn.prepare(
      'INSERT OR IGNORE INTO moderation_dictionary (id, term, language, severity, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const item of DEFAULT_MODERATION_DICTIONARY) {
      insertMod.run(randomUUID(), item.term, item.language, item.severity, now);
    }
  }

  // Site Settings
  const siteSettingsCount = (conn.prepare('SELECT COUNT(*) as c FROM site_settings').get() as { c: number }).c;
  if (siteSettingsCount === 0) {
    conn.prepare(`
      INSERT INTO site_settings (
        id, site_name, site_description_ar, site_description_en, slogan_ar, slogan_en,
        logo_url, logo_width, logo_height, favicon_url,
        primary_color, secondary_color, accent_color, navy_color,
        default_theme, font_ar, font_en,
        footer_text_ar, footer_text_en, copyright_ar, copyright_en,
        registration_enabled, maintenance_mode, updated_at
      ) VALUES ('default', 'EDU LEARN', ?, ?, ?, ?, '/assets/edulearn-logo.webp', 40, 40, '/assets/edulearn-logo.webp', '#1769FF', '#00A8FF', '#7547E8', '#071A3D', 'light', 'Cairo', 'Plus Jakarta Sans', ?, ?, ?, ?, 1, 0, ?)
    `).run(
      'بيئة تعليمية متكاملة تجمع بين الدورات، الفصول المباشرة، السبورة التفاعلية، ومشاريع الطلاب.',
      'An integrated educational platform uniting structured courses, live classrooms, interactive whiteboards, and student portfolios.',
      'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
      'Learn. Build. Grow. Shape Your Future.',
      'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
      'Learn. Build. Grow. Shape Your Future.',
      'EDU LEARN — منصة تعليمية رقمية متكاملة',
      'EDU LEARN — Digital Educational Platform',
      now
    );
  }

  // Site Pages
  const pagesCount = (conn.prepare('SELECT COUNT(*) as c FROM site_pages').get() as { c: number }).c;
  if (pagesCount === 0) {
    const insertPage = conn.prepare(
      'INSERT INTO site_pages (id, slug, title_ar, title_en, description_ar, description_en, is_system, is_visible, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)'
    );
    const systemPages = [
      ['page-home', 'home', 'الرئيسية', 'Home', 'الصفحة الرئيسية لمنصة EDU LEARN', 'EDU LEARN homepage', 1],
      ['page-courses', 'courses', 'الدورات', 'Courses', 'تصفح الدورات التعليمية المعتمدة', 'Browse approved educational courses', 2],
      ['page-teachers', 'teachers', 'المعلمون', 'Teachers', 'المعلمون المعتمدون على المنصة', 'Approved educators on the platform', 3],
      ['page-projects', 'projects', 'مشاريع الطلاب', 'Student Projects', 'معرض أعمال ومشاريع الطلاب', 'Student portfolio and projects showcase', 4],
      ['page-about', 'about', 'عن المنصة', 'About', 'رؤية ومنهجية منصة EDU LEARN', 'Vision and methodology of EDU LEARN', 5],
      ['page-contact', 'contact', 'تواصل معنا', 'Contact', 'إرسال تذكرة دعم أو استفسار', 'Submit a support ticket or inquiry', 6],
      ['page-faq', 'faq', 'الأسئلة الشائعة', 'FAQ', 'الأسئلة المتكررة حول المنصة', 'Frequently asked questions', 7],
      ['page-terms', 'terms', 'الشروط والأحكام', 'Terms & Conditions', 'شروط استخدام المنصة', 'Platform terms of service', 8],
      ['page-privacy', 'privacy', 'سياسة الخصوصية', 'Privacy Policy', 'حماية خصوصية الطلاب والمستخدمين', 'Student safety and privacy policy', 9],
    ] as const;
    for (const [id, slug, titleAr, titleEn, descAr, descEn, order] of systemPages) {
      insertPage.run(id, slug, titleAr, titleEn, descAr, descEn, order, now, now);
    }
  }

  // Navigation Items
  const navCount = (conn.prepare('SELECT COUNT(*) as c FROM navigation_items').get() as { c: number }).c;
  if (navCount === 0) {
    const insertNav = conn.prepare(
      'INSERT INTO navigation_items (id, location, label_ar, label_en, href, icon_name, sort_order, is_visible, open_in_new_tab, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)'
    );
    const navSeeds = [
      ['nav-h-1', 'header', 'الدورات', 'Courses', '/courses', 'BookOpen', 1],
      ['nav-h-2', 'header', 'المعلمون', 'Teachers', '/teachers', 'Users', 2],
      ['nav-h-3', 'header', 'المشاريع', 'Projects', '/projects', 'FolderKanban', 3],
      ['nav-h-4', 'header', 'عن المنصة', 'About', '/about', 'Info', 4],
      ['nav-h-5', 'header', 'الأسئلة الشائعة', 'FAQ', '/faq', 'HelpCircle', 5],
      ['nav-fp-1', 'footer_platform', 'الدورات', 'Courses', '/courses', '', 1],
      ['nav-fp-2', 'footer_platform', 'المعلمون', 'Teachers', '/teachers', '', 2],
      ['nav-fp-3', 'footer_platform', 'المشاريع', 'Projects', '/projects', '', 3],
      ['nav-fp-4', 'footer_platform', 'المسار المهني', 'Career Roadmap', '/roadmap', '', 4],
      ['nav-fs-1', 'footer_support', 'عن المنصة', 'About', '/about', '', 1],
      ['nav-fs-2', 'footer_support', 'تواصل معنا', 'Contact', '/contact', '', 2],
      ['nav-fs-3', 'footer_support', 'الأسئلة الشائعة', 'FAQ', '/faq', '', 3],
      ['nav-fs-4', 'footer_support', 'الشروط والأحكام', 'Terms & Conditions', '/terms', '', 4],
      ['nav-fs-5', 'footer_support', 'سياسة الخصوصية', 'Privacy Policy', '/privacy', '', 5],
    ] as const;
    for (const [id, loc, lAr, lEn, href, icon, order] of navSeeds) {
      insertNav.run(id, loc, lAr, lEn, href, icon, order, now, now);
    }
  }

  // Site Sections (Home Page structured editable sections)
  const secCount = (conn.prepare('SELECT COUNT(*) as c FROM site_sections').get() as { c: number }).c;
  if (secCount === 0) {
    const insertSec = conn.prepare(`
      INSERT INTO site_sections (
        id, page_slug, section_key, section_type,
        title_ar, title_en, subtitle_ar, subtitle_en, body_ar, body_en,
        cta_label_ar, cta_label_en, cta_href,
        background_style, layout_variant, image_url, sort_order, is_visible, created_at, updated_at
      ) VALUES (?, 'home', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    const sections = [
      [
        'sec-hero', 'hero', 'hero',
        'بيئة تعليمية متكاملة تبني مهاراتك وتوثّق تقدمك',
        'A Complete Educational Ecosystem to Learn, Build, and Grow',
        'دورات عملية، فصول مباشرة، سبورة تفاعلية، مشاريع طلابية، وخرائط مسار مهني — متاحة للطلاب والمعلمين وأولياء الأمور.',
        'Structured courses, live classrooms, collaborative whiteboards, student portfolios, and transparent progress analytics.',
        'جميع الأدوات التعليمية المتاحة مفتوحة بدون قيود اشتراك.',
        'All available educational tools are accessible without subscription restrictions.',
        'استكشف الدورات', 'Explore Courses', '/courses',
        'default', 'split', null, 1,
      ],
      [
        'sec-courses', 'featured_courses', 'featured_courses',
        'الدورات المتاحة على المنصة', 'Available Platform Courses',
        'مناهج منظمة من قاعدة البيانات الفعلية مع دروس واختبارات وشهادات إتمام.',
        'Structured courses backed by real database records with lessons, quizzes, and certificates.',
        '', '', 'استكشف الدورات', 'Explore Courses', '/courses',
        'default', 'grid', null, 2,
      ],
      [
        'sec-teachers', 'teachers', 'teachers',
        'المعلمون المعتمدون', 'Approved Instructors',
        'ملفات المعلمين المعتمدين على المنصة.', 'Approved educators on the platform.',
        '', '', 'المعلمون', 'Teachers', '/teachers',
        'default', 'grid', null, 3,
      ],
      [
        'sec-ai', 'ai_coming_soon', 'ai_coming_soon',
        'قدرات الذكاء الاصطناعي المستقبلية', 'Planned AI Capabilities',
        'مؤجلة للمراحل القادمة (قريباً) — لا يتم استخدام أي مفاتيح أو ردود مصطنعة.',
        'Postponed to a future phase (Coming Soon) — no external AI APIs or simulated responses are active.',
        '', '', '', '', '',
        'card', 'split', null, 4,
      ],
      [
        'sec-ecosystem', 'ecosystem', 'ecosystem',
        'منظومة التعلم والتعاون المتكاملة', 'Connected Learning & Collaboration Suite',
        'فصول مباشرة، سبورة تفاعلية، معرض مشاريع، وتقارير تقدم شفافة.',
        'Live classrooms, whiteboards, student projects, and transparent rules-based progress.',
        '', '', '', '', '',
        'default', 'grid', null, 5,
      ],
      [
        'sec-how', 'how_it_works', 'how_it_works',
        'كيف تعمل EDU LEARN؟', 'How EDU LEARN Works',
        '', '', '', '', '', '', '',
        'default', 'grid', null, 6,
      ],
      [
        'sec-faq', 'faq', 'faq',
        'الأسئلة الشائعة', 'Frequently Asked Questions',
        '', '', '', '', '', '', '',
        'default', 'centered', null, 7,
      ],
    ] as const;
    for (const s of sections) {
      insertSec.run(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], s[9], s[10], s[11], s[12], s[13], s[14], s[15], now, now);
    }
  }

  // Granular Editable Site Content (Labels, Buttons, Registry Headings)
  const contentCount = (conn.prepare('SELECT COUNT(*) as c FROM site_content').get() as { c: number }).c;
  if (contentCount === 0) {
    const insertContent = conn.prepare(
      'INSERT INTO site_content (id, content_key, group_name, element_type, value_ar, value_en, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    const items = [
      ['sc-1', 'hero.secondary_cta', 'buttons', 'button', 'ابدأ حسابك مجاناً', 'Create Free Account'],
      ['sc-2', 'hero.registry_title', 'hero', 'heading', 'السجل الفعلي للمنصة', 'Live Platform Registry'],
      ['sc-3', 'hero.registry_subtitle', 'hero', 'paragraph', 'أرقام حقيقية مباشرة من قاعدة البيانات الفعلية.', 'Real counts queried directly from the live database.'],
      ['sc-4', 'about.mission_heading', 'about', 'heading', 'مبادئ التصميم والتشغيل', 'Core Platform Principles'],
      ['sc-5', 'contact.heading', 'contact', 'heading', 'تواصل معنا', 'Contact Support'],
      ['sc-6', 'contact.subtitle', 'contact', 'paragraph', 'يتم حفظ التذاكر مباشرة في قاعدة البيانات لمتابعتها من الإدارة.', 'Support tickets are saved directly to the database for administrator review.'],
    ] as const;
    for (const [id, key, grp, type, vAr, vEn] of items) {
      insertContent.run(id, key, grp, type, vAr, vEn, now);
    }
  }

  // Learning Paths (DB-backed Career Roadmap)
  const pathsCount = (conn.prepare('SELECT COUNT(*) as c FROM learning_paths').get() as { c: number }).c;
  if (pathsCount === 0) {
    const insertPath = conn.prepare(`
      INSERT INTO learning_paths (id, slug, title_ar, title_en, description_ar, description_en, interest_tags_json, prerequisites_ar_json, prerequisites_en_json, milestones_json, is_published, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);
    insertPath.run(
      'path-fullstack',
      'fullstack-web-engineering',
      'مهندس تطبيقات ويب متكاملة',
      'Full-Stack Web Engineer',
      'مسار عملي يبدأ من أساسيات البرمجة والواجهات التفاعلية حتى بناء قواعد البيانات ونشر التطبيقات.',
      'Hands-on track covering frontend interfaces, backend APIs, relational databases, and deployment.',
      JSON.stringify(['programming', 'web', 'typescript', 'databases']),
      JSON.stringify(['أساسيات الحاسب والمنطق البرمجي', 'معرفة أولية بلغة HTML و CSS']),
      JSON.stringify(['Basic computer literacy', 'Introductory HTML & CSS']),
      JSON.stringify([
        { id: 'ms-1', titleAr: 'أساسيات TypeScript وهندسة المكونات', titleEn: 'TypeScript & Component Architecture' },
        { id: 'ms-2', titleAr: 'تصميم قواعد البيانات العلائقية و RLS', titleEn: 'Relational Database Design & RLS' },
        { id: 'ms-3', titleAr: 'بناء مشروع متكامل ونشره', titleEn: 'Build & Deploy a Full-Stack Project' },
      ]),
      1,
      now,
      now
    );
    insertPath.run(
      'path-math-science',
      'applied-mathematics-computing',
      'الرياضيات التطبيقية والحوسبة العلمية',
      'Applied Mathematics & Scientific Computing',
      'تأسيس قوي في الجبر الخطي والتحليل العددي والنمذجة الهندسية للطلاب والباحثين.',
      'Strong foundation in linear algebra, numerical modeling, and engineering computation.',
      JSON.stringify(['math', 'science', 'engineering', 'physics']),
      JSON.stringify(['الجبر الأساسي وحساب المثلثات']),
      JSON.stringify(['Algebra & Trigonometry foundations']),
      JSON.stringify([
        { id: 'ms-1', titleAr: 'المتجهات والمصفوفات والتحويلات', titleEn: 'Vectors, Matrices & Transformations' },
        { id: 'ms-2', titleAr: 'الاحتمالات والإحصاء التطبيقي', titleEn: 'Applied Probability & Statistics' },
        { id: 'ms-3', titleAr: 'مشروع نمذجة رياضية', titleEn: 'Mathematical Modeling Project' },
      ]),
      2,
      now,
      now
    );
  }

  // Legacy cms_pages FAQ compatibility (kept synced for FAQ editor & revisions)
  const cmsCount = (conn.prepare('SELECT COUNT(*) as c FROM cms_pages').get() as { c: number }).c;
  if (cmsCount === 0) {
    const siteConfig = {
      platformName: 'EDU LEARN',
      sloganAr: 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
      sloganEn: 'Learn. Build. Grow. Shape Your Future.',
      heroTitleAr: 'بيئة تعليمية متكاملة تبني مهاراتك وتوثّق تقدمك',
      heroTitleEn: 'A Complete Educational Ecosystem to Learn, Build, and Grow',
      heroSubtitleAr: 'دورات عملية، فصول مباشرة، سبورة تفاعلية، مشاريع طلابية، وخرائط مسار مهني — متاحة للطلاب والمعلمين وأولياء الأمور.',
      heroSubtitleEn: 'Structured courses, live classrooms, collaborative whiteboards, student portfolios, and transparent progress analytics.',
      announcementBannerAr: '',
      announcementBannerEn: '',
    };
    const faqContent = {
      items: [
        {
          id: 'faq-1',
          qAr: 'هل يتطلب استخدام منصة EDU LEARN أي اشتراك شهري؟',
          aAr: 'لا. لا توجد خطط اشتراك مغلقة، وجميع الأدوات التعليمية المتاحة مفتوحة للطلاب والمعلمين وأولياء الأمور.',
          qEn: 'Does EDU LEARN require a monthly subscription?',
          aEn: 'No. All available educational tools are accessible without subscription barriers.',
        },
        {
          id: 'faq-2',
          qAr: 'ما حالة ميزات الذكاء الاصطناعي؟',
          aAr: 'جميع ميزات الذكاء الاصطناعي للطلاب والمعلمين معروضة كـ «قريباً» (Coming Soon) ومؤجلة للمراحل القادمة.',
          qEn: 'What is the status of AI features?',
          aEn: 'All Student AI Assistant and Teacher AI Copilot capabilities are clearly marked as Coming Soon for future phases.',
        },
        {
          id: 'faq-3',
          qAr: 'كيف تعمل ميزة التقدم الذكي (Smart Progress)؟',
          aAr: 'تعتمد على قواعد حسابية شفافة من بيانات دروسك واختباراتك الفعلية على المنصة مع توضيح معادلة كل توصية.',
          qEn: 'How does Smart Progress work?',
          aEn: 'Smart Progress uses transparent, rules-based calculations from your actual lesson completion and quiz scores.',
        },
        {
          id: 'faq-4',
          qAr: 'كيف تحمي المنصة خصوصية الطلاب والأطفال؟',
          aAr: 'تطبق المنصة إعدادات خصوصية افتراضية صارمة لحسابات الأطفال والطلاب، ولا تعرض أكواد الصداقة أو بيانات الاتصال الخاصة علناً.',
          qEn: 'How does the platform protect student and child privacy?',
          aEn: 'Child and student accounts receive strict privacy defaults, and friendship codes are strictly owner-only.',
        },
      ],
    };

    const insertCms = conn.prepare(
      'INSERT INTO cms_pages (slug, status, draft_content_json, published_content_json, updated_at) VALUES (?, ?, ?, ?, ?)'
    );
    insertCms.run('site_config', 'published', JSON.stringify(siteConfig), JSON.stringify(siteConfig), now);
    insertCms.run('faq', 'published', JSON.stringify(faqContent), JSON.stringify(faqContent), now);
  }

  // Platform settings
  const settingsCount = (conn.prepare('SELECT COUNT(*) as c FROM platform_settings').get() as { c: number }).c;
  if (settingsCount === 0) {
    const insertSetting = conn.prepare('INSERT INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?)');
    insertSetting.run('registration_enabled', JSON.stringify(true), now);
    insertSetting.run('ai_features_status', JSON.stringify('coming_soon'), now);
    insertSetting.run('payments_mode', JSON.stringify('disabled_dev_adapter_only'), now);
    insertSetting.run('webrtc_ice_mode', JSON.stringify('local_stun_only'), now);
  }
  conn.prepare('INSERT OR IGNORE INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    'profanity_filter_enabled',
    JSON.stringify(true),
    now
  );
  conn.prepare('INSERT OR IGNORE INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
    'profanity_strict_evasion',
    JSON.stringify(true),
    now
  );
}
