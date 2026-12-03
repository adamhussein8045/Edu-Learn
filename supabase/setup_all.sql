-- EDU LEARN — Complete Idempotent Supabase Setup Script (Migrations 0001-0004 + Seed)
-- Generated from supabase/migrations/* and supabase/seed.sql

-- ============================================================
-- SOURCE: supabase/migrations/0001_initial_schema.sql
-- ============================================================
-- EDU LEARN — Initial Normalized PostgreSQL Schema + Row Level Security (Local Supabase)
-- Note: Zero subscription tiers (no FREE/PRO/MAX), zero active payment gateway credentials.

create extension if not exists "pgcrypto";

-- 1. PROFILES & ROLES
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  role text not null check (role in ('student', 'teacher', 'parent', 'teaching_assistant', 'admin', 'super_admin')) default 'student',
  account_type_label text not null check (account_type_label in ('child', 'student', 'teacher', 'engineer', 'other_professional')) default 'student',
  avatar_url text,
  bio text not null default '',
  teacher_status text not null check (teacher_status in ('none', 'pending', 'approved', 'rejected')) default 'none',
  xp_total integer not null default 0 check (xp_total >= 0),
  is_online boolean not null default false,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.role_permissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid not null references public.profiles(id) on delete cascade,
  manage_lessons boolean not null default false,
  grade_assignments boolean not null default false,
  moderate_comments boolean not null default false,
  manage_live_attendance boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id)
);

create table if not exists public.parent_child_relationships (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles(id) on delete cascade,
  child_id uuid not null references public.profiles(id) on delete cascade,
  guardian_consent_verified boolean not null default false,
  created_at timestamptz not null default now(),
  unique (parent_id, child_id),
  check (parent_id <> child_id)
);

-- 2. PRIVACY SETTINGS & FRIENDSHIP CODES
create table if not exists public.privacy_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  profile_photo_visibility text not null check (profile_photo_visibility in ('everyone', 'friends', 'only_me')) default 'friends',
  biography_visibility text not null check (biography_visibility in ('everyone', 'friends', 'only_me')) default 'friends',
  friends_list_visibility text not null check (friends_list_visibility in ('everyone', 'friends', 'only_me')) default 'only_me',
  account_type_visibility text not null check (account_type_visibility in ('everyone', 'friends')) default 'friends',
  online_status_visibility text not null check (online_status_visibility in ('everyone', 'friends', 'nobody')) default 'friends',
  last_seen_visibility text not null check (last_seen_visibility in ('everyone', 'friends', 'nobody')) default 'nobody',
  discoverability text not null check (discoverability in ('discoverable', 'hidden')) default 'discoverable',
  friend_request_policy text not null check (friend_request_policy in ('everyone', 'friends_of_friends', 'nobody')) default 'everyone',
  updated_at timestamptz not null default now()
);

create table if not exists public.friendship_codes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  code_encrypted_or_owner_only text not null check (code_encrypted_or_owner_only ~ '^[A-Z]{3}[0-9]{4}$'),
  code_hash text not null unique,
  rotated_at timestamptz not null default now()
);

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('pending', 'accepted', 'rejected', 'cancelled')) default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (sender_id <> receiver_id)
);

create table if not exists public.friendships (
  user_a uuid not null references public.profiles(id) on delete cascade,
  user_b uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);

create table if not exists public.blocked_users (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- 3. MESSAGING & MODERATION
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  was_filtered boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.moderation_dictionary (
  id uuid primary key default gen_random_uuid(),
  term text not null unique,
  language text not null check (language in ('ar', 'en')),
  severity text not null check (severity in ('low', 'medium', 'high')) default 'medium',
  created_at timestamptz not null default now()
);

create table if not exists public.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('user', 'message', 'project', 'comment')),
  target_id text not null,
  reason text not null,
  status text not null check (status in ('open', 'reviewed', 'resolved', 'dismissed')) default 'open',
  reviewed_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- 4. COURSES, LESSONS, QUIZZES, ASSIGNMENTS & CERTIFICATES
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name_ar text not null,
  name_en text not null,
  description_ar text not null default '',
  description_en text not null default ''
);

create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  category_id uuid not null references public.categories(id),
  title_ar text not null,
  title_en text not null,
  description_ar text not null,
  description_en text not null,
  thumbnail_url text,
  difficulty text not null check (difficulty in ('beginner', 'intermediate', 'advanced')) default 'beginner',
  language text not null check (language in ('ar', 'en', 'bilingual')) default 'bilingual',
  price_egp numeric(10, 2) not null default 0 check (price_egp >= 0),
  status text not null check (status in ('draft', 'pending_review', 'approved', 'rejected')) default 'draft',
  rejection_reason text,
  is_dev_sample boolean not null default false,
  views_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.course_sections (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title_ar text not null,
  title_en text not null,
  sort_order integer not null default 1
);

create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null references public.course_sections(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  title_ar text not null,
  title_en text not null,
  content_ar text not null default '',
  content_en text not null default '',
  video_provider text not null default 'local_placeholder',
  video_duration_minutes integer not null default 10,
  attachment_url text,
  is_free_preview boolean not null default false,
  sort_order integer not null default 1
);

create table if not exists public.enrollments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  access_type text not null check (access_type in ('free', 'dev_sample_grant', 'purchased_permanent')) default 'free',
  enrolled_at timestamptz not null default now(),
  unique (student_id, course_id)
);

create table if not exists public.lesson_progress (
  student_id uuid not null references public.profiles(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (student_id, lesson_id)
);

create table if not exists public.favorites (
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (student_id, course_id)
);

create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title_ar text not null,
  title_en text not null,
  passing_score integer not null default 60
);

create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  question_ar text not null,
  question_en text not null,
  options_json jsonb not null,
  correct_index integer not null
);

create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  score_percent integer not null,
  passed boolean not null,
  attempted_at timestamptz not null default now()
);

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title_ar text not null,
  title_en text not null,
  instructions_ar text not null,
  instructions_en text not null
);

create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  submission_text text not null,
  attachment_url text,
  grade_score integer,
  teacher_feedback text,
  submitted_at timestamptz not null default now()
);

create table if not exists public.certificates (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  certificate_code text not null unique,
  issued_at timestamptz not null default now(),
  unique (student_id, course_id)
);

-- 5. FUTURE-READY PAYMENT ARCHITECTURE (NO ACTIVE PAYMENT GATEWAY)
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  total_egp numeric(10, 2) not null check (total_egp >= 0),
  currency text not null default 'EGP',
  status text not null check (status in ('pending', 'verified_dev', 'cancelled', 'refunded')) default 'pending',
  is_test_mode boolean not null default true,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  course_id uuid not null references public.courses(id),
  price_egp numeric(10, 2) not null
);

create table if not exists public.financial_ledger (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id),
  teacher_id uuid references public.profiles(id),
  entry_type text not null check (entry_type in ('order_created', 'commission_reserved', 'teacher_earning', 'payout_requested', 'refund')),
  amount_egp numeric(10, 2) not null,
  is_test_mode boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

-- 6. XP, ACHIEVEMENTS, FLASHCARDS, PROJECTS, ROADMAPS, LIVE & WHITEBOARDS
create table if not exists public.xp_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  action_key text not null,
  xp_amount integer not null check (xp_amount > 0),
  source_ref text not null,
  created_at timestamptz not null default now(),
  unique (user_id, action_key, source_ref)
);

create table if not exists public.achievements (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title_ar text not null,
  title_en text not null,
  description_ar text not null,
  description_en text not null,
  xp_reward integer not null default 0
);

create table if not exists public.student_achievements (
  student_id uuid not null references public.profiles(id) on delete cascade,
  achievement_id uuid not null references public.achievements(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (student_id, achievement_id)
);

create table if not exists public.flashcard_decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  subject text not null default '',
  title text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.flashcards (
  id uuid primary key default gen_random_uuid(),
  deck_id uuid not null references public.flashcard_decks(id) on delete cascade,
  front text not null,
  back text not null,
  repetitions integer not null default 0,
  interval_days integer not null default 0,
  ease_factor numeric(4, 2) not null default 2.50,
  next_review_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  description text not null,
  category text not null,
  visibility text not null check (visibility in ('public', 'private')) default 'public',
  attachment_url text,
  teacher_feedback text,
  created_at timestamptz not null default now()
);

create table if not exists public.project_comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.project_likes (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.live_meetings (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  title text not null,
  scheduled_for timestamptz not null,
  status text not null check (status in ('scheduled', 'active', 'ended')) default 'scheduled',
  recording_consent_required boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.meeting_attendance (
  meeting_id uuid not null references public.live_meetings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (meeting_id, user_id)
);

create table if not exists public.whiteboards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  meeting_id uuid references public.live_meetings(id) on delete set null,
  title text not null,
  pages_json jsonb not null default '[{"id":"page-1","elements":[]}]'::jsonb,
  updated_at timestamptz not null default now()
);

-- 7. CMS, NOTIFICATIONS, SUPPORT, AUDIT LOGS
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title_ar text not null,
  title_en text not null,
  body_ar text not null,
  body_en text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  name text not null,
  email text not null,
  subject text not null,
  message text not null,
  status text not null check (status in ('open', 'in_progress', 'resolved')) default 'open',
  created_at timestamptz not null default now()
);

create table if not exists public.cms_pages (
  slug text primary key,
  status text not null check (status in ('draft', 'published')) default 'published',
  draft_content_json jsonb not null,
  published_content_json jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.cms_revisions (
  id uuid primary key default gen_random_uuid(),
  slug text not null references public.cms_pages(slug) on delete cascade,
  content_json jsonb not null,
  edited_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ROW LEVEL SECURITY (RLS) POLICIES
alter table public.profiles enable row level security;
alter table public.privacy_settings enable row level security;
alter table public.friendship_codes enable row level security;
alter table public.courses enable row level security;
alter table public.xp_transactions enable row level security;
alter table public.messages enable row level security;
alter table public.audit_logs enable row level security;

-- Helper: check if current user is admin/super_admin
create or replace function public.is_admin_user()
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'super_admin')
  );
$$;

-- Profiles: own profile + admin + restricted public queries
drop policy if exists "profiles_select_self_or_admin" on public.profiles;
create policy "profiles_select_self_or_admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin_user());

drop policy if exists "profiles_update_self_non_privileged" on public.profiles;
create policy "profiles_update_self_non_privileged" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and role = (select role from public.profiles where id = auth.uid()));

-- Privacy settings: owner only
drop policy if exists "privacy_owner_all" on public.privacy_settings;
create policy "privacy_owner_all" on public.privacy_settings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Friendship codes: strictly owner only (never exposed in public profile queries)
drop policy if exists "friendship_codes_owner_only" on public.friendship_codes;
create policy "friendship_codes_owner_only" on public.friendship_codes
  for select using (user_id = auth.uid());

-- Courses: approved courses public, teacher owns drafts, admin sees all
drop policy if exists "courses_public_approved" on public.courses;
create policy "courses_public_approved" on public.courses
  for select using (status = 'approved' or teacher_id = auth.uid() or public.is_admin_user());

drop policy if exists "courses_teacher_insert" on public.courses;
create policy "courses_teacher_insert" on public.courses
  for insert with check (teacher_id = auth.uid());

-- XP Transactions: read-only for owner/parent/admin; inserts strictly server-side
drop policy if exists "xp_select_owner_or_admin" on public.xp_transactions;
create policy "xp_select_owner_or_admin" on public.xp_transactions
  for select using (user_id = auth.uid() or public.is_admin_user());

-- Messages: conversation members only
drop policy if exists "messages_member_select" on public.messages;
create policy "messages_member_select" on public.messages
  for select using (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = messages.conversation_id and cm.user_id = auth.uid()
    )
  );

-- Audit logs: Super Admin only
drop policy if exists "audit_logs_super_admin" on public.audit_logs;
create policy "audit_logs_super_admin" on public.audit_logs
  for select using (
    exists (select 1 from public.profiles where id = auth.uid() and role = 'super_admin')
  );

-- ============================================================
-- SOURCE: supabase/migrations/0002_cms_and_platform_upgrade.sql
-- ============================================================
-- EDU LEARN — Migration 0002: Full CMS, Website Control Center, Roles, Storage & Educational Enhancements
-- Run in Supabase SQL Editor or via `supabase db push`

-- 1. Extend profiles with account_status, last_sign_in_at, email_verified, deleted_at
alter table public.profiles
  add column if not exists account_status text not null check (account_status in ('active', 'inactive', 'suspended')) default 'active',
  add column if not exists last_sign_in_at timestamptz,
  add column if not exists email_verified boolean not null default false,
  add column if not exists deleted_at timestamptz;

create index if not exists idx_profiles_role_status on public.profiles(role, account_status);
create index if not exists idx_profiles_created_at on public.profiles(created_at desc);

-- 2. Normalized user_roles table
create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('student', 'teacher', 'parent', 'teaching_assistant', 'admin', 'super_admin')),
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

-- 3. Website Branding, Appearance & System Settings
create table if not exists public.site_settings (
  id text primary key default 'default',
  site_name text not null default 'EDU LEARN',
  site_description_ar text not null default 'منصة تعليمية متكاملة للطلاب والمعلمين وأولياء الأمور.',
  site_description_en text not null default 'A complete educational platform for students, teachers, and parents.',
  slogan_ar text not null default 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  slogan_en text not null default 'Learn. Build. Grow. Shape Your Future.',
  logo_url text not null default '/assets/edulearn-logo.webp',
  logo_width integer not null default 40 check (logo_width between 20 and 240),
  logo_height integer not null default 40 check (logo_height between 20 and 240),
  favicon_url text not null default '/assets/edulearn-logo.webp',
  primary_color text not null default '#1769FF',
  secondary_color text not null default '#00A8FF',
  accent_color text not null default '#7547E8',
  navy_color text not null default '#071A3D',
  default_theme text not null check (default_theme in ('light', 'dark')) default 'light',
  font_ar text not null default 'Cairo',
  font_en text not null default 'Plus Jakarta Sans',
  footer_text_ar text not null default 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  footer_text_en text not null default 'Learn. Build. Grow. Shape Your Future.',
  copyright_ar text not null default 'EDU LEARN — منصة تعليمية رقمية متكاملة',
  copyright_en text not null default 'EDU LEARN — Digital Learning Platform',
  registration_enabled boolean not null default true,
  maintenance_mode boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 4. Website Pages (with soft delete & visibility)
create table if not exists public.site_pages (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title_ar text not null,
  title_en text not null,
  description_ar text not null default '',
  description_en text not null default '',
  is_system boolean not null default false,
  is_visible boolean not null default true,
  sort_order integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Website Sections (create, edit, reorder, show/hide, background, image, soft delete)
create table if not exists public.site_sections (
  id uuid primary key default gen_random_uuid(),
  page_slug text not null default 'home',
  section_key text not null,
  section_type text not null default 'custom_text_image',
  title_ar text not null default '',
  title_en text not null default '',
  subtitle_ar text not null default '',
  subtitle_en text not null default '',
  body_ar text not null default '',
  body_en text not null default '',
  cta_label_ar text not null default '',
  cta_label_en text not null default '',
  cta_href text not null default '',
  background_style text not null default 'default',
  layout_variant text not null default 'split',
  image_url text,
  sort_order integer not null default 1,
  is_visible boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (page_slug, section_key)
);

-- 6. Granular Editable Site Content (Headings, Paragraphs, Buttons, Labels, Icons)
create table if not exists public.site_content (
  id uuid primary key default gen_random_uuid(),
  content_key text not null unique,
  group_name text not null default 'general',
  element_type text not null check (element_type in ('heading', 'paragraph', 'button', 'label', 'icon', 'image')) default 'label',
  value_ar text not null default '',
  value_en text not null default '',
  deleted_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 7. Navigation Items (Header & Footer)
create table if not exists public.navigation_items (
  id uuid primary key default gen_random_uuid(),
  location text not null check (location in ('header', 'footer_platform', 'footer_support')) default 'header',
  label_ar text not null,
  label_en text not null,
  href text not null,
  icon_name text not null default '',
  sort_order integer not null default 1,
  is_visible boolean not null default true,
  open_in_new_tab boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 8. Announcements & Banners
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title_ar text not null,
  title_en text not null,
  body_ar text not null default '',
  body_en text not null default '',
  link_url text not null default '',
  link_label_ar text not null default '',
  link_label_en text not null default '',
  variant text not null check (variant in ('info', 'brand', 'warning')) default 'brand',
  is_active boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 9. Media Assets Library (backed by Supabase Storage bucket `edulearn-media`)
create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  file_url text not null,
  storage_path text not null,
  mime_type text not null,
  size_bytes integer not null default 0,
  folder text not null default 'general',
  alt_ar text not null default '',
  alt_en text not null default '',
  uploaded_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

-- 10. Content Version History (Soft-delete / Revision Rollback)
create table if not exists public.content_revisions (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id text not null,
  snapshot_json jsonb not null,
  edited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 11. Educational Enhancements: Courses, Lessons, Categories, Reviews, Paths, Resources
alter table public.categories
  add column if not exists icon_name text not null default 'BookOpen',
  add column if not exists sort_order integer not null default 1,
  add column if not exists is_active boolean not null default true,
  add column if not exists deleted_at timestamptz;

alter table public.courses
  add column if not exists is_published boolean not null default false,
  add column if not exists deleted_at timestamptz;

alter table public.lessons
  add column if not exists video_url text not null default '',
  add column if not exists resource_url text not null default '',
  add column if not exists deleted_at timestamptz;

create table if not exists public.course_reviews (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  review_text text not null default '',
  is_approved boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (course_id, student_id)
);

create table if not exists public.course_resources (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  lesson_id uuid references public.lessons(id) on delete set null,
  title_ar text not null,
  title_en text not null,
  file_url text not null,
  resource_type text not null default 'document',
  created_at timestamptz not null default now()
);

create table if not exists public.learning_paths (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title_ar text not null,
  title_en text not null,
  description_ar text not null default '',
  description_en text not null default '',
  interest_tags text[] not null default '{}',
  prerequisites_ar text[] not null default '{}',
  prerequisites_en text[] not null default '{}',
  milestones_json jsonb not null default '[]'::jsonb,
  is_published boolean not null default true,
  sort_order integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 12. Helper function for Super Admin check
create or replace function public.is_super_admin()
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'super_admin' and account_status = 'active'
  );
$$;

-- 13. Enable RLS across all CMS & Educational Tables
alter table public.user_roles enable row level security;
alter table public.site_settings enable row level security;
alter table public.site_pages enable row level security;
alter table public.site_sections enable row level security;
alter table public.site_content enable row level security;
alter table public.navigation_items enable row level security;
alter table public.announcements enable row level security;
alter table public.media_assets enable row level security;
alter table public.content_revisions enable row level security;
alter table public.categories enable row level security;
alter table public.lessons enable row level security;
alter table public.enrollments enable row level security;
alter table public.lesson_progress enable row level security;
alter table public.course_reviews enable row level security;
alter table public.course_resources enable row level security;
alter table public.learning_paths enable row level security;

-- Public Read Policies (only visible / published / non-deleted records)
drop policy if exists "site_settings_public_read" on public.site_settings;
create policy "site_settings_public_read" on public.site_settings for select using (true);
drop policy if exists "site_pages_public_read" on public.site_pages;
create policy "site_pages_public_read" on public.site_pages for select using (is_visible = true and deleted_at is null);
drop policy if exists "site_sections_public_read" on public.site_sections;
create policy "site_sections_public_read" on public.site_sections for select using (is_visible = true and deleted_at is null);
drop policy if exists "site_content_public_read" on public.site_content;
create policy "site_content_public_read" on public.site_content for select using (deleted_at is null);
drop policy if exists "navigation_public_read" on public.navigation_items;
create policy "navigation_public_read" on public.navigation_items for select using (is_visible = true and deleted_at is null);
drop policy if exists "announcements_public_read" on public.announcements;
create policy "announcements_public_read" on public.announcements for select using (is_active = true and deleted_at is null);
drop policy if exists "media_public_read" on public.media_assets;
create policy "media_public_read" on public.media_assets for select using (deleted_at is null);
drop policy if exists "categories_public_read" on public.categories;
create policy "categories_public_read" on public.categories for select using (is_active = true and deleted_at is null);
drop policy if exists "learning_paths_public_read" on public.learning_paths;
create policy "learning_paths_public_read" on public.learning_paths for select using (is_published = true and deleted_at is null);
drop policy if exists "course_reviews_public_read" on public.course_reviews;
create policy "course_reviews_public_read" on public.course_reviews for select using (is_approved = true or student_id = auth.uid() or public.is_admin_user());

-- Student-scoped policies
drop policy if exists "enrollments_student_read" on public.enrollments;
create policy "enrollments_student_read" on public.enrollments for select using (student_id = auth.uid() or public.is_admin_user());
drop policy if exists "enrollments_student_insert" on public.enrollments;
create policy "enrollments_student_insert" on public.enrollments for insert with check (student_id = auth.uid());
drop policy if exists "lesson_progress_student_all" on public.lesson_progress;
create policy "lesson_progress_student_all" on public.lesson_progress for all using (student_id = auth.uid()) with check (student_id = auth.uid());
drop policy if exists "course_reviews_student_write" on public.course_reviews;
create policy "course_reviews_student_write" on public.course_reviews for insert with check (student_id = auth.uid());
drop policy if exists "course_reviews_student_update" on public.course_reviews;
create policy "course_reviews_student_update" on public.course_reviews for update using (student_id = auth.uid()) with check (student_id = auth.uid());

-- Lessons & resources read (free preview, enrolled, owner, or admin)
drop policy if exists "lessons_authorized_read" on public.lessons;
create policy "lessons_authorized_read" on public.lessons for select using (
  deleted_at is null and (
    is_free_preview = true
    or public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = lessons.course_id and c.teacher_id = auth.uid())
    or exists (select 1 from public.enrollments e where e.course_id = lessons.course_id and e.student_id = auth.uid())
  )
);

drop policy if exists "course_resources_authorized_read" on public.course_resources;
create policy "course_resources_authorized_read" on public.course_resources for select using (
  public.is_admin_user()
  or exists (select 1 from public.courses c where c.id = course_resources.course_id and c.teacher_id = auth.uid())
  or exists (select 1 from public.enrollments e where e.course_id = course_resources.course_id and e.student_id = auth.uid())
);

-- Admin / Super Admin Write Policies
drop policy if exists "admin_manage_site_settings" on public.site_settings;
create policy "admin_manage_site_settings" on public.site_settings for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_site_pages" on public.site_pages;
create policy "admin_manage_site_pages" on public.site_pages for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_site_sections" on public.site_sections;
create policy "admin_manage_site_sections" on public.site_sections for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_site_content" on public.site_content;
create policy "admin_manage_site_content" on public.site_content for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_navigation" on public.navigation_items;
create policy "admin_manage_navigation" on public.navigation_items for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_announcements" on public.announcements;
create policy "admin_manage_announcements" on public.announcements for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_media" on public.media_assets;
create policy "admin_manage_media" on public.media_assets for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_revisions" on public.content_revisions;
create policy "admin_manage_revisions" on public.content_revisions for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_categories" on public.categories;
create policy "admin_manage_categories" on public.categories for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "admin_manage_learning_paths" on public.learning_paths;
create policy "admin_manage_learning_paths" on public.learning_paths for all using (public.is_admin_user()) with check (public.is_admin_user());
drop policy if exists "super_admin_manage_user_roles" on public.user_roles;
create policy "super_admin_manage_user_roles" on public.user_roles for all using (public.is_super_admin()) with check (public.is_super_admin());

-- 14. Supabase Storage Bucket & Policies (`edulearn-media`)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'edulearn-media',
  'edulearn-media',
  true,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/x-icon', 'application/pdf']
)
on conflict (id) do update set public = true;

drop policy if exists "edulearn_media_public_read" on storage.objects;
create policy "edulearn_media_public_read" on storage.objects
  for select using (bucket_id = 'edulearn-media');

drop policy if exists "edulearn_media_admin_write" on storage.objects;
create policy "edulearn_media_admin_write" on storage.objects
  for insert with check (bucket_id = 'edulearn-media' and public.is_admin_user());

drop policy if exists "edulearn_media_admin_delete" on storage.objects;
create policy "edulearn_media_admin_delete" on storage.objects
  for delete using (bucket_id = 'edulearn-media' and public.is_admin_user());

-- ============================================================
-- SOURCE: supabase/migrations/0003_whatsapp_messaging_and_profanity.sql
-- ============================================================
-- EDU LEARN — Migration 0003: WhatsApp-Style Real-Time Messaging & Global Profanity Filtering
-- Run in Supabase SQL Editor or via `supabase db push`

-- 1. Upgrade conversations & conversation_members for 1:1 Direct & Group Messaging
alter table public.conversations
  add column if not exists type text not null check (type in ('direct', 'group')) default 'direct',
  add column if not exists title text not null default '',
  add column if not exists avatar_url text,
  add column if not exists created_by uuid references public.profiles(id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

alter table public.conversation_members
  add column if not exists role text not null check (role in ('owner', 'admin', 'member')) default 'member',
  add column if not exists joined_at timestamptz not null default now();

create index if not exists idx_conversations_updated_at on public.conversations(updated_at desc);
create index if not exists idx_conv_members_user on public.conversation_members(user_id, conversation_id);

-- 2. Upgrade messages for Edit, Edit History, Delete for Everyone & Moderation State
alter table public.messages
  add column if not exists is_edited boolean not null default false,
  add column if not exists edited_at timestamptz,
  add column if not exists edit_history_json jsonb not null default '[]'::jsonb,
  add column if not exists deleted_for_everyone boolean not null default false,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles(id) on delete set null;

create index if not exists idx_messages_conv_created on public.messages(conversation_id, created_at desc);
create index if not exists idx_messages_sender on public.messages(sender_id);

-- 3. Per-Recipient Message Delivery, Read & "Delete for Me" Receipts
create table if not exists public.message_receipts (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  delivered_at timestamptz,
  read_at timestamptz,
  deleted_for_user_at timestamptz,
  primary key (message_id, user_id)
);

create index if not exists idx_message_receipts_user_read on public.message_receipts(user_id, read_at);
create index if not exists idx_message_receipts_msg on public.message_receipts(message_id);

-- 4. Upgrade moderation_dictionary for Global Profanity Control
alter table public.moderation_dictionary
  add column if not exists is_active boolean not null default true;

do $$
begin
  alter table public.moderation_dictionary drop constraint if exists moderation_dictionary_language_check;
  alter table public.moderation_dictionary
    add constraint moderation_dictionary_language_check check (language in ('ar', 'en', 'other'));
exception when others then null;
end $$;

-- Seed default profanity dictionary entries idempotently
insert into public.moderation_dictionary (term, language, severity, is_active)
values
  ('fuck', 'en', 'high', true),
  ('shit', 'en', 'high', true),
  ('bitch', 'en', 'high', true),
  ('asshole', 'en', 'high', true),
  ('bastard', 'en', 'medium', true),
  ('dick', 'en', 'high', true),
  ('slut', 'en', 'high', true),
  ('whore', 'en', 'high', true),
  ('idiot', 'en', 'low', true),
  ('stupid', 'en', 'low', true),
  ('كلب', 'ar', 'medium', true),
  ('حمار', 'ar', 'medium', true),
  ('غبي', 'ar', 'low', true),
  ('تافه', 'ar', 'low', true),
  ('حقير', 'ar', 'high', true),
  ('وسخ', 'ar', 'high', true),
  ('شرموط', 'ar', 'high', true),
  ('قحبة', 'ar', 'high', true),
  ('متخلف', 'ar', 'medium', true),
  ('لعنة', 'ar', 'medium', true)
on conflict (term) do nothing;

-- Global profanity filter platform settings
create table if not exists public.platform_settings (
  key text primary key,
  value_json jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.platform_settings (key, value_json, updated_at)
values
  ('profanity_filter_enabled', 'true'::jsonb, now()),
  ('profanity_strict_evasion', 'true'::jsonb, now())
on conflict (key) do nothing;

-- 5. Row Level Security (RLS) Policies for Messaging & Moderation
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_receipts enable row level security;
alter table public.moderation_dictionary enable row level security;

drop policy if exists "conversations_member_select" on public.conversations;
create policy "conversations_member_select" on public.conversations
  for select using (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversations.id and cm.user_id = auth.uid()
    )
  );

drop policy if exists "conversations_auth_insert" on public.conversations;
create policy "conversations_auth_insert" on public.conversations
  for insert with check (auth.uid() is not null);

drop policy if exists "conv_members_select" on public.conversation_members;
create policy "conv_members_select" on public.conversation_members
  for select using (
    exists (
      select 1 from public.conversation_members self_cm
      where self_cm.conversation_id = conversation_members.conversation_id and self_cm.user_id = auth.uid()
    )
  );

drop policy if exists "conv_members_update_self" on public.conversation_members;
create policy "conv_members_update_self" on public.conversation_members
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "messages_member_select" on public.messages;
create policy "messages_member_select" on public.messages
  for select using (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = messages.conversation_id and cm.user_id = auth.uid()
    )
  );

drop policy if exists "messages_member_insert" on public.messages;
create policy "messages_member_insert" on public.messages
  for insert with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = messages.conversation_id and cm.user_id = auth.uid()
    )
  );

drop policy if exists "messages_owner_or_admin_update" on public.messages;
create policy "messages_owner_or_admin_update" on public.messages
  for update using (
    sender_id = auth.uid() or public.is_admin_user()
  )
  with check (
    sender_id = auth.uid() or public.is_admin_user()
  );

drop policy if exists "message_receipts_select_participant" on public.message_receipts;
create policy "message_receipts_select_participant" on public.message_receipts
  for select using (
    user_id = auth.uid()
    or exists (
      select 1 from public.messages m
      join public.conversation_members cm on cm.conversation_id = m.conversation_id
      where m.id = message_receipts.message_id and cm.user_id = auth.uid()
    )
  );

drop policy if exists "message_receipts_update_self" on public.message_receipts;
create policy "message_receipts_update_self" on public.message_receipts
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "moderation_dict_admin_manage" on public.moderation_dictionary;
create policy "moderation_dict_admin_manage" on public.moderation_dictionary
  for all using (public.is_admin_user()) with check (public.is_admin_user());

-- 6. Enable Supabase Realtime for Messaging Tables
do $$ begin alter publication supabase_realtime add table public.conversations; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.conversation_members; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.messages; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.message_receipts; exception when duplicate_object then null; end $$;

-- ============================================================
-- SOURCE: supabase/migrations/0004_platform_settings_and_roadmap_progress.sql
-- ============================================================
-- EDU LEARN — Migration 0004: Schema Alignment, Platform Settings, Roadmap Progress, Flashcard Reviews & Comprehensive RLS
-- Safe to run multiple times (idempotent). Run in Supabase SQL Editor or via `supabase db push`.

-- 1. Schema alignment with application code
alter table public.orders
  add column if not exists course_id uuid references public.courses(id) on delete set null;

create index if not exists idx_orders_user_course on public.orders(user_id, course_id);

alter table public.role_permissions
  add column if not exists updated_at timestamptz not null default now();

alter table public.xp_transactions
  add column if not exists description_ar text not null default '',
  add column if not exists description_en text not null default '';

do $$
begin
  alter table public.support_tickets drop constraint if exists support_tickets_status_check;
  alter table public.support_tickets
    add constraint support_tickets_status_check check (status in ('open', 'in_progress', 'resolved', 'closed'));
exception when others then null;
end $$;

-- 2. Platform settings & roadmap progress
create table if not exists public.platform_settings (
  key text primary key,
  value_json jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.roadmap_progress (
  user_id uuid not null references public.profiles(id) on delete cascade,
  roadmap_id text not null,
  milestone_id text not null,
  completed_at timestamptz not null default now(),
  primary key (user_id, roadmap_id, milestone_id)
);

create index if not exists idx_roadmap_progress_user on public.roadmap_progress(user_id);

-- 3. Flashcard review history
create table if not exists public.flashcard_reviews (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.flashcards(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  rating text not null check (rating in ('again', 'hard', 'good', 'easy')),
  reviewed_at timestamptz not null default now()
);

create index if not exists idx_flashcard_reviews_user on public.flashcard_reviews(user_id, reviewed_at desc);

-- 4. Enable Row Level Security across all remaining tables
alter table public.profiles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.parent_child_relationships enable row level security;
alter table public.privacy_settings enable row level security;
alter table public.friendship_codes enable row level security;
alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.blocked_users enable row level security;
alter table public.courses enable row level security;
alter table public.course_sections enable row level security;
alter table public.lessons enable row level security;
alter table public.course_resources enable row level security;
alter table public.favorites enable row level security;
alter table public.quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_submissions enable row level security;
alter table public.certificates enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.financial_ledger enable row level security;
alter table public.achievements enable row level security;
alter table public.student_achievements enable row level security;
alter table public.flashcard_decks enable row level security;
alter table public.flashcards enable row level security;
alter table public.flashcard_reviews enable row level security;
alter table public.projects enable row level security;
alter table public.project_comments enable row level security;
alter table public.project_likes enable row level security;
alter table public.live_meetings enable row level security;
alter table public.meeting_attendance enable row level security;
alter table public.whiteboards enable row level security;
alter table public.notifications enable row level security;
alter table public.support_tickets enable row level security;
alter table public.moderation_reports enable row level security;
alter table public.cms_pages enable row level security;
alter table public.cms_revisions enable row level security;
alter table public.platform_settings enable row level security;
alter table public.roadmap_progress enable row level security;

-- 5. Strict owner / role / participant RLS policies (idempotent)

-- Profiles: allow authenticated self-profile bootstrap insert (non-privileged role) & full admin management
drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self" on public.profiles
  for insert with check (id = auth.uid() and role in ('student', 'teacher', 'parent'));

drop policy if exists "profiles_admin_all" on public.profiles;
create policy "profiles_admin_all" on public.profiles
  for all using (public.is_admin_user()) with check (public.is_admin_user());

-- Role permissions (TA permissions)
drop policy if exists "role_permissions_ta_select" on public.role_permissions;
create policy "role_permissions_ta_select" on public.role_permissions
  for select using (user_id = auth.uid() or assigned_by = auth.uid() or public.is_admin_user());

drop policy if exists "role_permissions_admin_or_teacher_manage" on public.role_permissions;
create policy "role_permissions_admin_or_teacher_manage" on public.role_permissions
  for all using (
    public.is_admin_user()
    or (assigned_by = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'teacher'))
  )
  with check (
    public.is_admin_user()
    or (assigned_by = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'teacher'))
  );

-- Parent-child relationships
drop policy if exists "parent_child_select_participant" on public.parent_child_relationships;
create policy "parent_child_select_participant" on public.parent_child_relationships
  for select using (parent_id = auth.uid() or child_id = auth.uid() or public.is_admin_user());

drop policy if exists "parent_child_parent_insert" on public.parent_child_relationships;
create policy "parent_child_parent_insert" on public.parent_child_relationships
  for insert with check (
    (parent_id = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'parent'))
    or public.is_admin_user()
  );

drop policy if exists "parent_child_admin_manage" on public.parent_child_relationships;
create policy "parent_child_admin_manage" on public.parent_child_relationships
  for all using (public.is_admin_user()) with check (public.is_admin_user());

-- Friendship codes (owner write in addition to owner select)
drop policy if exists "friendship_codes_owner_write" on public.friendship_codes;
create policy "friendship_codes_owner_write" on public.friendship_codes
  for insert with check (user_id = auth.uid());

drop policy if exists "friendship_codes_owner_update" on public.friendship_codes;
create policy "friendship_codes_owner_update" on public.friendship_codes
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Friend requests
drop policy if exists "friend_requests_participant_select" on public.friend_requests;
create policy "friend_requests_participant_select" on public.friend_requests
  for select using (sender_id = auth.uid() or receiver_id = auth.uid() or public.is_admin_user());

drop policy if exists "friend_requests_sender_insert" on public.friend_requests;
create policy "friend_requests_sender_insert" on public.friend_requests
  for insert with check (sender_id = auth.uid());

drop policy if exists "friend_requests_participant_update" on public.friend_requests;
create policy "friend_requests_participant_update" on public.friend_requests
  for update using (sender_id = auth.uid() or receiver_id = auth.uid())
  with check (sender_id = auth.uid() or receiver_id = auth.uid());

-- Friendships
drop policy if exists "friendships_participant_select" on public.friendships;
create policy "friendships_participant_select" on public.friendships
  for select using (user_a = auth.uid() or user_b = auth.uid() or public.is_admin_user());

drop policy if exists "friendships_participant_write" on public.friendships;
create policy "friendships_participant_write" on public.friendships
  for all using (user_a = auth.uid() or user_b = auth.uid() or public.is_admin_user())
  with check (user_a = auth.uid() or user_b = auth.uid() or public.is_admin_user());

-- Blocked users
drop policy if exists "blocked_users_blocker_all" on public.blocked_users;
create policy "blocked_users_blocker_all" on public.blocked_users
  for all using (blocker_id = auth.uid() or public.is_admin_user())
  with check (blocker_id = auth.uid() or public.is_admin_user());

-- Courses, sections, lessons & resources: teacher owner + admin write
drop policy if exists "courses_teacher_or_admin_update" on public.courses;
create policy "courses_teacher_or_admin_update" on public.courses
  for update using (teacher_id = auth.uid() or public.is_admin_user())
  with check (teacher_id = auth.uid() or public.is_admin_user());

drop policy if exists "courses_teacher_or_admin_delete" on public.courses;
create policy "courses_teacher_or_admin_delete" on public.courses
  for delete using (teacher_id = auth.uid() or public.is_admin_user());

drop policy if exists "course_sections_read" on public.course_sections;
create policy "course_sections_read" on public.course_sections
  for select using (
    exists (
      select 1 from public.courses c
      where c.id = course_sections.course_id
        and (c.status = 'approved' or c.teacher_id = auth.uid() or public.is_admin_user())
    )
  );

drop policy if exists "course_sections_teacher_or_admin_write" on public.course_sections;
create policy "course_sections_teacher_or_admin_write" on public.course_sections
  for all using (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = course_sections.course_id and c.teacher_id = auth.uid())
  )
  with check (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = course_sections.course_id and c.teacher_id = auth.uid())
  );

drop policy if exists "lessons_teacher_or_admin_write" on public.lessons;
create policy "lessons_teacher_or_admin_write" on public.lessons
  for all using (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = lessons.course_id and c.teacher_id = auth.uid())
  )
  with check (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = lessons.course_id and c.teacher_id = auth.uid())
  );

drop policy if exists "course_resources_teacher_or_admin_write" on public.course_resources;
create policy "course_resources_teacher_or_admin_write" on public.course_resources
  for all using (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = course_resources.course_id and c.teacher_id = auth.uid())
  )
  with check (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = course_resources.course_id and c.teacher_id = auth.uid())
  );

-- Favorites
drop policy if exists "favorites_owner_all" on public.favorites;
create policy "favorites_owner_all" on public.favorites
  for all using (student_id = auth.uid()) with check (student_id = auth.uid());

-- Quizzes, questions & attempts
drop policy if exists "quizzes_authorized_read" on public.quizzes;
create policy "quizzes_authorized_read" on public.quizzes
  for select using (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = quizzes.course_id and c.teacher_id = auth.uid())
    or exists (select 1 from public.enrollments e where e.course_id = quizzes.course_id and e.student_id = auth.uid())
  );

drop policy if exists "quizzes_teacher_or_admin_write" on public.quizzes;
create policy "quizzes_teacher_or_admin_write" on public.quizzes
  for all using (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = quizzes.course_id and c.teacher_id = auth.uid())
  )
  with check (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = quizzes.course_id and c.teacher_id = auth.uid())
  );

drop policy if exists "quiz_questions_authorized_read" on public.quiz_questions;
create policy "quiz_questions_authorized_read" on public.quiz_questions
  for select using (
    public.is_admin_user()
    or exists (
      select 1 from public.quizzes q
      join public.courses c on c.id = q.course_id
      where q.id = quiz_questions.quiz_id and c.teacher_id = auth.uid()
    )
    or exists (
      select 1 from public.quizzes q
      join public.enrollments e on e.course_id = q.course_id
      where q.id = quiz_questions.quiz_id and e.student_id = auth.uid()
    )
  );

drop policy if exists "quiz_attempts_student_or_teacher" on public.quiz_attempts;
create policy "quiz_attempts_student_or_teacher" on public.quiz_attempts
  for select using (
    student_id = auth.uid()
    or public.is_admin_user()
    or exists (
      select 1 from public.quizzes q
      join public.courses c on c.id = q.course_id
      where q.id = quiz_attempts.quiz_id and c.teacher_id = auth.uid()
    )
  );

drop policy if exists "quiz_attempts_student_insert" on public.quiz_attempts;
create policy "quiz_attempts_student_insert" on public.quiz_attempts
  for insert with check (student_id = auth.uid());

-- Assignments & submissions
drop policy if exists "assignments_authorized_read" on public.assignments;
create policy "assignments_authorized_read" on public.assignments
  for select using (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = assignments.course_id and c.teacher_id = auth.uid())
    or exists (select 1 from public.enrollments e where e.course_id = assignments.course_id and e.student_id = auth.uid())
  );

drop policy if exists "assignments_teacher_or_admin_write" on public.assignments;
create policy "assignments_teacher_or_admin_write" on public.assignments
  for all using (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = assignments.course_id and c.teacher_id = auth.uid())
  )
  with check (
    public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = assignments.course_id and c.teacher_id = auth.uid())
  );

drop policy if exists "assignment_submissions_select" on public.assignment_submissions;
create policy "assignment_submissions_select" on public.assignment_submissions
  for select using (
    student_id = auth.uid()
    or public.is_admin_user()
    or exists (
      select 1 from public.assignments a
      join public.courses c on c.id = a.course_id
      where a.id = assignment_submissions.assignment_id and c.teacher_id = auth.uid()
    )
  );

drop policy if exists "assignment_submissions_student_insert" on public.assignment_submissions;
create policy "assignment_submissions_student_insert" on public.assignment_submissions
  for insert with check (student_id = auth.uid());

-- Certificates, orders & financial ledger
drop policy if exists "certificates_owner_or_admin" on public.certificates;
create policy "certificates_owner_or_admin" on public.certificates
  for select using (student_id = auth.uid() or public.is_admin_user());

drop policy if exists "orders_owner_or_admin_select" on public.orders;
create policy "orders_owner_or_admin_select" on public.orders
  for select using (user_id = auth.uid() or public.is_admin_user());

drop policy if exists "orders_owner_insert" on public.orders;
create policy "orders_owner_insert" on public.orders
  for insert with check (user_id = auth.uid());

drop policy if exists "order_items_owner_or_admin" on public.order_items;
create policy "order_items_owner_or_admin" on public.order_items
  for select using (
    public.is_admin_user()
    or exists (select 1 from public.orders o where o.id = order_items.order_id and o.user_id = auth.uid())
  );

drop policy if exists "financial_ledger_teacher_or_admin" on public.financial_ledger;
create policy "financial_ledger_teacher_or_admin" on public.financial_ledger
  for select using (teacher_id = auth.uid() or public.is_admin_user());

-- Achievements
drop policy if exists "achievements_public_read" on public.achievements;
create policy "achievements_public_read" on public.achievements
  for select using (true);

drop policy if exists "student_achievements_owner_or_admin" on public.student_achievements;
create policy "student_achievements_owner_or_admin" on public.student_achievements
  for select using (student_id = auth.uid() or public.is_admin_user());

-- Flashcards
drop policy if exists "flashcard_decks_owner_all" on public.flashcard_decks;
create policy "flashcard_decks_owner_all" on public.flashcard_decks
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "flashcards_owner_all" on public.flashcards;
create policy "flashcards_owner_all" on public.flashcards
  for all using (
    exists (select 1 from public.flashcard_decks d where d.id = flashcards.deck_id and d.user_id = auth.uid())
  )
  with check (
    exists (select 1 from public.flashcard_decks d where d.id = flashcards.deck_id and d.user_id = auth.uid())
  );

drop policy if exists "flashcard_reviews_owner_all" on public.flashcard_reviews;
create policy "flashcard_reviews_owner_all" on public.flashcard_reviews
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Projects, comments & likes
drop policy if exists "projects_public_or_owner_read" on public.projects;
create policy "projects_public_or_owner_read" on public.projects
  for select using (visibility = 'public' or student_id = auth.uid() or public.is_admin_user());

drop policy if exists "projects_owner_write" on public.projects;
create policy "projects_owner_write" on public.projects
  for all using (student_id = auth.uid() or public.is_admin_user())
  with check (student_id = auth.uid() or public.is_admin_user());

drop policy if exists "project_comments_read" on public.project_comments;
create policy "project_comments_read" on public.project_comments
  for select using (
    exists (
      select 1 from public.projects p
      where p.id = project_comments.project_id
        and (p.visibility = 'public' or p.student_id = auth.uid() or public.is_admin_user())
    )
  );

drop policy if exists "project_comments_auth_insert" on public.project_comments;
create policy "project_comments_auth_insert" on public.project_comments
  for insert with check (author_id = auth.uid());

drop policy if exists "project_likes_read" on public.project_likes;
create policy "project_likes_read" on public.project_likes
  for select using (true);

drop policy if exists "project_likes_owner_write" on public.project_likes;
create policy "project_likes_owner_write" on public.project_likes
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Live meetings & whiteboards
drop policy if exists "live_meetings_auth_read" on public.live_meetings;
create policy "live_meetings_auth_read" on public.live_meetings
  for select using (auth.uid() is not null);

drop policy if exists "live_meetings_host_or_admin_write" on public.live_meetings;
create policy "live_meetings_host_or_admin_write" on public.live_meetings
  for all using (host_id = auth.uid() or public.is_admin_user())
  with check (host_id = auth.uid() or public.is_admin_user());

drop policy if exists "meeting_attendance_participant" on public.meeting_attendance;
create policy "meeting_attendance_participant" on public.meeting_attendance
  for select using (
    user_id = auth.uid()
    or public.is_admin_user()
    or exists (select 1 from public.live_meetings m where m.id = meeting_attendance.meeting_id and m.host_id = auth.uid())
  );

drop policy if exists "meeting_attendance_self_write" on public.meeting_attendance;
create policy "meeting_attendance_self_write" on public.meeting_attendance
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "whiteboards_owner_all" on public.whiteboards;
create policy "whiteboards_owner_all" on public.whiteboards
  for all using (owner_id = auth.uid() or public.is_admin_user())
  with check (owner_id = auth.uid() or public.is_admin_user());

-- Notifications, support tickets, moderation reports & CMS pages/revisions
drop policy if exists "notifications_owner_all" on public.notifications;
create policy "notifications_owner_all" on public.notifications
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "support_tickets_auth_or_public_insert" on public.support_tickets;
create policy "support_tickets_auth_or_public_insert" on public.support_tickets
  for insert with check (user_id is null or user_id = auth.uid());

drop policy if exists "support_tickets_owner_or_admin_select" on public.support_tickets;
create policy "support_tickets_owner_or_admin_select" on public.support_tickets
  for select using (user_id = auth.uid() or public.is_admin_user());

drop policy if exists "support_tickets_admin_update" on public.support_tickets;
create policy "support_tickets_admin_update" on public.support_tickets
  for update using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "moderation_reports_auth_insert" on public.moderation_reports;
create policy "moderation_reports_auth_insert" on public.moderation_reports
  for insert with check (reporter_id = auth.uid());

drop policy if exists "moderation_reports_admin_manage" on public.moderation_reports;
create policy "moderation_reports_admin_manage" on public.moderation_reports
  for all using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "cms_pages_public_read" on public.cms_pages;
create policy "cms_pages_public_read" on public.cms_pages
  for select using (status = 'published' or public.is_admin_user());

drop policy if exists "cms_pages_admin_write" on public.cms_pages;
create policy "cms_pages_admin_write" on public.cms_pages
  for all using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "cms_revisions_admin_all" on public.cms_revisions;
create policy "cms_revisions_admin_all" on public.cms_revisions
  for all using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "platform_settings_admin_all" on public.platform_settings;
create policy "platform_settings_admin_all" on public.platform_settings
  for all using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "roadmap_progress_owner_all" on public.roadmap_progress;
create policy "roadmap_progress_owner_all" on public.roadmap_progress
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 6. Seed default platform switches
insert into public.platform_settings (key, value_json, updated_at)
values
  ('registration_enabled', 'true'::jsonb, now()),
  ('maintenance_mode', 'false'::jsonb, now()),
  ('profanity_filter_enabled', 'true'::jsonb, now()),
  ('profanity_strict_evasion', 'true'::jsonb, now())
on conflict (key) do nothing;

notify pgrst, 'reload schema';

-- ============================================================
-- SOURCE: supabase/seed.sql
-- ============================================================
-- Structural, non-fake default records for EDU LEARN on Supabase PostgreSQL
-- Zero fake users, zero mock courses, zero fabricated statistics.

insert into public.categories (slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active)
values
  ('programming', 'البرمجة وعلوم الحاسب', 'Programming & CS', 'تطوير الويب والبرمجة وهياكل البيانات', 'Web development, coding, and data structures', 'Code2', 1, true),
  ('engineering', 'الهندسة والتصميم', 'Engineering & Design', 'الهندسة التطبيقية والتصميم الرقمي', 'Applied engineering and digital design', 'Compass', 2, true),
  ('science', 'العلوم والرياضيات', 'Science & Mathematics', 'الفيزياء والكيمياء والرياضيات', 'Physics, chemistry, and mathematics', 'FlaskConical', 3, true),
  ('languages', 'اللغات والتواصل', 'Languages & Communication', 'العربية والإنجليزية ومهارات العرض', 'Arabic, English, and communication skills', 'Languages', 4, true)
on conflict (slug) do nothing;

insert into public.achievements (code, title_ar, title_en, description_ar, description_en, xp_reward)
values
  ('first_lesson', 'الخطوة الأولى', 'First Step', 'أكمل درسك الأول على المنصة', 'Complete your first lesson on EDU LEARN', 25),
  ('quiz_master', 'متقن الاختبارات', 'Quiz Achiever', 'اجتز اختباراً بدرجة 80% أو أكثر', 'Pass a course quiz with 80% or higher', 50),
  ('project_builder', 'صانع المشاريع', 'Project Builder', 'انشر مشروعك الطلابي الأول', 'Publish your first student project', 60),
  ('flashcard_streak', 'ذاكرة متقدة', 'Active Reviewer', 'راجع 10 بطاقات تعليمية باستخدام التكرار المتباعد', 'Review 10 flashcards with spaced repetition', 40)
on conflict (code) do nothing;

insert into public.moderation_dictionary (term, language, severity)
values
  ('fuck', 'en', 'high'),
  ('shit', 'en', 'high'),
  ('idiot', 'en', 'low'),
  ('كلب', 'ar', 'medium'),
  ('حمار', 'ar', 'medium'),
  ('غبي', 'ar', 'low')
on conflict (term) do nothing;

insert into public.platform_settings (key, value_json)
values
  ('registration_enabled', 'true'::jsonb),
  ('maintenance_mode', 'false'::jsonb)
on conflict (key) do nothing;

insert into public.site_settings (
  id, site_name, site_description_ar, site_description_en, slogan_ar, slogan_en,
  logo_url, logo_width, logo_height, favicon_url,
  primary_color, secondary_color, accent_color, navy_color,
  default_theme, font_ar, font_en,
  footer_text_ar, footer_text_en, copyright_ar, copyright_en,
  registration_enabled, maintenance_mode
)
values (
  'default',
  'EDU LEARN',
  'منصة تعليمية تفاعلية متكاملة للطلاب والمعلمين وأولياء الأمور.',
  'A complete interactive learning platform for students, teachers, and parents.',
  'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  'Learn. Build. Grow. Shape Your Future.',
  '/assets/edulearn-logo.webp', 40, 40, '/assets/edulearn-logo.webp',
  '#1769FF', '#00A8FF', '#7547E8', '#071A3D',
  'light', 'Cairo', 'Plus Jakarta Sans',
  'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  'Learn. Build. Grow. Shape Your Future.',
  'EDU LEARN — منصة تعليمية رقمية متكاملة',
  'EDU LEARN — Digital Learning Platform',
  true, false
)
on conflict (id) do nothing;

insert into public.site_pages (slug, title_ar, title_en, description_ar, description_en, is_system, is_visible, sort_order)
values
  ('home', 'الرئيسية', 'Home', 'الصفحة الرئيسية لمنصة EDU LEARN', 'EDU LEARN landing page', true, true, 1),
  ('courses', 'الدورات', 'Courses', 'تصفح الدورات التعليمية المعتمدة', 'Browse published educational courses', true, true, 2),
  ('teachers', 'المعلمون', 'Teachers', 'تعرّف على المعلمين المعتمدين', 'Explore approved educators', true, true, 3),
  ('about', 'عن المنصة', 'About', 'رسالة ورؤية منصة EDU LEARN', 'About EDU LEARN platform', true, true, 4),
  ('faq', 'الأسئلة الشائعة', 'FAQ', 'إجابات حول استخدام المنصة', 'Frequently asked questions', true, true, 5),
  ('contact', 'تواصل معنا', 'Contact', 'إرسال تذكرة دعم أو استفسار', 'Contact platform support', true, true, 6)
on conflict (slug) do nothing;

insert into public.site_sections (
  page_slug, section_key, section_type, title_ar, title_en, subtitle_ar, subtitle_en,
  cta_label_ar, cta_label_en, cta_href, background_style, layout_variant, sort_order, is_visible
)
values
  ('home', 'hero', 'hero', 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.', 'Learn. Build. Grow. Shape Your Future.',
   'منصة تعليمية تفاعلية متكاملة تجمع بين الدورات المعتمدة والفصول المباشرة والتعلم النشط في بيئة آمنة.',
   'An integrated interactive learning platform combining verified courses, live classrooms, and active study tools.',
   'ابدأ التعلم الآن', 'Start Learning', '/courses', 'brand', 'split', 1, true),
  ('home', 'categories', 'categories_grid', 'تصفح التخصصات التعليمية', 'Explore Academic Disciplines',
   'مسارات واضحة تغطي المهارات الرقمية والهندسية والعلمية واللغوية.',
   'Structured categories covering coding, engineering, sciences, and languages.',
   'استكشف الدورات', 'Browse Courses', '/courses', 'default', 'grid', 2, true),
  ('home', 'courses', 'featured_courses', 'أحدث الدورات المنشورة', 'Latest Published Courses',
   'محتوى تعليمي حقيقي من قاعدة البيانات ينشره المعلمون وإدارة المنصة.',
   'Real database-driven courses published by approved educators and administrators.',
   'عرض جميع الدورات', 'View All Courses', '/courses', 'default', 'grid', 3, true),
  ('home', 'teachers', 'featured_teachers', 'المعلمون المعتمدون', 'Verified Educators',
   'نخبة من المعلمين المعتمدين بعد التحقق الأكاديمي.',
   'Verified educators approved through platform review.',
   'جميع المعلمين', 'All Educators', '/teachers', 'soft', 'grid', 4, true),
  ('home', 'features', 'platform_features', 'أدوات تعلم ذكية لكل دور', 'Smart Tools for Every Role',
   'لوحات مخصصة للطلاب والمعلمين وأولياء الأمور ومساعدي التدريس والإدارة.',
   'Tailored workspaces for students, teachers, parents, teaching assistants, and administrators.',
   'انضم مجاناً', 'Join Free', '/register', 'default', 'grid', 5, true),
  ('home', 'faq', 'faq_accordion', 'الأسئلة الشائعة', 'Frequently Asked Questions',
   'كل ما تحتاج معرفته حول التسجيل والدورات والأمان.',
   'Everything you need to know about registration, courses, and safety.',
   'تواصل معنا', 'Contact Support', '/contact', 'soft', 'stack', 6, true),
  ('home', 'cta', 'cta_banner', 'هل أنت مستعد لبدء رحلتك التعليمية؟', 'Ready to Start Your Learning Journey?',
   'سجّل حسابك الحقيقي الآن وابدأ في استكشاف الدورات والمسارات.',
   'Create your real account today and start exploring courses and career paths.',
   'إنشاء حساب جديد', 'Create Account', '/register', 'navy', 'centered', 7, true)
on conflict (page_slug, section_key) do nothing;

insert into public.site_content (content_key, group_name, element_type, value_ar, value_en)
values
  ('hero.badge', 'home', 'label', 'بيئة تعليمية حقيقية متصلة بقاعدة البيانات', 'Real Database-Driven Learning Platform'),
  ('hero.cta_primary', 'home', 'button', 'استكشف الدورات', 'Explore Courses'),
  ('hero.cta_secondary', 'home', 'button', 'إنشاء حساب', 'Create Account'),
  ('faq.items_json', 'faq', 'paragraph',
   '{"items":[{"id":"faq-1","qAr":"كيف أبدأ التسجيل في المنصة؟","aAr":"يمكنك إنشاء حساب جديد مجاناً خلال ثوانٍ من صفحة التسجيل واختيار دورك كطالب أو معلم أو ولي أمر.","qEn":"How do I register on EDU LEARN?","aEn":"Create your account in seconds on the registration page and select your role as a student, teacher, or parent."},{"id":"faq-2","qAr":"هل المحتوى والدورات حقيقية؟","aAr":"نعم، جميع الدورات والدروس والمسارات تُدار وتُنشر مباشرة عبر قاعدة بيانات المنصة.","qEn":"Are courses and lessons real?","aEn":"Yes, every course, lesson, and learning path is managed and published directly through the platform database."}]}',
   '{"items":[{"id":"faq-1","qAr":"كيف أبدأ التسجيل في المنصة؟","aAr":"يمكنك إنشاء حساب جديد مجاناً خلال ثوانٍ من صفحة التسجيل واختيار دورك كطالب أو معلم أو ولي أمر.","qEn":"How do I register on EDU LEARN?","aEn":"Create your account in seconds on the registration page and select your role as a student, teacher, or parent."},{"id":"faq-2","qAr":"هل المحتوى والدورات حقيقية؟","aAr":"نعم، جميع الدورات والدروس والمسارات تُدار وتُنشر مباشرة عبر قاعدة بيانات المنصة.","qEn":"Are courses and lessons real?","aEn":"Yes, every course, lesson, and learning path is managed and published directly through the platform database."}]}')
on conflict (content_key) do nothing;

insert into public.learning_paths (slug, title_ar, title_en, description_ar, description_en, interest_tags, prerequisites_ar, prerequisites_en, milestones_json, is_published, sort_order)
values
  ('fullstack-web', 'مهندس تطوير الويب الشامل', 'Full-Stack Web Engineer',
   'مسار عملي متكامل من أساسيات الويب وبناء الواجهات حتى قواعد البيانات والنشر السحابي.',
   'Hands-on track from web fundamentals and UI engineering to databases and cloud deployment.',
   array['coding', 'web'],
   array['إلمام أساسي باستخدام الحاسوب'],
   array['Basic computer literacy'],
   '[{"id":"fs-1","titleAr":"أساسيات HTML و CSS و JavaScript","titleEn":"HTML, CSS & JavaScript Foundations","durationWeeks":3},{"id":"fs-2","titleAr":"تطوير الواجهات باستخدام React و TypeScript","titleEn":"Frontend Engineering with React & TypeScript","durationWeeks":4},{"id":"fs-3","titleAr":"الخوادم وقواعد البيانات والنشر على Vercel","titleEn":"Backend APIs, PostgreSQL & Cloud Deployment","durationWeeks":4}]'::jsonb,
   true, 1)
on conflict (slug) do nothing;

notify pgrst, 'reload schema';
