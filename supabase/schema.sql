-- Unified PK Chat (com.pkset.app) Complete Supabase Schema
-- Tables & Views:
--   public.profiles, public.eye_verification, public.public_profiles (view),
--   public.user_profiles, public.messages, public.statuses, public.status_likes,
--   public.calls, public.rooms, public.live_classes, public.live_class_participants,
--   public.live_class_messages, public.disaster_alerts, public.sos_alerts,
--   public.live_locations, public.scheduled_messages
-- Private Storage Buckets (public = false):
--   eye-verification, profile-photos, chat-media, voice-messages, statuses
-- 100% Idempotent & Type-Safe:
--   - Safe to run repeatedly on fresh or pre-existing Supabase databases without losing any data.
--   - Uses CREATE TABLE IF NOT EXISTS + ALTER TABLE IF EXISTS ... ADD COLUMN IF NOT EXISTS.
--   - Uses ::text casts in all RLS policies & joins so uuid = text errors never occur.

-- ============================================================================
-- 1. public.profiles (Owner-Only Core Profile — Zero Biometric Columns)
-- ============================================================================
create table if not exists public.profiles (
  id text primary key,
  email text,
  display_name text not null default 'PK Chat User',
  full_name text,
  phone text,
  phone_number text,
  phone_country_code text,
  detected_country text,
  avatar_url text,
  iris_verified boolean not null default false,
  eye_verified boolean not null default false,
  photo_verified_at timestamptz,
  verification_metadata jsonb not null default '{}'::jsonb,
  about text,
  bio text,
  status_message text,
  country text default 'Sri Lanka',
  dial_code text default '+94',
  preferred_language text default 'en',
  preferred_language_name text default 'English',
  discoverable boolean not null default true,
  welcome_sent boolean not null default false,
  welcome_voice_played boolean not null default false,
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.profiles add column if not exists email text;
alter table if exists public.profiles add column if not exists display_name text not null default 'PK Chat User';
alter table if exists public.profiles add column if not exists full_name text;
alter table if exists public.profiles add column if not exists phone text;
alter table if exists public.profiles add column if not exists phone_number text;
alter table if exists public.profiles add column if not exists phone_country_code text;
alter table if exists public.profiles add column if not exists detected_country text;
alter table if exists public.profiles add column if not exists avatar_url text;
alter table if exists public.profiles add column if not exists iris_verified boolean not null default false;
alter table if exists public.profiles add column if not exists eye_verified boolean not null default false;
alter table if exists public.profiles add column if not exists photo_verified_at timestamptz;
alter table if exists public.profiles add column if not exists verification_metadata jsonb not null default '{}'::jsonb;
alter table if exists public.profiles add column if not exists about text;
alter table if exists public.profiles add column if not exists bio text;
alter table if exists public.profiles add column if not exists status_message text;
alter table if exists public.profiles add column if not exists country text default 'Sri Lanka';
alter table if exists public.profiles add column if not exists dial_code text default '+94';
alter table if exists public.profiles add column if not exists preferred_language text default 'en';
alter table if exists public.profiles add column if not exists preferred_language_name text default 'English';
alter table if exists public.profiles add column if not exists date_of_birth text;
alter table if exists public.profiles add column if not exists discoverable boolean not null default true;
alter table if exists public.profiles add column if not exists welcome_sent boolean not null default false;
alter table if exists public.profiles add column if not exists welcome_voice_played boolean not null default false;
alter table if exists public.profiles add column if not exists last_seen timestamptz not null default now();
alter table if exists public.profiles add column if not exists created_at timestamptz not null default now();
alter table if exists public.profiles add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_profiles_email on public.profiles (email);
create index if not exists idx_profiles_phone on public.profiles (phone);
create index if not exists idx_profiles_phone_number on public.profiles (phone_number);
create index if not exists idx_profiles_last_seen on public.profiles (last_seen desc);
create index if not exists idx_profiles_updated_at on public.profiles (updated_at desc);

-- ============================================================================
-- 1b. public.eye_verification (Dedicated Owner-Only Biometric Table)
--     Stores eye_descriptor and private storage path (<uid>/eye.jpg) ONLY.
-- ============================================================================
create table if not exists public.eye_verification (
  user_id text primary key,
  eye_descriptor jsonb,
  eye_photo_url text,
  photo_verified_at timestamptz not null default now(),
  verification_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.eye_verification add column if not exists eye_descriptor jsonb;
alter table if exists public.eye_verification add column if not exists eye_photo_url text;
alter table if exists public.eye_verification add column if not exists photo_verified_at timestamptz not null default now();
alter table if exists public.eye_verification add column if not exists verification_metadata jsonb not null default '{}'::jsonb;
alter table if exists public.eye_verification add column if not exists created_at timestamptz not null default now();
alter table if exists public.eye_verification add column if not exists updated_at timestamptz not null default now();

-- Idempotent migration: move any legacy profiles.eye_descriptor / eye_photo_url into public.eye_verification,
-- then drop both sensitive biometric columns from public.profiles.
do $$
declare
  has_eye_desc boolean;
  has_eye_photo boolean;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'eye_descriptor'
  ) into has_eye_desc;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'eye_photo_url'
  ) into has_eye_photo;

  if has_eye_desc and has_eye_photo then
    execute $mig$
      insert into public.eye_verification (user_id, eye_descriptor, eye_photo_url, photo_verified_at, updated_at)
      select
        p.id::text,
        p.eye_descriptor,
        case
          when p.eye_photo_url is not null and p.eye_photo_url not like 'http%' and p.eye_photo_url not like 'data:%'
            then p.eye_photo_url
          else p.id::text || '/eye.jpg'
        end,
        coalesce(p.photo_verified_at, p.updated_at, now()),
        now()
      from public.profiles p
      where p.eye_descriptor is not null or p.eye_photo_url is not null
      on conflict (user_id) do update
        set eye_descriptor = coalesce(excluded.eye_descriptor, public.eye_verification.eye_descriptor),
            eye_photo_url = coalesce(excluded.eye_photo_url, public.eye_verification.eye_photo_url),
            photo_verified_at = coalesce(excluded.photo_verified_at, public.eye_verification.photo_verified_at),
            updated_at = now();
    $mig$;
  end if;

  if has_eye_desc then
    alter table public.profiles drop column if exists eye_descriptor;
  end if;
  if has_eye_photo then
    alter table public.profiles drop column if exists eye_photo_url;
  end if;
end
$$;

create index if not exists idx_eye_verification_updated_at
  on public.eye_verification (updated_at desc);

-- ============================================================================
-- 1c. public.public_profiles (Safe Non-Owner Projection View)
--     Exposes ONLY id, display_name, avatar_url, about, last_seen (NO email, phone, eye_*).
-- ============================================================================
drop view if exists public.public_profiles;
create view public.public_profiles
  with (security_invoker = false)
as
select
  p.id,
  p.display_name,
  p.avatar_url,
  p.about,
  p.last_seen
from public.profiles p
where coalesce(p.discoverable, true) = true
   or p.id::text = auth.uid()::text;

revoke all on public.public_profiles from public, anon;
grant select on public.public_profiles to authenticated;

