-- DueDesk class library: class resources and recordings, read by Gemini and searchable by meaning.
-- Run after schema.sql: Dashboard -> SQL Editor -> New query -> paste -> Run. Safe to run again.
--
--   materials        one row per uploaded file (slides, PDF, notes, recording)
--   material_chunks  the file's text in ~1,200-character pieces, each with where it came from
--                    ("p. 4", "14:20") and a 768-number embedding for similarity search
--   storage bucket   "materials": the original files, one folder per user
--
-- Every table and the bucket use row-level security: a student only ever sees their own library.

create extension if not exists vector with schema extensions;

create table if not exists public.materials (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  course       text not null default '' check (char_length(course) <= 80),
  title        text not null check (char_length(title) between 1 and 200),
  kind         text not null check (kind in ('document', 'recording', 'text')),
  mime_type    text not null default '' check (char_length(mime_type) <= 100),
  size_bytes   bigint not null default 0 check (size_bytes >= 0),
  storage_path text not null default '' check (char_length(storage_path) <= 400),
  source       text not null default 'upload' check (source in ('upload', 'nexus')),
  status       text not null default 'uploading' check (status in ('uploading', 'queued', 'reading', 'ready', 'partial', 'failed')),
  error        text not null default '' check (char_length(error) <= 300),
  chunk_count  integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists materials_user_course on public.materials (user_id, course, created_at desc);

create table if not exists public.material_chunks (
  id          uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials (id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  course      text not null default '',
  position    integer not null,
  locator     text not null default '' check (char_length(locator) <= 40),
  content     text not null check (char_length(content) between 1 and 4000),
  embedding   extensions.vector(768) not null,
  unique (material_id, position)
);
create index if not exists material_chunks_user on public.material_chunks (user_id, course);
create index if not exists material_chunks_embedding on public.material_chunks
  using hnsw (embedding extensions.vector_cosine_ops);

create or replace function public.materials_touch()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end;
$$;
drop trigger if exists materials_touch on public.materials;
create trigger materials_touch before update on public.materials
  for each row execute function public.materials_touch();

-- Row-level security: own rows only.
alter table public.materials enable row level security;
alter table public.material_chunks enable row level security;

drop policy if exists "own materials" on public.materials;
create policy "own materials" on public.materials for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own chunks" on public.material_chunks;
create policy "own chunks" on public.material_chunks for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.materials m where m.id = material_id and m.user_id = (select auth.uid()))
  );

revoke all on public.materials, public.material_chunks from anon;
grant select, insert, update, delete on public.materials, public.material_chunks to authenticated;

-- Similarity search. "security invoker" means it runs as the caller, so RLS still applies:
-- it can only ever return the caller's own chunks.
create or replace function public.match_chunks(
  query_embedding extensions.vector(768),
  match_count integer default 12,
  course_filter text default null
)
returns table (id uuid, material_id uuid, title text, course text, locator text, content text, similarity double precision)
language sql stable security invoker
set search_path = public, extensions
as $$
  select c.id, c.material_id, m.title, c.course, c.locator, c.content,
         1 - (c.embedding <=> query_embedding) as similarity
  from public.material_chunks c
  join public.materials m on m.id = c.material_id
  where course_filter is null or course_filter = '' or c.course = course_filter
  order by c.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 30);
$$;
revoke execute on function public.match_chunks(extensions.vector, integer, text) from public, anon;
grant execute on function public.match_chunks(extensions.vector, integer, text) to authenticated;

-- Storage: a private bucket, files under "<user id>/...". 50 MB is the Supabase free-plan file limit.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('materials', 'materials', false, 52428800, array[
  'application/pdf', 'text/plain', 'text/markdown',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/aac', 'audio/flac',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/mpeg'
])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "materials: read own"   on storage.objects;
drop policy if exists "materials: add own"    on storage.objects;
drop policy if exists "materials: delete own" on storage.objects;
create policy "materials: read own" on storage.objects for select to authenticated
  using (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "materials: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "materials: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);
