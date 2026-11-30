begin;

create table public.desktop_focus_sessions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^[a-f0-9]{32}$'),
  finished_at_ms bigint not null check (finished_at_ms between 0 and 8640000000000000),
  elapsed_ms bigint not null check (elapsed_ms between 0 and 604800000),
  distracted_ms bigint not null check (distracted_ms between 0 and elapsed_ms),
  away_ms bigint not null check (away_ms between 0 and elapsed_ms),
  eyes_closed_ms bigint not null check (eyes_closed_ms between 0 and elapsed_ms),
  phone_count integer check (phone_count between 0 and 604800000),
  phone_visible_ms bigint check (phone_visible_ms between 0 and distracted_ms),
  activity jsonb not null default '[]'::jsonb check (
    jsonb_typeof(activity) = 'array' and jsonb_array_length(activity) <= 41
      and octet_length(activity::text) <= 8192
  ),
  primary key (user_id, id)
);

create index desktop_focus_sessions_recent_idx
  on public.desktop_focus_sessions (user_id, finished_at_ms desc, id desc);

alter table public.desktop_focus_sessions enable row level security;
revoke all on public.desktop_focus_sessions from public, anon, authenticated;
grant select, insert on public.desktop_focus_sessions to authenticated;

create policy desktop_focus_sessions_owner_read on public.desktop_focus_sessions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy desktop_focus_sessions_owner_insert on public.desktop_focus_sessions
  for insert to authenticated with check ((select auth.uid()) = user_id);

create function public.desktop_focus_overview()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with own as (
    select elapsed_ms, distracted_ms, activity
    from public.desktop_focus_sessions
    where user_id = (select auth.uid())
  ), entries as (
    select item.kind, item.name,
      case when item.ms ~ '^[0-9]{1,9}$' then item.ms::bigint else 0 end as ms
    from own cross join lateral jsonb_array_elements(own.activity) as cell(value)
    cross join lateral (
      select cell.value->>'kind' as kind, cell.value->>'name' as name, cell.value->>'ms' as ms
    ) item
    where item.kind in ('app', 'site') and char_length(item.name) between 1 and 253
  ), top as (
    select kind, min(name) as name, sum(ms) as ms
    from entries
    where ms between 1 and 604800000
    group by kind, lower(name)
    order by sum(ms) desc, lower(name), kind
    limit 3
  )
  select jsonb_build_object(
    'count', count(*),
    'totalMs', coalesce(sum(elapsed_ms), 0),
    'focusMs', coalesce(sum(elapsed_ms - distracted_ms), 0),
    'top', coalesce((select jsonb_agg(to_jsonb(top) order by top.ms desc, top.name, top.kind) from top), '[]'::jsonb)
  )
  from own;
$$;

revoke all on function public.desktop_focus_overview() from public, anon, authenticated;
grant execute on function public.desktop_focus_overview() to authenticated;

commit;