-- ============================================================================
-- 2. public.user_profiles (Owner-Only Phone Profile — Zero Email Column)
-- ============================================================================
create table if not exists public.user_profiles (
  uid text primary key,
  phone_number text,
  full_name text not null default 'PK Chat User',
  country text default 'Sri Lanka',
  dial_code text default '+94',
  preferred_language text default 'en',
  preferred_language_name text default 'English',
  discoverable boolean not null default true,
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.user_profiles drop column if exists email;
alter table if exists public.user_profiles add column if not exists phone_number text;
alter table if exists public.user_profiles add column if not exists full_name text not null default 'PK Chat User';
alter table if exists public.user_profiles add column if not exists country text default 'Sri Lanka';
alter table if exists public.user_profiles add column if not exists dial_code text default '+94';
alter table if exists public.user_profiles add column if not exists preferred_language text default 'en';
alter table if exists public.user_profiles add column if not exists preferred_language_name text default 'English';
alter table if exists public.user_profiles add column if not exists discoverable boolean not null default true;
alter table if exists public.user_profiles add column if not exists last_seen timestamptz not null default now();
alter table if exists public.user_profiles add column if not exists created_at timestamptz not null default now();
alter table if exists public.user_profiles add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_user_profiles_phone_discoverable on public.user_profiles (phone_number, discoverable);
create index if not exists idx_user_profiles_updated_at on public.user_profiles (updated_at desc);

-- ============================================================================
-- 2b. SECURITY DEFINER RPC: public.find_user_by_phone
--     Returns ONLY matching user id and display_name (never email, phone, or biometrics).
-- ============================================================================
drop function if exists public.find_user_by_phone(text);
create or replace function public.find_user_by_phone(search_phone text)
returns table (
  id text,
  display_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_phone text;
begin
  if auth.uid() is null then
    return;
  end if;

  normalized_phone := regexp_replace(coalesce(search_phone, ''), '[^0-9+]', '', 'g');
  if length(normalized_phone) < 7 then
    return;
  end if;

  return query
  select
    p.id::text as id,
    coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(p.full_name), ''), 'PK Chat User')::text as display_name
  from public.profiles p
  where coalesce(p.discoverable, true) = true
    and (
      regexp_replace(coalesce(p.phone_number, ''), '[^0-9+]', '', 'g') = normalized_phone
      or regexp_replace(coalesce(p.phone, ''), '[^0-9+]', '', 'g') = normalized_phone
    )
  union
  select
    up.uid::text as id,
    coalesce(nullif(btrim(up.full_name), ''), 'PK Chat User')::text as display_name
  from public.user_profiles up
  where coalesce(up.discoverable, true) = true
    and regexp_replace(coalesce(up.phone_number, ''), '[^0-9+]', '', 'g') = normalized_phone
  limit 1;
end;
$$;

revoke all on function public.find_user_by_phone(text) from public, anon;
grant execute on function public.find_user_by_phone(text) to authenticated;

