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
