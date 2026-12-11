-- CSU Event Tracker: database setup.
-- Paste all of this into Supabase > SQL Editor > New query, then press Run.
-- It is safe to run again: it only adds what is missing and replaces the functions and rules.

-- ===================================================================== tables
create table if not exists public.staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null default '',
  email      text not null default '',
  role       text not null check (role in ('coordinator', 'facilitator')),
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z0-9-]{3,24}$'),
  title       text not null,
  description text not null default '',
  venue       text not null default '',
  starts_on   date,
  ends_on     date,
  status      text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  roles       text[] not null default array['Student', 'Faculty', 'Evaluator', 'Resource Speaker'],
  capacity    integer check (capacity is null or capacity > 0),
  design_path text,
  layout      jsonb,
  created_at  timestamptz not null default now()
);

create table if not exists public.sessions (
  id        uuid primary key default gen_random_uuid(),
  event_id  uuid not null references public.events(id) on delete cascade,
  name      text not null,
  starts_at timestamptz,
  ends_at   timestamptz,
  sort      integer not null default 0
);
create index if not exists sessions_event on public.sessions(event_id);

create table if not exists public.event_facilitators (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id  uuid not null references public.staff(user_id) on delete cascade,
  primary key (event_id, user_id)
);

create table if not exists public.registrations (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  code        text not null unique,
  full_name   text not null,
  email       text not null default '',
  role        text not null,
  affiliation text not null default '',
  source      text not null default 'online' check (source in ('online', 'walk-in')),
  consent_at  timestamptz,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists registrations_event on public.registrations(event_id);
-- one registration per email per event (walk-ins may come without an email)
create unique index if not exists registrations_event_email on public.registrations(event_id, lower(email)) where email <> '';

create table if not exists public.attendance (
  id              uuid primary key,              -- made on the scanning phone, so a scan sent twice is stored once
  registration_id uuid not null references public.registrations(id) on delete cascade,
  session_id      uuid not null references public.sessions(id) on delete cascade,
  kind            text not null check (kind in ('in', 'out')),
  scanned_at      timestamptz not null,
  recorded_by     uuid,
  device          text not null default '',
  created_at      timestamptz not null default now(),
  unique (registration_id, session_id, kind)     -- the first time in and the first time out count
);
create index if not exists attendance_session on public.attendance(session_id);

-- ===================================================================== who may do what
-- Table access for the app (newer Supabase projects grant none by default). The row rules below
-- still decide which rows each person sees or changes.
grant usage on schema public to anon, authenticated;
grant select on public.events to anon;
grant select, insert, update, delete on public.events, public.sessions, public.event_facilitators, public.staff to authenticated;
grant select, update, delete on public.registrations to authenticated;
grant select, delete on public.attendance to authenticated;
-- the staff-admin server function (supabase/functions/staff-admin) works as service_role
grant all on all tables in schema public to service_role;

create or replace function public.is_coordinator() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and role = 'coordinator');
$$;