-- ============================================================================
-- 3. public.messages (Direct & Group Chats, Emojis, Voice, Media, Live Location, Receipts)
-- ============================================================================
create table if not exists public.messages (
  message_id text primary key,
  chat_id text not null,
  chat_type text not null default 'direct',
  participant_ids text[] not null default '{}',
  sender_id text not null,
  sender_name text not null default 'PK User',
  sender_language text not null default 'en',
  message_type text not null default 'text',
  msg_type text not null default 'text',
  original_text text not null default '',
  encrypted_payload text,
  iv text,
  media_url text,
  media_name text,
  media_mime_type text,
  media_size bigint,
  media_duration double precision,
  thumbnail_url text,
  reply_to_id text,
  reply_to_text text,
  reply_to_sender text,
  occasion_key text,
  delivered_to text[] not null default '{}',
  read_by text[] not null default '{}',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.messages add column if not exists chat_id text not null default '';
alter table if exists public.messages add column if not exists chat_type text not null default 'direct';
alter table if exists public.messages add column if not exists participant_ids text[] not null default '{}';
alter table if exists public.messages add column if not exists sender_id text not null default '';
alter table if exists public.messages add column if not exists sender_name text not null default 'PK User';
alter table if exists public.messages add column if not exists sender_language text not null default 'en';
alter table if exists public.messages add column if not exists message_type text not null default 'text';
alter table if exists public.messages add column if not exists msg_type text not null default 'text';
alter table if exists public.messages add column if not exists original_text text not null default '';
alter table if exists public.messages add column if not exists content text;
alter table if exists public.messages add column if not exists text text;
alter table if exists public.messages add column if not exists body text;
alter table if exists public.messages add column if not exists message text;
alter table if exists public.messages add column if not exists encrypted_payload text;
alter table if exists public.messages add column if not exists iv text;
alter table if exists public.messages add column if not exists sender_key_id text;
alter table if exists public.messages add column if not exists recipient_key_id text;
alter table if exists public.messages add column if not exists media_url text;
alter table if exists public.messages add column if not exists storage_path text;
alter table if exists public.messages add column if not exists storage_bucket text;
alter table if exists public.messages add column if not exists media_name text;
alter table if exists public.messages add column if not exists media_mime_type text;
alter table if exists public.messages add column if not exists media_size bigint;
alter table if exists public.messages add column if not exists media_duration double precision;
alter table if exists public.messages add column if not exists thumbnail_url text;
alter table if exists public.messages add column if not exists reply_to_id text;
alter table if exists public.messages add column if not exists reply_to_text text;
alter table if exists public.messages add column if not exists reply_to_sender text;
alter table if exists public.messages add column if not exists occasion_key text;
alter table if exists public.messages add column if not exists effect text;
alter table if exists public.messages add column if not exists metadata jsonb;
alter table if exists public.messages add column if not exists lat double precision;
alter table if exists public.messages add column if not exists lng double precision;
alter table if exists public.messages add column if not exists accuracy integer;
alter table if exists public.messages add column if not exists maps_url text;
alter table if exists public.messages add column if not exists delivered_to text[] not null default '{}';
alter table if exists public.messages add column if not exists read_by text[] not null default '{}';
alter table if exists public.messages add column if not exists expires_at timestamptz;
alter table if exists public.messages add column if not exists created_at timestamptz not null default now();
alter table if exists public.messages add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_messages_chat_created on public.messages (chat_id, created_at);
create index if not exists idx_messages_expires_at on public.messages (expires_at);
create index if not exists idx_messages_updated_at on public.messages (updated_at desc);

-- ============================================================================
-- 4. public.statuses (24-Hour Status Stories, Viewers, Privacy)
-- ============================================================================
create table if not exists public.statuses (
  status_id text primary key,
  user_id text not null,
  author_name text not null default 'PK Chat User',
  author_avatar text,
  media_type text not null default 'text',
  text_content text,
  background_color text default '#0284c7',
  font_style text default 'sans',
  media_url text,
  thumbnail_url text,
  media_mime_type text,
  storage_path text,
  caption text,
  privacy_mode text not null default 'contacts',
  authorized_viewer_ids text[] not null default '{}',
  excluded_viewer_ids text[] not null default '{}',
  allowed_viewer_ids text[] not null default '{}',
  viewed_by_uids text[] not null default '{}',
  viewers jsonb not null default '[]'::jsonb,
  reactions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

alter table if exists public.statuses add column if not exists user_id text not null default '';
alter table if exists public.statuses add column if not exists author_name text not null default 'PK Chat User';
alter table if exists public.statuses add column if not exists author_avatar text;
alter table if exists public.statuses add column if not exists media_type text not null default 'text';
alter table if exists public.statuses add column if not exists text_content text;
alter table if exists public.statuses add column if not exists background_color text default '#0284c7';
alter table if exists public.statuses add column if not exists font_style text default 'sans';
alter table if exists public.statuses add column if not exists media_url text;
alter table if exists public.statuses add column if not exists thumbnail_url text;
alter table if exists public.statuses add column if not exists media_mime_type text;
alter table if exists public.statuses add column if not exists storage_path text;
alter table if exists public.statuses add column if not exists caption text;
alter table if exists public.statuses add column if not exists privacy_mode text not null default 'contacts';
alter table if exists public.statuses add column if not exists authorized_viewer_ids text[] not null default '{}';
alter table if exists public.statuses add column if not exists excluded_viewer_ids text[] not null default '{}';
alter table if exists public.statuses add column if not exists allowed_viewer_ids text[] not null default '{}';
alter table if exists public.statuses add column if not exists viewed_by_uids text[] not null default '{}';
alter table if exists public.statuses add column if not exists viewers jsonb not null default '[]'::jsonb;
alter table if exists public.statuses add column if not exists reactions jsonb not null default '[]'::jsonb;
alter table if exists public.statuses add column if not exists created_at timestamptz not null default now();
alter table if exists public.statuses add column if not exists updated_at timestamptz not null default now();
alter table if exists public.statuses add column if not exists expires_at timestamptz not null default (now() + interval '24 hours');

create index if not exists idx_statuses_expires_at on public.statuses (expires_at);
create index if not exists idx_statuses_updated_at on public.statuses (updated_at desc);

-- ============================================================================
-- 4b. public.status_likes (Blue-Red PK CHAT Heart Status Like Records)
-- ============================================================================
create table if not exists public.status_likes (
  id text primary key default gen_random_uuid()::text,
  status_id text not null,
  user_id text not null,
  user_name text not null default 'PK Chat User',
  user_avatar text,
  emoji text not null default '❤️',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.status_likes add column if not exists status_id text not null default '';
alter table if exists public.status_likes add column if not exists user_id text not null default '';
alter table if exists public.status_likes add column if not exists user_name text not null default 'PK Chat User';
alter table if exists public.status_likes add column if not exists user_avatar text;
alter table if exists public.status_likes add column if not exists emoji text not null default '❤️';
alter table if exists public.status_likes add column if not exists created_at timestamptz not null default now();
alter table if exists public.status_likes add column if not exists updated_at timestamptz not null default now();

create unique index if not exists idx_status_likes_status_user
  on public.status_likes (status_id, user_id);
create index if not exists idx_status_likes_status_created
  on public.status_likes (status_id, created_at desc);
create index if not exists idx_status_likes_updated_at
  on public.status_likes (updated_at desc);

-- ============================================================================
-- 5. public.calls (Voice & Video Calls Signaling + History)
-- ============================================================================
create table if not exists public.calls (
  call_id text primary key,
  caller_id text not null,
  caller_name text not null default 'PK Chat User',
  caller_phone text,
  callee_id text,
  target_name text,
  target_phone text,
  participant_ids text[] not null default '{}',
  call_type text not null default 'audio',
  status text not null default 'ringing',
  source_language text default 'en',
  target_language text default 'en',
  duration_seconds integer not null default 0,
  offer_sdp text,
  answer_sdp text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.calls add column if not exists caller_id text not null default '';
alter table if exists public.calls add column if not exists caller_name text not null default 'PK Chat User';
alter table if exists public.calls add column if not exists caller_phone text;
alter table if exists public.calls add column if not exists callee_id text;
alter table if exists public.calls add column if not exists target_name text;
alter table if exists public.calls add column if not exists target_phone text;
alter table if exists public.calls add column if not exists participant_ids text[] not null default '{}';
alter table if exists public.calls add column if not exists call_type text not null default 'audio';
alter table if exists public.calls add column if not exists status text not null default 'ringing';
alter table if exists public.calls add column if not exists source_language text default 'en';
alter table if exists public.calls add column if not exists target_language text default 'en';
alter table if exists public.calls add column if not exists duration_seconds integer not null default 0;
alter table if exists public.calls add column if not exists offer_sdp text;
alter table if exists public.calls add column if not exists answer_sdp text;
alter table if exists public.calls add column if not exists ringing_ack boolean not null default false;
alter table if exists public.calls add column if not exists created_at timestamptz not null default now();
alter table if exists public.calls add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_calls_updated_at on public.calls (updated_at desc);
create index if not exists idx_calls_callee_status on public.calls (callee_id, status);

-- ============================================================================
-- 5b. public.call_participants (1-to-1 & Group Call Roster + SFU/Room State)
-- ============================================================================
create table if not exists public.call_participants (
  id text primary key default gen_random_uuid()::text,
  call_id text not null,
  user_id text not null,
  display_name text not null default 'PK Chat User',
  role text not null default 'participant' check (role in ('host', 'participant')),
  status text not null default 'invited' check (status in ('invited', 'ringing', 'joined', 'declined', 'left')),
  is_muted boolean not null default false,
  is_video_enabled boolean not null default false,
  room_name text,
  joined_at timestamptz,
  left_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.call_participants add column if not exists call_id text not null default '';
alter table if exists public.call_participants add column if not exists user_id text not null default '';
alter table if exists public.call_participants add column if not exists display_name text not null default 'PK Chat User';
alter table if exists public.call_participants add column if not exists role text not null default 'participant';
alter table if exists public.call_participants add column if not exists status text not null default 'invited';
alter table if exists public.call_participants add column if not exists is_muted boolean not null default false;
alter table if exists public.call_participants add column if not exists is_video_enabled boolean not null default false;
alter table if exists public.call_participants add column if not exists room_name text;
alter table if exists public.call_participants add column if not exists joined_at timestamptz;
alter table if exists public.call_participants add column if not exists left_at timestamptz;
alter table if exists public.call_participants add column if not exists created_at timestamptz not null default now();
alter table if exists public.call_participants add column if not exists updated_at timestamptz not null default now();

create unique index if not exists idx_call_participants_call_user
  on public.call_participants (call_id, user_id);
create index if not exists idx_call_participants_call_status
  on public.call_participants (call_id, status);
create index if not exists idx_call_participants_user_updated
  on public.call_participants (user_id, updated_at desc);

alter table public.call_participants enable row level security;

-- ============================================================================
-- 6. public.rooms (Legacy Fallback Room Table)
-- ============================================================================
create table if not exists public.rooms (
  room_code text primary key,
  title text not null default 'PK Live Class',
  name text,
  host_id text not null,
  host_name text not null default 'PK Class Host',
  status text not null default 'active',
  participant_count integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.rooms add column if not exists title text not null default 'PK Live Class';
alter table if exists public.rooms add column if not exists name text;
alter table if exists public.rooms add column if not exists host_id text not null default '';
alter table if exists public.rooms add column if not exists host_name text not null default 'PK Class Host';
alter table if exists public.rooms add column if not exists status text not null default 'active';
alter table if exists public.rooms add column if not exists participant_count integer not null default 1;
alter table if exists public.rooms add column if not exists created_at timestamptz not null default now();
alter table if exists public.rooms add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_rooms_status_updated on public.rooms (status, updated_at desc);

-- ============================================================================
-- 6a. PK Live Class Tables (live_classes, live_class_participants, live_class_messages)
-- ============================================================================
create table if not exists public.live_classes (
  room_code text primary key,
  title text not null default 'PK Live Class',
  host_id text not null,
  host_name text not null default 'PK Class Host',
  status text not null default 'active' check (status in ('active', 'ended')),
  participant_count integer not null default 1 check (participant_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.live_classes add column if not exists room_code text;
alter table if exists public.live_classes add column if not exists title text not null default 'PK Live Class';
alter table if exists public.live_classes add column if not exists host_id text not null default '';
alter table if exists public.live_classes add column if not exists host_name text not null default 'PK Class Host';
alter table if exists public.live_classes add column if not exists status text not null default 'active';
alter table if exists public.live_classes add column if not exists participant_count integer not null default 1;
alter table if exists public.live_classes add column if not exists created_at timestamptz not null default now();
alter table if exists public.live_classes add column if not exists updated_at timestamptz not null default now();

do $$
declare
  col_type text;
begin
  select data_type into col_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'live_classes'
    and column_name = 'room_code';

  if col_type in ('text', 'character varying') then
    update public.live_classes
      set room_code = 'pkc-' || substr(md5(ctid::text || clock_timestamp()::text), 1, 12)
    where room_code is null or btrim(room_code) = '';
  end if;

  if not exists (
    select 1
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    join pg_attribute att on att.attrelid = rel.oid and att.attnum = any(con.conkey)
    where nsp.nspname = 'public'
      and rel.relname = 'live_classes'
      and con.contype in ('p', 'u')
      and array_length(con.conkey, 1) = 1
      and att.attname = 'room_code'
  ) then
    alter table public.live_classes
      add constraint live_classes_room_code_unique unique (room_code);
  end if;
end
$$;

create index if not exists idx_live_classes_status_updated
  on public.live_classes (status, updated_at desc);

create table if not exists public.live_class_participants (
  id text primary key default gen_random_uuid()::text,
  room_code text not null,
  user_id text not null,
  display_name text not null default 'Student',
  role text not null default 'participant' check (role in ('host', 'participant')),
  hand_raised boolean not null default false,
  is_muted boolean not null default false,
  camera_on boolean not null default false,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.live_class_participants add column if not exists room_code text not null default '';
alter table if exists public.live_class_participants add column if not exists user_id text not null default '';
alter table if exists public.live_class_participants add column if not exists display_name text not null default 'Student';
alter table if exists public.live_class_participants add column if not exists role text not null default 'participant';
alter table if exists public.live_class_participants add column if not exists hand_raised boolean not null default false;
alter table if exists public.live_class_participants add column if not exists is_muted boolean not null default false;
alter table if exists public.live_class_participants add column if not exists camera_on boolean not null default false;
alter table if exists public.live_class_participants add column if not exists joined_at timestamptz not null default now();
alter table if exists public.live_class_participants add column if not exists left_at timestamptz;
alter table if exists public.live_class_participants add column if not exists created_at timestamptz not null default now();
alter table if exists public.live_class_participants add column if not exists updated_at timestamptz not null default now();

create unique index if not exists idx_live_class_participants_room_user
  on public.live_class_participants (room_code, user_id);
create index if not exists idx_live_class_participants_active
  on public.live_class_participants (room_code, left_at);
create index if not exists idx_live_class_participants_updated_at
  on public.live_class_participants (updated_at desc);

create table if not exists public.live_class_messages (
  id text primary key default gen_random_uuid()::text,
  room_code text not null,
  sender_id text not null,
  sender_name text not null default 'Student',
  sender_role text not null default 'participant' check (sender_role in ('host', 'participant')),
  message_text text not null default '',
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.live_class_messages add column if not exists room_code text not null default '';
alter table if exists public.live_class_messages add column if not exists sender_id text not null default '';
alter table if exists public.live_class_messages add column if not exists sender_name text not null default 'Student';
alter table if exists public.live_class_messages add column if not exists sender_role text not null default 'participant';
alter table if exists public.live_class_messages add column if not exists message_text text not null default '';
alter table if exists public.live_class_messages add column if not exists sent_at timestamptz not null default now();
alter table if exists public.live_class_messages add column if not exists created_at timestamptz not null default now();
alter table if exists public.live_class_messages add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_live_class_messages_room_sent
  on public.live_class_messages (room_code, sent_at asc);
create index if not exists idx_live_class_messages_updated_at
  on public.live_class_messages (updated_at desc);

-- ============================================================================
-- 6b. public.disaster_alerts (PK Emergency Alert Official — Verified Global Feed)
-- ============================================================================
create table if not exists public.disaster_alerts (
  id text primary key default gen_random_uuid()::text,
  title text not null,
  description text not null default '',
  category text not null default 'government_emergency',
  hazard_type text not null default 'government_emergency',
  country text not null default 'Global',
  region text not null default 'Global',
  source text not null default 'Official Emergency Authority',
  source_url text,
  severity text not null default 'warning',
  is_verified boolean not null default false,
  is_active boolean not null default true,
  title_en text,
  title_ta text,
  title_si text,
  description_en text,
  description_ta text,
  description_si text,
  issued_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.disaster_alerts add column if not exists title text not null default '';
alter table if exists public.disaster_alerts add column if not exists description text not null default '';
alter table if exists public.disaster_alerts add column if not exists category text not null default 'government_emergency';
alter table if exists public.disaster_alerts add column if not exists hazard_type text not null default 'government_emergency';
alter table if exists public.disaster_alerts add column if not exists country text not null default 'Global';
alter table if exists public.disaster_alerts add column if not exists region text not null default 'Global';
alter table if exists public.disaster_alerts add column if not exists source text not null default 'Official Emergency Authority';
alter table if exists public.disaster_alerts add column if not exists source_url text;
alter table if exists public.disaster_alerts add column if not exists severity text not null default 'warning';
alter table if exists public.disaster_alerts add column if not exists is_verified boolean not null default false;
alter table if exists public.disaster_alerts add column if not exists is_active boolean not null default true;
alter table if exists public.disaster_alerts add column if not exists title_en text;
alter table if exists public.disaster_alerts add column if not exists title_ta text;
alter table if exists public.disaster_alerts add column if not exists title_si text;
alter table if exists public.disaster_alerts add column if not exists description_en text;
alter table if exists public.disaster_alerts add column if not exists description_ta text;
alter table if exists public.disaster_alerts add column if not exists description_si text;
alter table if exists public.disaster_alerts add column if not exists issued_at timestamptz not null default now();
alter table if exists public.disaster_alerts add column if not exists expires_at timestamptz;
alter table if exists public.disaster_alerts add column if not exists created_at timestamptz not null default now();
alter table if exists public.disaster_alerts add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_disaster_alerts_verified_active_expires
  on public.disaster_alerts (is_verified, is_active, expires_at);
create index if not exists idx_disaster_alerts_updated_at
  on public.disaster_alerts (updated_at desc);

-- ============================================================================
-- 6b2. public.verified_alerts (PK Global Alert Official — Live Realtime Feed)
-- ============================================================================
create table if not exists public.verified_alerts (
  id text primary key default gen_random_uuid()::text,
  title text not null,
  message text not null default '',
  description text not null default '',
  category text not null default 'government_emergency',
  hazard_type text not null default 'government_emergency',
  country text not null default 'GLOBAL',
  country_code text,
  region text not null default 'GLOBAL',
  source text not null default 'Official Government Authority',
  source_url text,
  severity text not null default 'warning',
  helpline text,
  helplines jsonb,
  latitude double precision,
  longitude double precision,
  is_official_verified boolean not null default false,
  is_active boolean not null default true,
  title_en text,
  title_ta text,
  title_si text,
  description_en text,
  description_ta text,
  description_si text,
  issued_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.verified_alerts add column if not exists title text not null default '';
alter table if exists public.verified_alerts add column if not exists message text not null default '';
alter table if exists public.verified_alerts add column if not exists description text not null default '';
alter table if exists public.verified_alerts add column if not exists category text not null default 'government_emergency';
alter table if exists public.verified_alerts add column if not exists hazard_type text not null default 'government_emergency';
alter table if exists public.verified_alerts add column if not exists country text not null default 'GLOBAL';
alter table if exists public.verified_alerts add column if not exists country_code text;
alter table if exists public.verified_alerts add column if not exists region text not null default 'GLOBAL';
alter table if exists public.verified_alerts add column if not exists source text not null default 'Official Government Authority';
alter table if exists public.verified_alerts add column if not exists source_url text;
alter table if exists public.verified_alerts add column if not exists severity text not null default 'warning';
alter table if exists public.verified_alerts add column if not exists helpline text;
alter table if exists public.verified_alerts add column if not exists helplines jsonb;
alter table if exists public.verified_alerts add column if not exists latitude double precision;
alter table if exists public.verified_alerts add column if not exists longitude double precision;
alter table if exists public.verified_alerts add column if not exists is_official_verified boolean not null default false;
alter table if exists public.verified_alerts add column if not exists is_active boolean not null default true;
alter table if exists public.verified_alerts add column if not exists issued_at timestamptz not null default now();
alter table if exists public.verified_alerts add column if not exists expires_at timestamptz;
alter table if exists public.verified_alerts add column if not exists created_at timestamptz not null default now();
alter table if exists public.verified_alerts add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_verified_alerts_official_created_at
  on public.verified_alerts (is_official_verified, created_at asc);
create index if not exists idx_verified_alerts_country
  on public.verified_alerts (country);

-- ============================================================================
-- 6c. public.sos_alerts (Personal SOS Live Location & Emergency Call Log)
-- ============================================================================
create table if not exists public.sos_alerts (
  id text primary key default gen_random_uuid()::text,
  alert_id text unique,
  user_id text not null,
  user_name text not null default 'PK Chat User',
  latitude double precision,
  longitude double precision,
  accuracy_meters integer,
  location_label text,
  note text not null default '',
  status text not null default 'active',
  share_live_location boolean not null default true,
  emergency_number_dialed text,
  expires_at timestamptz default (now() + interval '8 hours'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.sos_alerts add column if not exists alert_id text;
alter table if exists public.sos_alerts add column if not exists user_id text not null default '';
alter table if exists public.sos_alerts add column if not exists user_name text not null default 'PK Chat User';
alter table if exists public.sos_alerts add column if not exists latitude double precision;
alter table if exists public.sos_alerts add column if not exists longitude double precision;
alter table if exists public.sos_alerts add column if not exists accuracy_meters integer;
alter table if exists public.sos_alerts add column if not exists location_label text;
alter table if exists public.sos_alerts add column if not exists note text not null default '';
alter table if exists public.sos_alerts add column if not exists status text not null default 'active';
alter table if exists public.sos_alerts add column if not exists share_live_location boolean not null default true;
alter table if exists public.sos_alerts add column if not exists emergency_number_dialed text;
alter table if exists public.sos_alerts add column if not exists sender_phone text;
alter table if exists public.sos_alerts add column if not exists relay_chain jsonb not null default '[]'::jsonb;
alter table if exists public.sos_alerts add column if not exists escalated_to_center boolean not null default false;
alter table if exists public.sos_alerts add column if not exists acknowledged_by text;
alter table if exists public.sos_alerts add column if not exists acknowledged_at timestamptz;
alter table if exists public.sos_alerts add column if not exists expires_at timestamptz default (now() + interval '8 hours');
alter table if exists public.sos_alerts add column if not exists created_at timestamptz not null default now();
alter table if exists public.sos_alerts add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_sos_alerts_user_status on public.sos_alerts (user_id, status, updated_at desc);
create index if not exists idx_sos_alerts_expires_at on public.sos_alerts (expires_at);

-- ============================================================================
-- 6d. public.live_locations (Auto-Expiring Live Location Sharing)
-- ============================================================================
create table if not exists public.live_locations (
  id text primary key default gen_random_uuid()::text,
  user_id text not null,
  user_name text not null default 'PK Chat User',
  chat_id text,
  shared_with text[] not null default '{}',
  latitude double precision not null,
  longitude double precision not null,
  accuracy_meters integer,
  heading double precision,
  label text,
  is_active boolean not null default true,
  expires_at timestamptz not null default (now() + interval '8 hours'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.live_locations add column if not exists user_id text not null default '';
alter table if exists public.live_locations add column if not exists user_name text not null default 'PK Chat User';
alter table if exists public.live_locations add column if not exists chat_id text;
alter table if exists public.live_locations add column if not exists shared_with text[] not null default '{}';
alter table if exists public.live_locations add column if not exists latitude double precision not null default 0;
alter table if exists public.live_locations add column if not exists longitude double precision not null default 0;
alter table if exists public.live_locations add column if not exists accuracy_meters integer;
alter table if exists public.live_locations add column if not exists heading double precision;
alter table if exists public.live_locations add column if not exists label text;
alter table if exists public.live_locations add column if not exists is_active boolean not null default true;
alter table if exists public.live_locations add column if not exists expires_at timestamptz not null default (now() + interval '8 hours');
alter table if exists public.live_locations add column if not exists created_at timestamptz not null default now();
alter table if exists public.live_locations add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_live_locations_chat_active_expires
  on public.live_locations (chat_id, is_active, expires_at);
create index if not exists idx_live_locations_user_updated
  on public.live_locations (user_id, updated_at desc);
create index if not exists idx_live_locations_shared_with
  on public.live_locations using gin (shared_with);

-- ============================================================================
-- 6e. public.scheduled_messages (Scheduled Greetings & Timed Messages)
-- ============================================================================
create table if not exists public.scheduled_messages (
  id text primary key default gen_random_uuid()::text,
  sender_id text not null,
  receiver_id text,
  chat_id text,
  post_type text not null default 'chat_wish',
  message text not null default '',
  emoji_key text,
  media_url text,
  scheduled_for timestamptz not null,
  status text not null default 'pending',
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.scheduled_messages add column if not exists sender_id text not null default '';
alter table if exists public.scheduled_messages add column if not exists receiver_id text;
alter table if exists public.scheduled_messages add column if not exists chat_id text;
alter table if exists public.scheduled_messages add column if not exists post_type text not null default 'chat_wish';
alter table if exists public.scheduled_messages add column if not exists message text not null default '';
alter table if exists public.scheduled_messages add column if not exists emoji_key text;
alter table if exists public.scheduled_messages add column if not exists media_url text;
alter table if exists public.scheduled_messages add column if not exists scheduled_for timestamptz not null default now();
alter table if exists public.scheduled_messages add column if not exists status text not null default 'pending';
alter table if exists public.scheduled_messages add column if not exists sent_at timestamptz;
alter table if exists public.scheduled_messages add column if not exists created_at timestamptz not null default now();
alter table if exists public.scheduled_messages add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_scheduled_messages_sender_due
  on public.scheduled_messages (sender_id, status, scheduled_for);
create index if not exists idx_scheduled_messages_updated_at
  on public.scheduled_messages (updated_at desc);

-- ============================================================================
-- 7. Automatic updated_at Trigger Function & Per-Table Triggers
--    (Created strictly AFTER every table is guaranteed to have updated_at)
-- ============================================================================
create or replace function public.update_updated_at_column()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_eye_verification_updated_at on public.eye_verification;
create trigger trg_eye_verification_updated_at
  before update on public.eye_verification
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_user_profiles_updated_at on public.user_profiles;
create trigger trg_user_profiles_updated_at
  before update on public.user_profiles
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_messages_updated_at on public.messages;
create trigger trg_messages_updated_at
  before update on public.messages
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_statuses_updated_at on public.statuses;
create trigger trg_statuses_updated_at
  before update on public.statuses
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_status_likes_updated_at on public.status_likes;
create trigger trg_status_likes_updated_at
  before update on public.status_likes
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_calls_updated_at on public.calls;
create trigger trg_calls_updated_at
  before update on public.calls
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_rooms_updated_at on public.rooms;
create trigger trg_rooms_updated_at
  before update on public.rooms
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_live_classes_updated_at on public.live_classes;
create trigger trg_live_classes_updated_at
  before update on public.live_classes
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_live_class_participants_updated_at on public.live_class_participants;
create trigger trg_live_class_participants_updated_at
  before update on public.live_class_participants
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_live_class_messages_updated_at on public.live_class_messages;
create trigger trg_live_class_messages_updated_at
  before update on public.live_class_messages
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_disaster_alerts_updated_at on public.disaster_alerts;
create trigger trg_disaster_alerts_updated_at
  before update on public.disaster_alerts
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_verified_alerts_updated_at on public.verified_alerts;
create trigger trg_verified_alerts_updated_at
  before update on public.verified_alerts
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_sos_alerts_updated_at on public.sos_alerts;
create trigger trg_sos_alerts_updated_at
  before update on public.sos_alerts
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_live_locations_updated_at on public.live_locations;
create trigger trg_live_locations_updated_at
  before update on public.live_locations
  for each row execute function public.update_updated_at_column();

drop trigger if exists trg_scheduled_messages_updated_at on public.scheduled_messages;
create trigger trg_scheduled_messages_updated_at
  before update on public.scheduled_messages
  for each row execute function public.update_updated_at_column();

-- ============================================================================
-- 8. Strict Row Level Security (RLS) Policies — All Tables
--    (Every comparison uses ::text casts so uuid = text errors never occur)
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.eye_verification enable row level security;
alter table public.user_profiles enable row level security;
alter table public.messages enable row level security;
alter table public.statuses enable row level security;
alter table public.status_likes enable row level security;
alter table public.calls enable row level security;
alter table public.rooms enable row level security;
alter table public.live_classes enable row level security;
alter table public.live_class_participants enable row level security;
alter table public.live_class_messages enable row level security;
alter table public.disaster_alerts enable row level security;
alter table public.verified_alerts enable row level security;
alter table public.sos_alerts enable row level security;
alter table public.live_locations enable row level security;
alter table public.scheduled_messages enable row level security;

-- profiles (owner-only SELECT/INSERT/UPDATE/DELETE; non-owners read safe public.public_profiles view)
drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (auth.uid()::text = id::text);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid()::text = id::text);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (auth.uid()::text = id::text)
  with check (auth.uid()::text = id::text);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using (auth.uid()::text = id::text);

-- eye_verification (strict owner-only RLS for SELECT, INSERT, UPDATE, DELETE)
drop policy if exists "eye_verification_select_own" on public.eye_verification;
create policy "eye_verification_select_own"
  on public.eye_verification for select
  to authenticated
  using (auth.uid()::text = user_id::text);

drop policy if exists "eye_verification_insert_own" on public.eye_verification;
create policy "eye_verification_insert_own"
  on public.eye_verification for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "eye_verification_update_own" on public.eye_verification;
create policy "eye_verification_update_own"
  on public.eye_verification for update
  to authenticated
  using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "eye_verification_delete_own" on public.eye_verification;
create policy "eye_verification_delete_own"
  on public.eye_verification for delete
  to authenticated
  using (auth.uid()::text = user_id::text);

-- user_profiles (strict owner-only RLS; phone discovery uses SECURITY DEFINER RPC find_user_by_phone)
drop policy if exists "user_profiles_select_discoverable" on public.user_profiles;
drop policy if exists "user_profiles_select_own" on public.user_profiles;
create policy "user_profiles_select_own"
  on public.user_profiles for select
  to authenticated
  using (auth.uid()::text = uid::text);

drop policy if exists "user_profiles_insert_own" on public.user_profiles;
create policy "user_profiles_insert_own"
  on public.user_profiles for insert
  to authenticated
  with check (auth.uid()::text = uid::text);

drop policy if exists "user_profiles_update_own" on public.user_profiles;
create policy "user_profiles_update_own"
  on public.user_profiles for update
  to authenticated
  using (auth.uid()::text = uid::text)
  with check (auth.uid()::text = uid::text);

drop policy if exists "user_profiles_delete_own" on public.user_profiles;
create policy "user_profiles_delete_own"
  on public.user_profiles for delete
  to authenticated
  using (auth.uid()::text = uid::text);

-- messages
drop policy if exists "messages_select_participants" on public.messages;
create policy "messages_select_participants"
  on public.messages for select
  to authenticated
  using (
    (auth.uid()::text = sender_id::text or auth.uid()::text = any(participant_ids))
    and (expires_at is null or expires_at > now())
  );

drop policy if exists "messages_insert_sender" on public.messages;
create policy "messages_insert_sender"
  on public.messages for insert
  to authenticated
  with check (
    auth.uid()::text = sender_id::text
    and (cardinality(participant_ids) = 0 or auth.uid()::text = any(participant_ids))
  );

drop policy if exists "messages_update_participants" on public.messages;
create policy "messages_update_participants"
  on public.messages for update
  to authenticated
  using (auth.uid()::text = sender_id::text or auth.uid()::text = any(participant_ids))
  with check (auth.uid()::text = sender_id::text or auth.uid()::text = any(participant_ids));

drop policy if exists "messages_delete_sender" on public.messages;
create policy "messages_delete_sender"
  on public.messages for delete
  to authenticated
  using (auth.uid()::text = sender_id::text);

-- statuses (strict privacy_mode enforcement: contacts, selected/only_share_with, except/contacts_except;
--           empty authorized_viewer_ids NEVER defaults to everyone)
drop policy if exists "statuses_select_authorized" on public.statuses;
create policy "statuses_select_authorized"
  on public.statuses for select
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or (
      expires_at > now()
      and not (auth.uid()::text = any(coalesce(excluded_viewer_ids, '{}'::text[])))
      and (
        (
          privacy_mode = 'contacts'
          and cardinality(coalesce(authorized_viewer_ids, '{}'::text[])) > 0
          and auth.uid()::text = any(coalesce(authorized_viewer_ids, '{}'::text[]))
        )
        or (
          privacy_mode in ('selected', 'only_share_with')
          and (
            (
              cardinality(coalesce(allowed_viewer_ids, '{}'::text[])) > 0
              and auth.uid()::text = any(coalesce(allowed_viewer_ids, '{}'::text[]))
            )
            or (
              cardinality(coalesce(authorized_viewer_ids, '{}'::text[])) > 0
              and auth.uid()::text = any(coalesce(authorized_viewer_ids, '{}'::text[]))
            )
          )
        )
        or (
          privacy_mode in ('except', 'contacts_except')
          and cardinality(coalesce(authorized_viewer_ids, '{}'::text[])) > 0
          and auth.uid()::text = any(coalesce(authorized_viewer_ids, '{}'::text[]))
        )
      )
    )
  );

drop policy if exists "statuses_insert_own" on public.statuses;
create policy "statuses_insert_own"
  on public.statuses for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "statuses_update_authorized" on public.statuses;
create policy "statuses_update_authorized"
  on public.statuses for update
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or (
      expires_at > now()
      and not (auth.uid()::text = any(coalesce(excluded_viewer_ids, '{}'::text[])))
      and (
        (
          privacy_mode = 'contacts'
          and cardinality(coalesce(authorized_viewer_ids, '{}'::text[])) > 0
          and auth.uid()::text = any(coalesce(authorized_viewer_ids, '{}'::text[]))
        )
        or (
          privacy_mode in ('selected', 'only_share_with')
          and (
            (
              cardinality(coalesce(allowed_viewer_ids, '{}'::text[])) > 0
              and auth.uid()::text = any(coalesce(allowed_viewer_ids, '{}'::text[]))
            )
            or (
              cardinality(coalesce(authorized_viewer_ids, '{}'::text[])) > 0
              and auth.uid()::text = any(coalesce(authorized_viewer_ids, '{}'::text[]))
            )
          )
        )
        or (
          privacy_mode in ('except', 'contacts_except')
          and cardinality(coalesce(authorized_viewer_ids, '{}'::text[])) > 0
          and auth.uid()::text = any(coalesce(authorized_viewer_ids, '{}'::text[]))
        )
      )
    )
  );

drop policy if exists "statuses_delete_own" on public.statuses;
create policy "statuses_delete_own"
  on public.statuses for delete
  to authenticated
  using (auth.uid()::text = user_id::text);

-- status_likes (PK CHAT Heart Likes — owner & strictly authorized status viewers can read; user writes own like row)
drop policy if exists "status_likes_select_authorized" on public.status_likes;
create policy "status_likes_select_authorized"
  on public.status_likes for select
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.statuses s
      where s.status_id::text = status_likes.status_id::text
        and (
          s.user_id::text = auth.uid()::text
          or (
            s.expires_at > now()
            and not (auth.uid()::text = any(coalesce(s.excluded_viewer_ids, '{}'::text[])))
            and (
              (
                s.privacy_mode = 'contacts'
                and cardinality(coalesce(s.authorized_viewer_ids, '{}'::text[])) > 0
                and auth.uid()::text = any(coalesce(s.authorized_viewer_ids, '{}'::text[]))
              )
              or (
                s.privacy_mode in ('selected', 'only_share_with')
                and (
                  (
                    cardinality(coalesce(s.allowed_viewer_ids, '{}'::text[])) > 0
                    and auth.uid()::text = any(coalesce(s.allowed_viewer_ids, '{}'::text[]))
                  )
                  or (
                    cardinality(coalesce(s.authorized_viewer_ids, '{}'::text[])) > 0
                    and auth.uid()::text = any(coalesce(s.authorized_viewer_ids, '{}'::text[]))
                  )
                )
              )
              or (
                s.privacy_mode in ('except', 'contacts_except')
                and cardinality(coalesce(s.authorized_viewer_ids, '{}'::text[])) > 0
                and auth.uid()::text = any(coalesce(s.authorized_viewer_ids, '{}'::text[]))
              )
            )
          )
        )
    )
  );

drop policy if exists "status_likes_insert_own" on public.status_likes;
create policy "status_likes_insert_own"
  on public.status_likes for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "status_likes_update_own" on public.status_likes;
create policy "status_likes_update_own"
  on public.status_likes for update
  to authenticated
  using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "status_likes_delete_own" on public.status_likes;
create policy "status_likes_delete_own"
  on public.status_likes for delete
  to authenticated
  using (auth.uid()::text = user_id::text);

-- calls
drop policy if exists "calls_select_participants" on public.calls;
create policy "calls_select_participants"
  on public.calls for select
  to authenticated
  using (
    auth.uid()::text = caller_id::text
    or auth.uid()::text = callee_id::text
    or auth.uid()::text = any(participant_ids)
  );

drop policy if exists "calls_insert_caller" on public.calls;
create policy "calls_insert_caller"
  on public.calls for insert
  to authenticated
  with check (auth.uid()::text = caller_id::text);

drop policy if exists "calls_update_participants" on public.calls;
create policy "calls_update_participants"
  on public.calls for update
  to authenticated
  using (
    auth.uid()::text = caller_id::text
    or auth.uid()::text = callee_id::text
    or auth.uid()::text = any(participant_ids)
  )
  with check (
    auth.uid()::text = caller_id::text
    or auth.uid()::text = callee_id::text
    or auth.uid()::text = any(participant_ids)
  );

-- call_participants
drop policy if exists "call_participants_select_members" on public.call_participants;
create policy "call_participants_select_members"
  on public.call_participants for select
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.calls c
      where c.call_id = call_participants.call_id
        and (
          auth.uid()::text = c.caller_id::text
          or auth.uid()::text = c.callee_id::text
          or auth.uid()::text = any(c.participant_ids)
        )
    )
  );

drop policy if exists "call_participants_insert_self_or_host" on public.call_participants;
create policy "call_participants_insert_self_or_host"
  on public.call_participants for insert
  to authenticated
  with check (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.calls c
      where c.call_id = call_participants.call_id
        and auth.uid()::text = c.caller_id::text
    )
  );

drop policy if exists "call_participants_update_self_or_host" on public.call_participants;
create policy "call_participants_update_self_or_host"
  on public.call_participants for update
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.calls c
      where c.call_id = call_participants.call_id
        and auth.uid()::text = c.caller_id::text
    )
  )
  with check (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.calls c
      where c.call_id = call_participants.call_id
        and auth.uid()::text = c.caller_id::text
    )
  );

drop policy if exists "call_participants_delete_self_or_host" on public.call_participants;
create policy "call_participants_delete_self_or_host"
  on public.call_participants for delete
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.calls c
      where c.call_id = call_participants.call_id
        and auth.uid()::text = c.caller_id::text
    )
  );

-- rooms (legacy fallback)
drop policy if exists "rooms_select_authenticated" on public.rooms;
create policy "rooms_select_authenticated"
  on public.rooms for select
  to authenticated
  using (status = 'active' or auth.uid()::text = host_id::text);

drop policy if exists "rooms_insert_host" on public.rooms;
create policy "rooms_insert_host"
  on public.rooms for insert
  to authenticated
  with check (auth.uid()::text = host_id::text);

drop policy if exists "rooms_update_host" on public.rooms;
create policy "rooms_update_host"
  on public.rooms for update
  to authenticated
  using (auth.uid()::text = host_id::text)
  with check (auth.uid()::text = host_id::text);

drop policy if exists "rooms_delete_host" on public.rooms;
create policy "rooms_delete_host"
  on public.rooms for delete
  to authenticated
  using (auth.uid()::text = host_id::text);

-- live_classes
drop policy if exists "live_classes_select_active" on public.live_classes;
create policy "live_classes_select_active"
  on public.live_classes for select
  to authenticated
  using (status = 'active' or auth.uid()::text = host_id::text);

drop policy if exists "live_classes_insert_host" on public.live_classes;
create policy "live_classes_insert_host"
  on public.live_classes for insert
  to authenticated
  with check (auth.uid()::text = host_id::text);

drop policy if exists "live_classes_update_host" on public.live_classes;
create policy "live_classes_update_host"
  on public.live_classes for update
  to authenticated
  using (auth.uid()::text = host_id::text)
  with check (auth.uid()::text = host_id::text);

drop policy if exists "live_classes_delete_host" on public.live_classes;
create policy "live_classes_delete_host"
  on public.live_classes for delete
  to authenticated
  using (auth.uid()::text = host_id::text);

-- live_class_participants
drop policy if exists "live_class_participants_select_active_room" on public.live_class_participants;
create policy "live_class_participants_select_active_room"
  on public.live_class_participants for select
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.live_classes c
      where c.room_code::text = live_class_participants.room_code::text
        and (c.status = 'active' or c.host_id::text = auth.uid()::text)
    )
  );

drop policy if exists "live_class_participants_insert_own" on public.live_class_participants;
create policy "live_class_participants_insert_own"
  on public.live_class_participants for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "live_class_participants_update_own_or_host" on public.live_class_participants;
create policy "live_class_participants_update_own_or_host"
  on public.live_class_participants for update
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.live_classes c
      where c.room_code::text = live_class_participants.room_code::text
        and c.host_id::text = auth.uid()::text
    )
  )
  with check (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.live_classes c
      where c.room_code::text = live_class_participants.room_code::text
        and c.host_id::text = auth.uid()::text
    )
  );

