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
create policy "profiles_select_self_or_admin" on public.profiles
  for select using (id = auth.uid() or public.is_admin_user());

create policy "profiles_update_self_non_privileged" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and role = (select role from public.profiles where id = auth.uid()));

-- Privacy settings: owner only
create policy "privacy_owner_all" on public.privacy_settings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Friendship codes: strictly owner only (never exposed in public profile queries)
create policy "friendship_codes_owner_only" on public.friendship_codes
  for select using (user_id = auth.uid());

-- Courses: approved courses public, teacher owns drafts, admin sees all
create policy "courses_public_approved" on public.courses
  for select using (status = 'approved' or teacher_id = auth.uid() or public.is_admin_user());

create policy "courses_teacher_insert" on public.courses
  for insert with check (teacher_id = auth.uid());

-- XP Transactions: read-only for owner/parent/admin; inserts strictly server-side
create policy "xp_select_owner_or_admin" on public.xp_transactions
  for select using (user_id = auth.uid() or public.is_admin_user());

-- Messages: conversation members only
create policy "messages_member_select" on public.messages
  for select using (
    exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = messages.conversation_id and cm.user_id = auth.uid()
    )
  );

-- Audit logs: Super Admin only
create policy "audit_logs_super_admin" on public.audit_logs
  for select using (
    exists (select 1 from public.profiles where id = auth.uid() and role = 'super_admin')
  );
