-- DueDesk board sync.
-- Run once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again: every statement is idempotent.
--
-- What is stored: only what the board shows (title, course, due date, route, score, done).
-- Pasted messages and drafts are never stored.

create table if not exists public.board_items (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_key    text not null check (char_length(item_key) <= 400),   -- title|due, dedupes the same item
  title       text not null check (char_length(title) between 1 and 200),
  course      text not null default '' check (char_length(course) <= 120),
  due_iso     timestamptz,                                           -- null = no date found
  due_label   text not null default '' check (char_length(due_label) <= 60),
  due_phrase  text not null default '' check (char_length(due_phrase) <= 200),
  route       text not null default '' check (char_length(route) <= 40),
  score       integer not null default 0 check (score between 0 and 100),
  done        boolean not null default false,
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, item_key)
);

-- The board query: one user's items, open first, soonest first.
create index if not exists board_items_user_due on public.board_items (user_id, done, due_iso);

-- Keep updated_at and done_at honest no matter what the client sends.
create or replace function public.board_items_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.done and (tg_op = 'INSERT' or not old.done) then
    new.done_at := now();
  elsif not new.done then
    new.done_at := null;
  else
    new.done_at := old.done_at;
  end if;
  return new;
end;
$$;

drop trigger if exists board_items_touch on public.board_items;
create trigger board_items_touch
  before insert or update on public.board_items
  for each row execute function public.board_items_touch();

-- Row-level security: the browser talks to the database directly with the public anon key,
-- so the database itself must make sure each student only ever sees and changes their own rows.
alter table public.board_items enable row level security;

drop policy if exists "read own items"   on public.board_items;
drop policy if exists "add own items"    on public.board_items;
drop policy if exists "change own items" on public.board_items;
drop policy if exists "delete own items" on public.board_items;

create policy "read own items"   on public.board_items for select to authenticated using ((select auth.uid()) = user_id);
create policy "add own items"    on public.board_items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "change own items" on public.board_items for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "delete own items" on public.board_items for delete to authenticated using ((select auth.uid()) = user_id);

-- Signed-in users only; anonymous visitors get nothing, even before RLS is checked.
revoke all on public.board_items from anon;
grant select, insert, update, delete on public.board_items to authenticated;