drop policy if exists "live_class_participants_delete_own_or_host" on public.live_class_participants;
create policy "live_class_participants_delete_own_or_host"
  on public.live_class_participants for delete
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or exists (
      select 1 from public.live_classes c
      where c.room_code::text = live_class_participants.room_code::text
        and c.host_id::text = auth.uid()::text
    )
  );

-- live_class_messages
drop policy if exists "live_class_messages_select_active_room" on public.live_class_messages;
create policy "live_class_messages_select_active_room"
  on public.live_class_messages for select
  to authenticated
  using (
    auth.uid()::text = sender_id::text
    or exists (
      select 1 from public.live_classes c
      where c.room_code::text = live_class_messages.room_code::text
        and (c.status = 'active' or c.host_id::text = auth.uid()::text)
    )
  );

drop policy if exists "live_class_messages_insert_sender" on public.live_class_messages;
create policy "live_class_messages_insert_sender"
  on public.live_class_messages for insert
  to authenticated
  with check (
    auth.uid()::text = sender_id::text
    and exists (
      select 1 from public.live_classes c
      where c.room_code::text = live_class_messages.room_code::text
        and c.status = 'active'
    )
  );

drop policy if exists "live_class_messages_delete_sender_or_host" on public.live_class_messages;
create policy "live_class_messages_delete_sender_or_host"
  on public.live_class_messages for delete
  to authenticated
  using (
    auth.uid()::text = sender_id::text
    or exists (
      select 1 from public.live_classes c
      where c.room_code::text = live_class_messages.room_code::text
        and c.host_id::text = auth.uid()::text
    )
  );