create or replace function public.can_work(p_event uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_coordinator()
      or exists (select 1 from public.event_facilitators f join public.staff s on s.user_id = f.user_id
                 where f.event_id = p_event and f.user_id = auth.uid());
$$;

create or replace function public.event_of_registration(p_registration uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select event_id from public.registrations where id = p_registration;
$$;

-- at most 10 facilitators for one event
create or replace function public.limit_facilitators() returns trigger
language plpgsql as $$
begin
  if (select count(*) from public.event_facilitators where event_id = new.event_id) >= 10 then
    raise exception 'FACILITATOR_LIMIT';
  end if;
  return new;
end $$;
drop trigger if exists limit_facilitators on public.event_facilitators;
create trigger limit_facilitators before insert on public.event_facilitators
  for each row execute function public.limit_facilitators();

alter table public.staff              enable row level security;
alter table public.events             enable row level security;
alter table public.sessions           enable row level security;
alter table public.event_facilitators enable row level security;
alter table public.registrations      enable row level security;
alter table public.attendance         enable row level security;

drop policy if exists staff_read  on public.staff;
drop policy if exists staff_write on public.staff;
create policy staff_read  on public.staff for select using (user_id = auth.uid() or public.is_coordinator());
create policy staff_write on public.staff for all to authenticated using (public.is_coordinator()) with check (public.is_coordinator());

drop policy if exists events_read  on public.events;
drop policy if exists events_write on public.events;
create policy events_read  on public.events for select using (status = 'open' or public.can_work(id));
create policy events_write on public.events for all to authenticated using (public.is_coordinator()) with check (public.is_coordinator());

drop policy if exists sessions_read  on public.sessions;
drop policy if exists sessions_write on public.sessions;
create policy sessions_read  on public.sessions for select using (public.can_work(event_id));
create policy sessions_write on public.sessions for all to authenticated using (public.is_coordinator()) with check (public.is_coordinator());

drop policy if exists facilitators_read  on public.event_facilitators;
drop policy if exists facilitators_write on public.event_facilitators;
create policy facilitators_read  on public.event_facilitators for select using (user_id = auth.uid() or public.is_coordinator());
create policy facilitators_write on public.event_facilitators for all to authenticated using (public.is_coordinator()) with check (public.is_coordinator());

-- registrations are added only through register() and register_walkin(); nobody inserts directly
drop policy if exists registrations_read   on public.registrations;
drop policy if exists registrations_delete on public.registrations;
drop policy if exists registrations_update on public.registrations;
create policy registrations_read   on public.registrations for select using (public.can_work(event_id));
create policy registrations_update on public.registrations for update to authenticated using (public.is_coordinator()) with check (public.is_coordinator());
create policy registrations_delete on public.registrations for delete to authenticated using (public.is_coordinator());

-- attendance is added only through record_scans()
drop policy if exists attendance_read   on public.attendance;
drop policy if exists attendance_delete on public.attendance;
create policy attendance_read   on public.attendance for select using (public.can_work(public.event_of_registration(registration_id)));
create policy attendance_delete on public.attendance for delete to authenticated using (public.is_coordinator());

-- ===================================================================== participant codes
-- 8 characters without look-alikes (no 0/O, 1/I/L), shown as XXXX-XXXX: about 850 billion possibilities
create or replace function public.new_code() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  b bytea; c text; i int;
begin
  loop
    b := extensions.gen_random_bytes(8);
    c := '';
    for i in 0..7 loop
      c := c || substr(alphabet, 1 + (get_byte(b, i) % 31), 1);
      if i = 3 then c := c || '-'; end if;
    end loop;
    exit when not exists (select 1 from public.registrations where code = c);
  end loop;
  return c;
end $$;

create or replace function public.clean_name(p text) returns text
language sql immutable as $$ select regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g') $$;

-- ===================================================================== registration (anyone, while the event is open)
create or replace function public.register(
  p_event text, p_full_name text, p_email text, p_role text, p_affiliation text, p_consent boolean)
returns json
language plpgsql security definer set search_path = public as $$
declare
  e public.events; r public.registrations; n int;
  v_name text := public.clean_name(p_full_name);
  v_mail text := lower(trim(coalesce(p_email, '')));
  v_aff  text := public.clean_name(p_affiliation);
begin
  select * into e from public.events where code = upper(trim(p_event));
  if e.id is null then raise exception 'EVENT_NOT_FOUND'; end if;
  if e.status <> 'open' then raise exception 'REGISTRATION_CLOSED'; end if;
  if not coalesce(p_consent, false) then raise exception 'CONSENT_REQUIRED'; end if;
  if length(v_name) < 2 or length(v_name) > 120 then raise exception 'NAME_INVALID'; end if;
  if v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_mail) > 200 then raise exception 'EMAIL_INVALID'; end if;
  if not (p_role = any(e.roles)) then raise exception 'ROLE_INVALID'; end if;
  if length(v_aff) < 2 or length(v_aff) > 160 then raise exception 'AFFILIATION_INVALID'; end if;
  if exists (select 1 from public.registrations where event_id = e.id and lower(email) = v_mail) then
    raise exception 'ALREADY_REGISTERED';
  end if;
  if e.capacity is not null then
    select count(*) into n from public.registrations where event_id = e.id;
    if n >= e.capacity then raise exception 'EVENT_FULL'; end if;
  end if;
  begin
    insert into public.registrations (event_id, code, full_name, email, role, affiliation, source, consent_at)
    values (e.id, public.new_code(), v_name, v_mail, p_role, v_aff, 'online', now())
    returning * into r;
  exception when unique_violation then
    raise exception 'ALREADY_REGISTERED';
  end;
  return json_build_object('code', r.code, 'full_name', r.full_name, 'role', r.role,
                           'affiliation', r.affiliation, 'event_code', e.code, 'event_title', e.title);
end $$;

-- ===================================================================== walk-in (coordinators and the event's facilitators)
-- p_code lets a phone that was offline keep the code it already showed on the ID
create or replace function public.register_walkin(
  p_event uuid, p_full_name text, p_email text, p_role text, p_affiliation text, p_code text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare
  e public.events; r public.registrations;
  v_name text := public.clean_name(p_full_name);
  v_mail text := lower(trim(coalesce(p_email, '')));
  v_aff  text := public.clean_name(p_affiliation);
  v_code text := upper(trim(coalesce(p_code, '')));
begin
  if not public.can_work(p_event) then raise exception 'NOT_ALLOWED'; end if;
  select * into e from public.events where id = p_event;
  if e.id is null then raise exception 'EVENT_NOT_FOUND'; end if;
  if length(v_name) < 2 or length(v_name) > 120 then raise exception 'NAME_INVALID'; end if;
  if v_mail <> '' and (v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_mail) > 200) then raise exception 'EMAIL_INVALID'; end if;
  if not (p_role = any(e.roles)) then raise exception 'ROLE_INVALID'; end if;
  if v_code <> '' then                                -- the same walk-in sent again: return it
    select * into r from public.registrations where code = v_code;
    if r.id is not null and r.event_id = e.id and r.full_name = v_name then
      return row_to_json(r);
    end if;
    if r.id is not null or v_code !~ '^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$' then v_code := ''; end if;
  end if;
  if v_mail <> '' and exists (select 1 from public.registrations where event_id = e.id and lower(email) = v_mail) then
    raise exception 'ALREADY_REGISTERED';
  end if;
  insert into public.registrations (event_id, code, full_name, email, role, affiliation, source, consent_at, created_by)
  values (e.id, case when v_code = '' then public.new_code() else v_code end, v_name, v_mail, p_role, v_aff, 'walk-in', now(), auth.uid())
  returning * into r;
  return row_to_json(r);
end $$;

-- ===================================================================== scans (a batch from one phone)
-- each scan: {id, code, session_id, kind: in|out, scanned_at, device}
-- each answer: {id, status: recorded|duplicate|unknown|other_event|not_allowed, registration_id, full_name, role, at}
create or replace function public.record_scans(p_scans jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s jsonb; ses public.sessions; r public.registrations; prev public.attendance;
  answers jsonb := '[]'::jsonb; v_status text; v_rows integer; v_at timestamptz;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  for s in select * from jsonb_array_elements(p_scans) loop
    ses := null; r := null; prev := null;
    v_at := coalesce((s->>'scanned_at')::timestamptz, now());
    select * into ses from public.sessions where id = (s->>'session_id')::uuid;
    if ses.id is null or not public.can_work(ses.event_id) or (s->>'kind') not in ('in', 'out') then
      answers := answers || jsonb_build_array(jsonb_build_object('id', s->>'id', 'status', 'not_allowed'));
      continue;
    end if;
    select * into r from public.registrations where code = upper(trim(s->>'code')) and event_id = ses.event_id;
    if r.id is null then
      answers := answers || jsonb_build_array(jsonb_build_object('id', s->>'id', 'status',
        case when exists (select 1 from public.registrations where code = upper(trim(s->>'code'))) then 'other_event' else 'unknown' end));
      continue;
    end if;
    -- a time out may come without a time in, but no time in is accepted after the time out
    -- (compared by when each was scanned, so a phone that was offline cannot reorder them)
    if s->>'kind' = 'in' then
      select * into prev from public.attendance where registration_id = r.id and session_id = ses.id and kind = 'out';
      if prev.id is not null and prev.scanned_at <= v_at
         and not exists (select 1 from public.attendance where id = (s->>'id')::uuid) then
        answers := answers || jsonb_build_array(jsonb_build_object('id', s->>'id', 'status', 'after_out',
          'registration_id', r.id, 'full_name', r.full_name, 'role', r.role, 'at', prev.scanned_at));
        continue;
      end if;
      prev := null;
    end if;
    insert into public.attendance (id, registration_id, session_id, kind, scanned_at, recorded_by, device)
    values ((s->>'id')::uuid, r.id, ses.id, s->>'kind', v_at, auth.uid(), left(coalesce(s->>'device', ''), 80))
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    select * into prev from public.attendance where registration_id = r.id and session_id = ses.id and kind = s->>'kind';
    v_status := case when v_rows > 0 or prev.id = (s->>'id')::uuid then 'recorded' else 'duplicate' end;
    answers := answers || jsonb_build_array(jsonb_build_object('id', s->>'id', 'status', v_status,
      'registration_id', r.id, 'full_name', r.full_name, 'role', r.role, 'at', prev.scanned_at));
  end loop;
  return answers;
end $$;

-- ===================================================================== staff (coordinators only)
-- the login itself is made in Supabase > Authentication > Users; this gives it a role in the app
create or replace function public.add_staff(p_email text, p_role text, p_full_name text)
returns json
language plpgsql security definer set search_path = public as $$
declare v_id uuid; s public.staff;
begin
  if not public.is_coordinator() then raise exception 'NOT_ALLOWED'; end if;
  if p_role not in ('coordinator', 'facilitator') then raise exception 'ROLE_INVALID'; end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then raise exception 'USER_NOT_FOUND'; end if;
  insert into public.staff (user_id, full_name, email, role)
  values (v_id, public.clean_name(p_full_name), lower(trim(p_email)), p_role)
  on conflict (user_id) do update set role = excluded.role, full_name = excluded.full_name, email = excluded.email
  returning * into s;
  return row_to_json(s);
end $$;

-- counts for the coordinator's overview
create or replace function public.event_counts(p_event uuid)
returns json
language sql stable security definer set search_path = public as $$
  select case when public.can_work(p_event) then json_build_object(
    'registrations', (select count(*) from public.registrations where event_id = p_event),
    'by_role', (select coalesce(json_object_agg(role, n), '{}'::json) from
                 (select role, count(*) n from public.registrations where event_id = p_event group by role) x),
    'sessions', (select coalesce(json_agg(json_build_object('id', s.id, 'name', s.name,
                   'in', (select count(*) from public.attendance a where a.session_id = s.id and a.kind = 'in'),
                   'out', (select count(*) from public.attendance a where a.session_id = s.id and a.kind = 'out'))
                   order by s.sort, s.name), '[]'::json) from public.sessions s where s.event_id = p_event)
  ) end;
$$;

revoke all on function public.new_code() from public, anon, authenticated;
grant execute on function public.register(text, text, text, text, text, boolean) to anon, authenticated;
grant execute on function public.register_walkin(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.record_scans(jsonb) to authenticated;
grant execute on function public.add_staff(text, text, text) to authenticated;
grant execute on function public.event_counts(uuid) to authenticated;

-- ===================================================================== ID designs (public images; coordinators upload)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('designs', 'designs', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists designs_select on storage.objects;
drop policy if exists designs_insert on storage.objects;
drop policy if exists designs_update on storage.objects;
drop policy if exists designs_delete on storage.objects;
create policy designs_select on storage.objects for select to authenticated using (bucket_id = 'designs' and public.is_coordinator());
create policy designs_insert on storage.objects for insert to authenticated with check (bucket_id = 'designs' and public.is_coordinator());
create policy designs_update on storage.objects for update to authenticated using (bucket_id = 'designs' and public.is_coordinator());
create policy designs_delete on storage.objects for delete to authenticated using (bucket_id = 'designs' and public.is_coordinator());

-- Done. Next: make your own login a coordinator (see docs/SETUP.md, step 3).
