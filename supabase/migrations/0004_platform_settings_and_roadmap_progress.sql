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