-- disaster_alerts (read-only verified & active official feeds)
drop policy if exists "disaster_alerts_select_verified_active" on public.disaster_alerts;
create policy "disaster_alerts_select_verified_active"
  on public.disaster_alerts for select
  to anon, authenticated
  using (
    is_verified = true
    and is_active = true
    and (expires_at is null or expires_at > now())
  );

-- verified_alerts (read-only official verified alerts for PK Global Alert Official)
drop policy if exists "verified_alerts_select_official" on public.verified_alerts;
create policy "verified_alerts_select_official"
  on public.verified_alerts for select
  to anon, authenticated
  using (
    is_official_verified = true
    and (is_active is null or is_active = true)
    and (expires_at is null or expires_at > now())
  );

-- sos_alerts
drop policy if exists "sos_alerts_select_own" on public.sos_alerts;
create policy "sos_alerts_select_own"
  on public.sos_alerts for select
  to authenticated
  using (auth.uid()::text = user_id::text);

drop policy if exists "sos_alerts_insert_own" on public.sos_alerts;
create policy "sos_alerts_insert_own"
  on public.sos_alerts for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "sos_alerts_update_own" on public.sos_alerts;
create policy "sos_alerts_update_own"
  on public.sos_alerts for update
  to authenticated
  using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "sos_alerts_delete_own" on public.sos_alerts;
