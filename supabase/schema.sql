-- =====================================================================
--  Staff Attendance — database setup for Supabase (free tier)
--
--  How to use: Supabase dashboard -> SQL Editor -> New query ->
--  paste this whole file -> Run.  It is safe to run again later
--  (it only adds what is missing and replaces the functions).
--
--  Nothing secret lives in this file.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
--  Tables
-- ---------------------------------------------------------------------

create table if not exists public.settings (
  id                    int primary key default 1 check (id = 1),
  company_name          text not null default 'Our Company',
  brand_color           text not null default '#0f766e',
  timezone              text not null default 'Asia/Kuala_Lumpur',
  work_days             int[] not null default '{1,2,3,4,5}',  -- ISO weekday: 1 = Monday ... 7 = Sunday
  require_selfie        boolean not null default true,
  selfie_retention_days int not null default 90,
  ot_min_minutes        int not null default 30,   -- overtime shorter than this is ignored
  gps_tolerance_m       int not null default 50,   -- extra metres allowed for weak GPS
  last_backup_at        timestamptz,
  last_selfie_cleanup   timestamptz,
  updated_at            timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict do nothing;

create table if not exists public.sites (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  lat        double precision not null,
  lng        double precision not null,
  radius_m   int not null default 150 check (radius_m between 20 and 5000),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.shifts (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  start_time    time not null,
  end_time      time not null,              -- if earlier than start_time the shift ends the next day
  break_minutes int not null default 60,
  grace_minutes int not null default 5,     -- minutes after start before someone counts as late
  color         text not null default '#0f766e',
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists public.profiles (
  id               uuid primary key references auth.users(id) on delete cascade,
  full_name        text not null default '',
  email            text,
  phone            text,
  employee_no      text,
  role             text not null default 'staff' check (role in ('staff','admin')),
  field_staff      boolean not null default false,   -- sales/field staff may clock in away from the office
  default_shift_id uuid references public.shifts(id) on delete set null,
  join_date        date,
  gender           text check (gender in ('male','female')),
  active           boolean not null default false,   -- an admin must approve new sign-ups
  created_at       timestamptz not null default now()
);

create table if not exists public.roster (
  staff_id  uuid not null references public.profiles(id) on delete cascade,
  work_date date not null,
  shift_id  uuid references public.shifts(id) on delete cascade,  -- null = rest day / off
  primary key (staff_id, work_date)
);

create table if not exists public.attendance (
  id                 uuid primary key default gen_random_uuid(),
  staff_id           uuid not null references public.profiles(id) on delete cascade,
  work_date          date not null,
  shift_id           uuid references public.shifts(id) on delete set null,
  shift_name         text,
  shift_start_at     timestamptz,
  shift_end_at       timestamptz,
  break_minutes      int not null default 0,
  grace_minutes      int not null default 0,

  clock_in_at        timestamptz not null,
  in_lat             double precision,
  in_lng             double precision,
  in_accuracy_m      double precision,
  in_type            text not null default 'office' check (in_type in ('office','field','manual')),
  in_site_id         uuid references public.sites(id) on delete set null,
  in_distance_m      int,
  in_address         text,
  in_place           text,          -- customer / place name typed by field staff
  selfie_path        text,
  selfie_deleted     boolean not null default false,

  clock_out_at       timestamptz,
  out_lat            double precision,
  out_lng            double precision,
  out_accuracy_m     double precision,
  out_type           text check (out_type in ('office','field','manual')),
  out_site_id        uuid references public.sites(id) on delete set null,
  out_address        text,
  out_place          text,

  late_minutes       int not null default 0,
  early_out_minutes  int not null default 0,
  ot_minutes         int not null default 0,
  worked_minutes     int not null default 0,
  edited             boolean not null default false,
  note               text,
  created_at         timestamptz not null default now()
);
create index if not exists attendance_staff_date on public.attendance (staff_id, work_date);
create index if not exists attendance_date on public.attendance (work_date);

create table if not exists public.attendance_edits (
  id            bigint generated always as identity primary key,
  attendance_id uuid,
  staff_id      uuid,
  edited_by     uuid references public.profiles(id) on delete set null,
  edited_at     timestamptz not null default now(),
  action        text not null,      -- create / update / delete
  reason        text not null,
  before        jsonb,
  after         jsonb
);

create table if not exists public.leave_types (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique,
  name           text not null,
  rule           text not null check (rule in ('annual','sick','fixed','unlimited')),
  fixed_days     numeric(5,1) not null default 0,
  paid           boolean not null default true,
  counts_against text,               -- e.g. emergency leave is taken from annual leave ('AL')
  gender         text check (gender in ('male','female')),
  active         boolean not null default true,
  sort           int not null default 0
);

-- Defaults follow the Employment Act 1955 (all editable on the dashboard).
insert into public.leave_types (code, name, rule, fixed_days, paid, counts_against, gender, sort) values
  ('AL',  'Annual leave',          'annual',    0,  true,  null, null,     1),
  ('MC',  'Sick leave',            'sick',      0,  true,  null, null,     2),
  ('EL',  'Emergency leave',       'unlimited', 0,  true,  'AL', null,     3),
  ('HL',  'Hospitalisation leave', 'fixed',     60, true,  null, null,     4),
  ('ML',  'Maternity leave',       'fixed',     98, true,  null, 'female', 5),
  ('PL',  'Paternity leave',       'fixed',     7,  true,  null, 'male',   6),
  ('UL',  'Unpaid leave',          'unlimited', 0,  false, null, null,     7)
on conflict (code) do nothing;

create table if not exists public.leave_overrides (
  staff_id      uuid not null references public.profiles(id) on delete cascade,
  year          int not null,
  leave_type_id uuid not null references public.leave_types(id) on delete cascade,
  days          numeric(5,1) not null,       -- replaces the default entitlement (include carry-forward here)
  primary key (staff_id, year, leave_type_id)
);

create table if not exists public.leave_requests (
  id            uuid primary key default gen_random_uuid(),
  staff_id      uuid not null references public.profiles(id) on delete cascade,
  leave_type_id uuid not null references public.leave_types(id),
  start_date    date not null,
  end_date      date not null,
  days          numeric(5,1) not null check (days > 0),
  reason        text,
  status        text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by    uuid references public.profiles(id) on delete set null,
  decided_at    timestamptz,
  admin_note    text,
  created_at    timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists leave_staff on public.leave_requests (staff_id, start_date);

-- ---------------------------------------------------------------------
--  Helpers
-- ---------------------------------------------------------------------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and active);
$$;

create or replace function public.company_tz() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select timezone from settings where id = 1), 'Asia/Kuala_Lumpur');
$$;

-- distance in metres between two GPS points
create or replace function public.distance_m(lat1 double precision, lng1 double precision,
                                              lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2) +
           cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

-- Which shift does a person work on a given date?
-- Roster entry wins; otherwise their default shift on company work days.
-- Returns no row for a rest day.
create or replace function public.shift_for(p_staff uuid, p_date date)
returns table (shift_id uuid, shift_name text, start_at timestamptz, end_at timestamptz,
               break_minutes int, grace_minutes int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_shift uuid;
  v_has_roster boolean;
  v_tz text := company_tz();
  v_days int[] := coalesce((select work_days from settings where id = 1), '{1,2,3,4,5}');
  s record;
begin
  select true, r.shift_id into v_has_roster, v_shift
    from roster r where r.staff_id = p_staff and r.work_date = p_date;
  if v_has_roster then
    if v_shift is null then return; end if;           -- rostered off
  else
    if not (extract(isodow from p_date)::int = any (v_days)) then
      return;                                          -- not a work day
    end if;
    select default_shift_id into v_shift from profiles where id = p_staff;
    if v_shift is null then return; end if;
  end if;

  select * into s from shifts where id = v_shift;
  if not found then return; end if;
  shift_id      := s.id;
  shift_name    := s.name;
  start_at      := (p_date + s.start_time) at time zone v_tz;
  end_at        := ((p_date + case when s.end_time <= s.start_time then 1 else 0 end) + s.end_time) at time zone v_tz;
  break_minutes := s.break_minutes;
  grace_minutes := s.grace_minutes;
  return next;
end $$;

-- Recalculate late / overtime / worked minutes whenever a row changes.
create or replace function public.attendance_calc() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_ot_min int := coalesce((select ot_min_minutes from settings where id = 1), 30);
  v_late int; v_ot int; v_early int; v_worked int;
begin
  new.late_minutes := 0; new.early_out_minutes := 0; new.ot_minutes := 0; new.worked_minutes := 0;

  if new.shift_start_at is not null then
    v_late := floor(extract(epoch from (new.clock_in_at - new.shift_start_at)) / 60);
    if v_late > coalesce(new.grace_minutes, 0) then new.late_minutes := v_late; end if;
  end if;

  if new.clock_out_at is not null then
    v_worked := floor(extract(epoch from (new.clock_out_at - new.clock_in_at)) / 60);
    if v_worked > 300 then v_worked := v_worked - coalesce(new.break_minutes, 0); end if;  -- break only on 5h+ days
    new.worked_minutes := greatest(v_worked, 0);

    if new.shift_end_at is not null then
      -- overtime = time worked after the shift ended (not counting time before clock-in)
      v_ot := floor(extract(epoch from (new.clock_out_at - greatest(new.shift_end_at, new.clock_in_at))) / 60);
      if v_ot >= v_ot_min then new.ot_minutes := v_ot; end if;
      v_early := floor(extract(epoch from (new.shift_end_at - new.clock_out_at)) / 60);
      if v_early > 0 then new.early_out_minutes := v_early; end if;
    elsif new.worked_minutes > 0 then
      -- rest day / no shift: everything worked is overtime
      if new.worked_minutes >= v_ot_min then new.ot_minutes := new.worked_minutes; end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists attendance_calc on public.attendance;
create trigger attendance_calc before insert or update on public.attendance
  for each row execute function public.attendance_calc();

-- New sign-ups get a profile. The very first person becomes the admin.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_first boolean;
begin
  select not exists (select 1 from profiles where role = 'admin') into v_first;
  insert into profiles (id, full_name, email, phone, role, active)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', ''),
          case when new.raw_user_meta_data->>'login' = 'phone' then null else new.email end,
          new.raw_user_meta_data->>'phone',
          case when v_first then 'admin' else 'staff' end,
          v_first)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
--  Clock in / clock out (all checks happen here, on the server,
--  using the server's clock, so the phone's time cannot be faked)
-- ---------------------------------------------------------------------

create or replace function public.clock_in(p_lat double precision, p_lng double precision,
                                           p_accuracy double precision default null,
                                           p_selfie_path text default null,
                                           p_place text default null,
                                           p_address text default null)
returns public.attendance
language plpgsql security definer set search_path = public as $$
declare
  me profiles;
  cfg settings;
  v_now timestamptz := now();
  v_tz text := company_tz();
  v_today date := (now() at time zone company_tz())::date;
  v_date date;
  v_site sites;
  v_dist double precision;
  v_type text;
  sh record;
  row attendance;
begin
  select * into me from profiles where id = auth.uid();
  if not found or not me.active then
    raise exception 'Your account is not active yet. Please ask your admin to approve it.';
  end if;
  select * into cfg from settings where id = 1;

  if exists (select 1 from attendance where staff_id = me.id and clock_out_at is null
             and clock_in_at > v_now - interval '20 hours') then
    raise exception 'You are already clocked in. Please clock out first.';
  end if;

  if p_lat is null or p_lng is null then
    raise exception 'Location is required to clock in. Please turn on GPS / location.';
  end if;

  if cfg.require_selfie and (p_selfie_path is null or p_selfie_path not like me.id::text || '/%') then
    raise exception 'A selfie is required to clock in.';
  end if;

  -- nearest active site
  select s.* into v_site
    from sites s where s.active order by distance_m(p_lat, p_lng, s.lat, s.lng) limit 1;
  if found then
    v_dist := distance_m(p_lat, p_lng, v_site.lat, v_site.lng);
  end if;

  if v_dist is not null and v_dist <= v_site.radius_m + least(coalesce(p_accuracy, 0), cfg.gps_tolerance_m) then
    v_type := 'office';
  elsif me.field_staff then
    v_type := 'field';
  elsif v_dist is null then
    raise exception 'No office location has been set up yet. Please ask your admin.';
  else
    raise exception 'You are % m away from %. Please clock in at the office.', round(v_dist), v_site.name;
  end if;

  -- Which shift? Yesterday's overnight shift if it is still running, else today's.
  select * into sh from shift_for(me.id, v_today - 1) where end_at > v_now and start_at::date <> end_at::date;
  if found then
    v_date := v_today - 1;
  else
    v_date := v_today;
    select * into sh from shift_for(me.id, v_today);
  end if;

  insert into attendance (staff_id, work_date, shift_id, shift_name, shift_start_at, shift_end_at,
                          break_minutes, grace_minutes, clock_in_at, in_lat, in_lng, in_accuracy_m,
                          in_type, in_site_id, in_distance_m, in_address, in_place, selfie_path)
  values (me.id, v_date, sh.shift_id, sh.shift_name, sh.start_at, sh.end_at,
          coalesce(sh.break_minutes, 0), coalesce(sh.grace_minutes, 0), v_now, p_lat, p_lng, p_accuracy,
          v_type, case when v_type = 'office' then v_site.id end, round(v_dist),
          left(p_address, 300), left(nullif(trim(p_place), ''), 120), p_selfie_path)
  returning * into row;
  return row;
end $$;

create or replace function public.clock_out(p_lat double precision, p_lng double precision,
                                            p_accuracy double precision default null,
                                            p_place text default null,
                                            p_address text default null)
returns public.attendance
language plpgsql security definer set search_path = public as $$
declare
  me profiles;
  cfg settings;
  v_site sites;
  v_dist double precision;
  v_type text;
  row attendance;
begin
  select * into me from profiles where id = auth.uid();
  if not found or not me.active then
    raise exception 'Your account is not active.';
  end if;
  select * into cfg from settings where id = 1;

  select * into row from attendance
   where staff_id = me.id and clock_out_at is null and clock_in_at > now() - interval '20 hours'
   order by clock_in_at desc limit 1;
  if not found then
    raise exception 'You are not clocked in.';
  end if;

  if p_lat is null or p_lng is null then
    raise exception 'Location is required to clock out. Please turn on GPS / location.';
  end if;

  select s.* into v_site from sites s where s.active
    order by distance_m(p_lat, p_lng, s.lat, s.lng) limit 1;
  if found then v_dist := distance_m(p_lat, p_lng, v_site.lat, v_site.lng); end if;

  if v_dist is not null and v_dist <= v_site.radius_m + least(coalesce(p_accuracy, 0), cfg.gps_tolerance_m) then
    v_type := 'office';
  elsif me.field_staff then
    v_type := 'field';
  else
    raise exception 'You are % m away from %. Please clock out at the office.', round(v_dist), v_site.name;
  end if;

  update attendance set
    clock_out_at = now(), out_lat = p_lat, out_lng = p_lng, out_accuracy_m = p_accuracy,
    out_type = v_type, out_site_id = case when v_type = 'office' then v_site.id end,
    out_address = left(p_address, 300), out_place = left(nullif(trim(p_place), ''), 120)
  where id = row.id
  returning * into row;
  return row;
end $$;

-- ---------------------------------------------------------------------
--  Admin tools
-- ---------------------------------------------------------------------

-- Add or fix an attendance record. Every change is logged with a reason.
create or replace function public.admin_save_attendance(p_id uuid, p_staff uuid, p_work_date date,
                                                        p_clock_in timestamptz, p_clock_out timestamptz,
                                                        p_reason text)
returns public.attendance
language plpgsql security definer set search_path = public as $$
declare
  old attendance;
  row attendance;
  sh record;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason for the change.'; end if;
  if p_clock_in is null then raise exception 'Clock-in time is required.'; end if;
  if p_clock_out is not null and p_clock_out <= p_clock_in then
    raise exception 'Clock-out must be after clock-in.';
  end if;

  select * into sh from shift_for(p_staff, p_work_date);

  if p_id is null then
    insert into attendance (staff_id, work_date, shift_id, shift_name, shift_start_at, shift_end_at,
                            break_minutes, grace_minutes, clock_in_at, clock_out_at, in_type, out_type,
                            edited, note)
    values (p_staff, p_work_date, sh.shift_id, sh.shift_name, sh.start_at, sh.end_at,
            coalesce(sh.break_minutes, 0), coalesce(sh.grace_minutes, 0), p_clock_in, p_clock_out,
            'manual', case when p_clock_out is not null then 'manual' end, true, p_reason)
    returning * into row;
    insert into attendance_edits (attendance_id, staff_id, edited_by, action, reason, after)
    values (row.id, p_staff, auth.uid(), 'create', p_reason, to_jsonb(row));
  else
    select * into old from attendance where id = p_id;
    if not found then raise exception 'Record not found.'; end if;
    update attendance set
      work_date = p_work_date,
      shift_id = coalesce(sh.shift_id, case when old.work_date = p_work_date then old.shift_id end),
      shift_name = coalesce(sh.shift_name, case when old.work_date = p_work_date then old.shift_name end),
      shift_start_at = coalesce(sh.start_at, case when old.work_date = p_work_date then old.shift_start_at end),
      shift_end_at = coalesce(sh.end_at, case when old.work_date = p_work_date then old.shift_end_at end),
      clock_in_at = p_clock_in,
      in_type = case when old.clock_in_at = p_clock_in then old.in_type else 'manual' end,
      clock_out_at = p_clock_out,
      out_type = case when p_clock_out is null then null
                      when old.clock_out_at = p_clock_out then old.out_type else 'manual' end,
      edited = true,
      note = p_reason
    where id = p_id returning * into row;
    insert into attendance_edits (attendance_id, staff_id, edited_by, action, reason, before, after)
    values (row.id, row.staff_id, auth.uid(), 'update', p_reason, to_jsonb(old), to_jsonb(row));
  end if;
  return row;
end $$;

create or replace function public.admin_delete_attendance(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare old attendance;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give a reason.'; end if;
  select * into old from attendance where id = p_id;
  if not found then return; end if;
  delete from attendance where id = p_id;
  insert into attendance_edits (attendance_id, staff_id, edited_by, action, reason, before)
  values (p_id, old.staff_id, auth.uid(), 'delete', p_reason, to_jsonb(old));
end $$;

-- Set a new password for a staff member who forgot theirs.
create or replace function public.admin_set_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Password must be at least 6 characters.'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
                        updated_at = now()
   where id = p_user;
end $$;

-- Selfies older than the retention period (the dashboard deletes the files, then calls the next function).
create or replace function public.expired_selfies(p_limit int default 500)
returns table (id uuid, selfie_path text)
language sql stable security definer set search_path = public as $$
  select a.id, a.selfie_path from attendance a
   where is_admin() and a.selfie_path is not null and not a.selfie_deleted
     and a.clock_in_at < now() - make_interval(days => (select selfie_retention_days from settings where id = 1))
   order by a.clock_in_at limit p_limit;
$$;

create or replace function public.mark_selfies_deleted(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  update attendance set selfie_deleted = true, selfie_path = null where id = any (p_ids);
  update settings set last_selfie_cleanup = now() where id = 1;
end $$;

-- ---------------------------------------------------------------------
--  Leave balances (Employment Act 1955 defaults, overridable per person)
-- ---------------------------------------------------------------------

create or replace function public.leave_balances(p_staff uuid, p_year int)
returns table (leave_type_id uuid, code text, name text, entitled numeric, taken numeric,
               pending numeric, remaining numeric, unlimited boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  me profiles;
  v_years numeric;
begin
  if p_staff <> auth.uid() and not is_admin() then raise exception 'Not allowed.'; end if;
  select * into me from profiles where id = p_staff;
  -- completed years of service at the start of the year
  v_years := case when me.join_date is null then 0
                  else greatest(0, extract(year from age(make_date(p_year, 1, 1), me.join_date))) end;

  return query
  with used as (
    select lt2.id as type_id,
           coalesce(sum(r.days) filter (where r.status = 'approved'), 0) as taken,
           coalesce(sum(r.days) filter (where r.status = 'pending'), 0)  as pending
      from leave_types lt2
      left join leave_types child on child.id = lt2.id or child.counts_against = lt2.code
      left join leave_requests r on r.leave_type_id = child.id and r.staff_id = p_staff
                                 and extract(year from r.start_date) = p_year
     group by lt2.id
  ), ent as (
    select lt.*, coalesce(o.days,
             case lt.rule
               when 'annual' then case when v_years < 2 then 8 when v_years < 5 then 12 else 16 end
               when 'sick'   then case when v_years < 2 then 14 when v_years < 5 then 18 else 22 end
               when 'fixed'  then lt.fixed_days
               else null end) as days
      from leave_types lt
      left join leave_overrides o on o.leave_type_id = lt.id and o.staff_id = p_staff and o.year = p_year
     where lt.active and (lt.gender is null or me.gender is null or lt.gender = me.gender)
  )
  select e.id, e.code, e.name, e.days::numeric, u.taken::numeric, u.pending::numeric,
         case when e.counts_against is not null then null
              when e.days is null then null
              else (e.days - u.taken)::numeric end,
         (e.days is null or e.counts_against is not null)
    from ent e join used u on u.type_id = e.id
   order by e.sort;
end $$;

-- ---------------------------------------------------------------------
--  Reports
-- ---------------------------------------------------------------------

-- Everyone's status for one day (dashboard "Today" view)
create or replace function public.daily_status(p_date date)
returns table (staff_id uuid, full_name text, employee_no text, field_staff boolean,
               shift_name text, shift_start_at timestamptz, shift_end_at timestamptz,
               attendance_id uuid, clock_in_at timestamptz, clock_out_at timestamptz,
               in_type text, in_place text, in_address text, in_lat double precision, in_lng double precision,
               late_minutes int, ot_minutes int, selfie_path text, leave_name text, status text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.employee_no, p.field_staff,
         coalesce(a.shift_name, sh.shift_name), coalesce(a.shift_start_at, sh.start_at), coalesce(a.shift_end_at, sh.end_at),
         a.id, a.clock_in_at, a.clock_out_at, a.in_type, a.in_place, a.in_address, a.in_lat, a.in_lng,
         a.late_minutes, a.ot_minutes, a.selfie_path, lv.name,
         case
           when a.id is not null and a.clock_out_at is null and a.late_minutes > 0 then 'late'
           when a.id is not null and a.clock_out_at is null then 'in'
           when a.id is not null and a.late_minutes > 0 then 'late-out'
           when a.id is not null then 'out'
           when lv.name is not null then 'leave'
           when sh.shift_name is null then 'off'
           when now() < sh.start_at then 'not-yet'
           else 'absent'
         end
    from profiles p
    left join lateral (select * from shift_for(p.id, p_date)) sh on true
    left join lateral (select * from attendance x where x.staff_id = p.id and x.work_date = p_date
                        order by x.clock_in_at desc limit 1) a on true
    left join lateral (select t.name from leave_requests r join leave_types t on t.id = r.leave_type_id
                        where r.staff_id = p.id and r.status = 'approved'
                          and p_date between r.start_date and r.end_date limit 1) lv on true
   where is_admin() and p.active
   order by p.full_name;
$$;

-- Monthly summary per person, for payroll
create or replace function public.monthly_report(p_from date, p_to date)
returns table (staff_id uuid, full_name text, employee_no text,
               scheduled_days int, days_worked int, absent_days int, leave_days numeric, unpaid_leave_days numeric,
               late_count int, late_minutes int, early_out_minutes int, ot_minutes int, worked_minutes int,
               field_checkins int, missing_clock_out int)
language sql stable security definer set search_path = public as $$
  with days as (
    select d::date as day from generate_series(p_from, p_to, interval '1 day') d
  ), sched as (
    -- only count days from when the person started using the app (or joined, if later)
    select p.id as staff_id, d.day, (select count(*) from shift_for(p.id, d.day)) > 0 as scheduled
      from profiles p cross join days d
     where p.active
       and d.day >= greatest(coalesce(p.join_date, date '1900-01-01'), (p.created_at at time zone company_tz())::date)
  ), lv as (
    select r.staff_id, d.day, bool_or(not t.paid) as unpaid
      from leave_requests r join leave_types t on t.id = r.leave_type_id
      join days d on d.day between r.start_date and r.end_date
     where r.status = 'approved' group by r.staff_id, d.day
  ), att as (
    select a.staff_id,
           count(distinct a.work_date)::int as days_worked,
           count(*) filter (where a.late_minutes > 0)::int as late_count,
           sum(a.late_minutes)::int as late_minutes,
           sum(a.early_out_minutes)::int as early_out_minutes,
           sum(a.ot_minutes)::int as ot_minutes,
           sum(a.worked_minutes)::int as worked_minutes,
           count(*) filter (where a.in_type = 'field')::int as field_checkins,
           count(*) filter (where a.clock_out_at is null)::int as missing_clock_out
      from attendance a where a.work_date between p_from and p_to group by a.staff_id
  ), per as (
    select s.staff_id,
           count(*) filter (where s.scheduled)::int as scheduled_days,
           count(*) filter (where s.scheduled and s.day <= (now() at time zone company_tz())::date
                              and lv.day is null
                              and not exists (select 1 from attendance a where a.staff_id = s.staff_id and a.work_date = s.day))::int as absent_days,
           (count(*) filter (where lv.day is not null and s.scheduled))::numeric as leave_days,
           (count(*) filter (where lv.unpaid and s.scheduled))::numeric as unpaid_leave_days
      from sched s left join lv on lv.staff_id = s.staff_id and lv.day = s.day
     group by s.staff_id
  )
  select p.id, p.full_name, p.employee_no,
         per.scheduled_days, coalesce(att.days_worked, 0), per.absent_days, per.leave_days, per.unpaid_leave_days,
         coalesce(att.late_count, 0), coalesce(att.late_minutes, 0), coalesce(att.early_out_minutes, 0),
         coalesce(att.ot_minutes, 0), coalesce(att.worked_minutes, 0),
         coalesce(att.field_checkins, 0), coalesce(att.missing_clock_out, 0)
    from profiles p join per on per.staff_id = p.id
    left join att on att.staff_id = p.id
   where is_admin()
   order by p.full_name;
$$;

-- ---------------------------------------------------------------------
--  Row level security: staff only ever see their own records,
--  admins see everything. Attendance can only be written by the
--  functions above.
-- ---------------------------------------------------------------------

alter table public.settings         enable row level security;
alter table public.sites            enable row level security;
alter table public.shifts           enable row level security;
alter table public.profiles         enable row level security;
alter table public.roster           enable row level security;
alter table public.attendance       enable row level security;
alter table public.attendance_edits enable row level security;
alter table public.leave_types      enable row level security;
alter table public.leave_overrides  enable row level security;
alter table public.leave_requests   enable row level security;

do $$
declare t text;
begin
  -- drop old policies so this file can be re-run
  for t in select format('drop policy if exists %I on %I.%I', policyname, schemaname, tablename)
             from pg_policies where schemaname = 'public' loop
    execute t;
  end loop;
end $$;

create policy read_all  on public.settings for select to authenticated using (true);
create policy admin_upd on public.settings for update to authenticated using (is_admin()) with check (is_admin());

create policy read_all  on public.sites for select to authenticated using (true);
create policy admin_all on public.sites for all to authenticated using (is_admin()) with check (is_admin());

create policy read_all  on public.shifts for select to authenticated using (true);
create policy admin_all on public.shifts for all to authenticated using (is_admin()) with check (is_admin());

create policy read_all  on public.leave_types for select to authenticated using (true);
create policy admin_all on public.leave_types for all to authenticated using (is_admin()) with check (is_admin());

create policy read_own  on public.profiles for select to authenticated using (id = auth.uid() or is_admin());
create policy admin_upd on public.profiles for update to authenticated using (is_admin()) with check (is_admin());
create policy admin_del on public.profiles for delete to authenticated using (is_admin() and id <> auth.uid());

create policy read_own  on public.roster for select to authenticated using (staff_id = auth.uid() or is_admin());
create policy admin_all on public.roster for all to authenticated using (is_admin()) with check (is_admin());

create policy read_own  on public.attendance for select to authenticated using (staff_id = auth.uid() or is_admin());

create policy admin_read on public.attendance_edits for select to authenticated using (is_admin());

create policy read_own  on public.leave_overrides for select to authenticated using (staff_id = auth.uid() or is_admin());
create policy admin_all on public.leave_overrides for all to authenticated using (is_admin()) with check (is_admin());

create policy read_own   on public.leave_requests for select to authenticated using (staff_id = auth.uid() or is_admin());
create policy apply_own  on public.leave_requests for insert to authenticated
  with check (staff_id = auth.uid() and status = 'pending' and decided_by is null);
create policy cancel_own on public.leave_requests for update to authenticated
  using (staff_id = auth.uid() and status = 'pending')
  with check (staff_id = auth.uid() and status in ('pending', 'cancelled') and decided_by is null);
create policy admin_all  on public.leave_requests for all to authenticated using (is_admin()) with check (is_admin());

-- Staff cannot change their own role or approve themselves (profiles have no staff update policy).
-- Lock down functions that should not be called directly by the public.
revoke execute on function public.shift_for(uuid, date) from public, anon, authenticated;  -- used internally only
revoke all on function public.handle_new_user() from anon, authenticated;
revoke all on function public.attendance_calc() from anon, authenticated;

-- ---------------------------------------------------------------------
--  Selfie storage (private bucket, ~1 MB max per photo, JPEG only)
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('selfies', 'selfies', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists selfie_upload_own on storage.objects;
drop policy if exists selfie_read       on storage.objects;
drop policy if exists selfie_admin_del  on storage.objects;

create policy selfie_upload_own on storage.objects for insert to authenticated
  with check (bucket_id = 'selfies' and (storage.foldername(name))[1] = auth.uid()::text);
create policy selfie_read on storage.objects for select to authenticated
  using (bucket_id = 'selfies' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
create policy selfie_admin_del on storage.objects for delete to authenticated
  using (bucket_id = 'selfies' and public.is_admin());
