alter table public.profiles enable row level security;
alter table public.test_sessions enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
on public.profiles for select
to authenticated
using ((select auth.uid()) = id);

drop policy if exists "profiles_upsert_own" on public.profiles;
create policy "profiles_upsert_own"
on public.profiles for insert
to authenticated
with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
on public.profiles for update
to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

drop policy if exists "test_sessions_select_own" on public.test_sessions;
create policy "test_sessions_select_own"
on public.test_sessions for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "test_sessions_upsert_own" on public.test_sessions;
create policy "test_sessions_upsert_own"
on public.test_sessions for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "test_sessions_update_own" on public.test_sessions;
create policy "test_sessions_update_own"
on public.test_sessions for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