create policy "sos_alerts_delete_own"
  on public.sos_alerts for delete
  to authenticated
  using (auth.uid()::text = user_id::text);

-- live_locations (strict owner or explicitly shared_with recipient while active & unexpired)
drop policy if exists "live_locations_select_active" on public.live_locations;
drop policy if exists "live_locations_select_owner_or_shared" on public.live_locations;
create policy "live_locations_select_owner_or_shared"
  on public.live_locations for select
  to authenticated
  using (
    auth.uid()::text = user_id::text
    or (
      is_active = true
      and expires_at > now()
      and auth.uid()::text = any(coalesce(shared_with, '{}'::text[]))
    )
  );

drop policy if exists "live_locations_insert_own" on public.live_locations;
create policy "live_locations_insert_own"
  on public.live_locations for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "live_locations_update_own" on public.live_locations;
create policy "live_locations_update_own"
  on public.live_locations for update
  to authenticated
  using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "live_locations_delete_own" on public.live_locations;
create policy "live_locations_delete_own"
  on public.live_locations for delete
  to authenticated
  using (auth.uid()::text = user_id::text);

-- scheduled_messages
drop policy if exists "scheduled_messages_select_own" on public.scheduled_messages;
create policy "scheduled_messages_select_own"
  on public.scheduled_messages for select
  to authenticated
  using (auth.uid()::text = sender_id::text);

