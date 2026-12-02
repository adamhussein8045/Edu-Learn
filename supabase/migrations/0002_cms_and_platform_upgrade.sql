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
create policy "site_settings_public_read" on public.site_settings for select using (true);
create policy "site_pages_public_read" on public.site_pages for select using (is_visible = true and deleted_at is null);
create policy "site_sections_public_read" on public.site_sections for select using (is_visible = true and deleted_at is null);
create policy "site_content_public_read" on public.site_content for select using (deleted_at is null);
create policy "navigation_public_read" on public.navigation_items for select using (is_visible = true and deleted_at is null);
create policy "announcements_public_read" on public.announcements for select using (is_active = true and deleted_at is null);
create policy "media_public_read" on public.media_assets for select using (deleted_at is null);
create policy "categories_public_read" on public.categories for select using (is_active = true and deleted_at is null);
create policy "learning_paths_public_read" on public.learning_paths for select using (is_published = true and deleted_at is null);
create policy "course_reviews_public_read" on public.course_reviews for select using (is_approved = true or student_id = auth.uid() or public.is_admin_user());

-- Student-scoped policies
create policy "enrollments_student_read" on public.enrollments for select using (student_id = auth.uid() or public.is_admin_user());
create policy "enrollments_student_insert" on public.enrollments for insert with check (student_id = auth.uid());
create policy "lesson_progress_student_all" on public.lesson_progress for all using (student_id = auth.uid()) with check (student_id = auth.uid());
create policy "course_reviews_student_write" on public.course_reviews for insert with check (student_id = auth.uid());
create policy "course_reviews_student_update" on public.course_reviews for update using (student_id = auth.uid()) with check (student_id = auth.uid());

-- Lessons & resources read (free preview, enrolled, owner, or admin)
create policy "lessons_authorized_read" on public.lessons for select using (
  deleted_at is null and (
    is_free_preview = true
    or public.is_admin_user()
    or exists (select 1 from public.courses c where c.id = lessons.course_id and c.teacher_id = auth.uid())
    or exists (select 1 from public.enrollments e where e.course_id = lessons.course_id and e.student_id = auth.uid())
  )
);

create policy "course_resources_authorized_read" on public.course_resources for select using (
  public.is_admin_user()
  or exists (select 1 from public.courses c where c.id = course_resources.course_id and c.teacher_id = auth.uid())
  or exists (select 1 from public.enrollments e where e.course_id = course_resources.course_id and e.student_id = auth.uid())
);

-- Admin / Super Admin Write Policies
create policy "admin_manage_site_settings" on public.site_settings for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_site_pages" on public.site_pages for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_site_sections" on public.site_sections for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_site_content" on public.site_content for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_navigation" on public.navigation_items for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_announcements" on public.announcements for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_media" on public.media_assets for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_revisions" on public.content_revisions for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_categories" on public.categories for all using (public.is_admin_user()) with check (public.is_admin_user());
create policy "admin_manage_learning_paths" on public.learning_paths for all using (public.is_admin_user()) with check (public.is_admin_user());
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

create policy "edulearn_media_public_read" on storage.objects
  for select using (bucket_id = 'edulearn-media');

create policy "edulearn_media_admin_write" on storage.objects
  for insert with check (bucket_id = 'edulearn-media' and public.is_admin_user());

create policy "edulearn_media_admin_delete" on storage.objects
  for delete using (bucket_id = 'edulearn-media' and public.is_admin_user());