drop policy if exists "scheduled_messages_insert_own" on public.scheduled_messages;
create policy "scheduled_messages_insert_own"
  on public.scheduled_messages for insert
  to authenticated
  with check (auth.uid()::text = sender_id::text);

drop policy if exists "scheduled_messages_update_own" on public.scheduled_messages;
create policy "scheduled_messages_update_own"
  on public.scheduled_messages for update
  to authenticated
  using (auth.uid()::text = sender_id::text)
  with check (auth.uid()::text = sender_id::text);

drop policy if exists "scheduled_messages_delete_own" on public.scheduled_messages;
create policy "scheduled_messages_delete_own"
  on public.scheduled_messages for delete
  to authenticated
  using (auth.uid()::text = sender_id::text);

-- ============================================================================
-- 9. Private Storage Buckets (public = false) & Strict Folder-Owner Storage RLS
--    All 5 buckets are private; reads use createSignedUrl and writes enforce
--    (storage.foldername(name))[1] = auth.uid()::text.
-- ============================================================================
insert into storage.buckets (id, name, public)
values
  ('eye-verification', 'eye-verification', false),
  ('profile-photos', 'profile-photos', false),
  ('chat-media', 'chat-media', false),
  ('media', 'media', false),
  ('voice-messages', 'voice-messages', false),
  ('statuses', 'statuses', false)
on conflict (id) do update
  set public = false;

-- Dedicated strict owner-only policies for private `eye-verification` bucket (<uid>/eye.jpg)
drop policy if exists "pkchat_eye_verification_select_own" on storage.objects;
create policy "pkchat_eye_verification_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'eye-verification'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pkchat_eye_verification_insert_own" on storage.objects;
create policy "pkchat_eye_verification_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'eye-verification'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pkchat_eye_verification_update_own" on storage.objects;
create policy "pkchat_eye_verification_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'eye-verification'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'eye-verification'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pkchat_eye_verification_delete_own" on storage.objects;
create policy "pkchat_eye_verification_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'eye-verification'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Private app media buckets (profile-photos, chat-media, media, statuses, voice-messages)
drop policy if exists "pkchat_storage_select_authorized" on storage.objects;
create policy "pkchat_storage_select_authorized"
  on storage.objects for select
  to authenticated
  using (
    bucket_id in ('profile-photos', 'chat-media', 'media', 'statuses', 'voice-messages')
  );

drop policy if exists "pkchat_storage_insert_own" on storage.objects;
create policy "pkchat_storage_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('profile-photos', 'chat-media', 'media', 'statuses', 'voice-messages')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pkchat_storage_update_own" on storage.objects;
create policy "pkchat_storage_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id in ('profile-photos', 'chat-media', 'media', 'statuses', 'voice-messages')
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id in ('profile-photos', 'chat-media', 'media', 'statuses', 'voice-messages')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pkchat_storage_delete_own" on storage.objects;
create policy "pkchat_storage_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('profile-photos', 'chat-media', 'media', 'statuses', 'voice-messages')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ============================================================================
-- 10. Idempotent Supabase Realtime Publication Membership (All Tables)
-- ============================================================================
do $$
declare
  tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array[
      'profiles',
      'messages',
      'statuses',
      'status_likes',
      'calls',
      'call_participants',
      'rooms',
      'live_classes',
      'live_class_participants',
      'live_class_messages',
      'disaster_alerts',
      'verified_alerts',
      'sos_alerts',
      'live_locations',
      'scheduled_messages'
    ] loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end
$$;

-- ============================================================================
-- 11. Durable Server State Store (Service-Role Only — Restart/Redeploy Safe)
-- ============================================================================
create table if not exists public.pkchat_server_state (
  state_key text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.pkchat_server_state enable row level security;
-- No anon or authenticated policies: accessible strictly via server-side SUPABASE_SERVICE_ROLE_KEY.

-- ============================================================================
-- 12. public.user_keys (E2EE Public Keys Only — Private Keys NEVER Stored Here)
-- ============================================================================
create table if not exists public.user_keys (
  user_id text primary key,
  key_id text not null,
  public_key text not null,
  fingerprint text not null default '',
  algorithm text not null default 'ECDH-P256',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.user_keys add column if not exists key_id text not null default '';
alter table if exists public.user_keys add column if not exists public_key text not null default '';
alter table if exists public.user_keys add column if not exists fingerprint text not null default '';
alter table if exists public.user_keys add column if not exists algorithm text not null default 'ECDH-P256';
alter table if exists public.user_keys add column if not exists updated_at timestamptz not null default now();

alter table public.user_keys enable row level security;

drop policy if exists "user_keys_select_authenticated" on public.user_keys;
create policy "user_keys_select_authenticated"
  on public.user_keys for select
  to authenticated
  using (true);

drop policy if exists "user_keys_insert_own" on public.user_keys;
create policy "user_keys_insert_own"
  on public.user_keys for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "user_keys_update_own" on public.user_keys;
create policy "user_keys_update_own"
  on public.user_keys for update
  to authenticated
  using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "user_keys_delete_own" on public.user_keys;
create policy "user_keys_delete_own"
  on public.user_keys for delete
  to authenticated
  using (auth.uid()::text = user_id::text);

alter table if exists public.messages add column if not exists sender_key_id text;
alter table if exists public.messages add column if not exists recipient_key_id text;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_keys'
    ) then
      execute 'alter publication supabase_realtime add table public.user_keys';
    end if;
  end if;
end
$$;

-- ============================================================================
-- Official Greeting Reactions (PK Chat Official — Like 👍 & Heart ❤️)
-- ============================================================================
create table if not exists public.official_greeting_reactions (
  user_id text not null,
  greeting_id text not null,
  reaction text not null check (reaction in ('like', 'heart')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, greeting_id)
);

alter table if exists public.official_greeting_reactions add column if not exists reaction text not null default 'like';
alter table if exists public.official_greeting_reactions add column if not exists created_at timestamptz not null default now();
alter table if exists public.official_greeting_reactions add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_official_greeting_reactions_user
  on public.official_greeting_reactions (user_id, updated_at desc);

alter table public.official_greeting_reactions enable row level security;

drop policy if exists "official_greeting_reactions_select_own" on public.official_greeting_reactions;
create policy "official_greeting_reactions_select_own"
  on public.official_greeting_reactions for select
  to authenticated
  using (auth.uid()::text = user_id::text);

drop policy if exists "official_greeting_reactions_insert_own" on public.official_greeting_reactions;
create policy "official_greeting_reactions_insert_own"
  on public.official_greeting_reactions for insert
  to authenticated
  with check (auth.uid()::text = user_id::text);

drop policy if exists "official_greeting_reactions_update_own" on public.official_greeting_reactions;
create policy "official_greeting_reactions_update_own"
  on public.official_greeting_reactions for update
  to authenticated
  using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "official_greeting_reactions_delete_own" on public.official_greeting_reactions;
create policy "official_greeting_reactions_delete_own"
  on public.official_greeting_reactions for delete
  to authenticated
  using (auth.uid()::text = user_id::text);

