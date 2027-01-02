-- CODE-X schema. Run in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null default 'student' check (role in ('admin','trainer','staff','student')),
  created_at timestamptz not null default now()
);
create table if not exists public.batches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  academic_year text,
  created_at timestamptz not null default now()
);
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  student_code text unique not null,
  full_name text not null,
  email text not null,
  phone text,
  batch_id uuid references public.batches(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  date date not null,
  status text not null check (status in ('present','absent','leave')),
  marked_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(student_id,date)
);
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  type text not null check (type in ('mcq','programming')),
  duration_minutes integer not null default 30 check(duration_minutes > 0),
  batch_id uuid references public.batches(id) on delete set null,
  instructions text,
  is_published boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  type text not null check(type in ('mcq','programming')),
  prompt text not null,
  options jsonb,
  correct_answer text,
  marks integer not null default 1,
  created_at timestamptz not null default now()
);
create table if not exists public.exam_submissions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  answers jsonb not null default '[]'::jsonb,
  score numeric not null default 0,
  max_score numeric not null default 0,
  submitted_at timestamptz not null default now()
);
create table if not exists public.certificates (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  certificate_no text unique not null,
  title text not null,
  pdf_base64 text,
  email_status text not null default 'not sent',
  issued_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- New auth users receive a student profile. Role is never taken from browser metadata.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id, full_name, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), 'student')
  on conflict (id) do nothing;
  -- Link a pre-created student record when the student signs up with that email.
  update public.students set user_id = new.id
    where lower(email) = lower(new.email) and user_id is null;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Also link an account that was created before the admin entered the student record.
create or replace function public.link_student_account()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.user_id is null then
    select u.id into new.user_id from auth.users u
      where lower(u.email) = lower(new.email) limit 1;
  end if;
  return new;
end;
$$;
drop trigger if exists link_student_account_before_insert on public.students;
create trigger link_student_account_before_insert before insert on public.students
for each row execute function public.link_student_account();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.profiles where id=auth.uid() and role='admin'); $$;

alter table public.profiles enable row level security;
alter table public.batches enable row level security;
alter table public.students enable row level security;
alter table public.attendance enable row level security;
alter table public.exams enable row level security;
alter table public.questions enable row level security;
alter table public.exam_submissions enable row level security;
alter table public.certificates enable row level security;

-- Profiles
create policy "profile read self or admin" on public.profiles for select using (id=auth.uid() or public.is_admin());
create policy "profile update self or admin" on public.profiles for update using (id=auth.uid() or public.is_admin()) with check (id=auth.uid() or public.is_admin());
-- Do not allow a user to promote themselves: trigger protection on role changes.
create or replace function public.prevent_role_escalation()
returns trigger language plpgsql as $$
begin
 if new.role is distinct from old.role and not public.is_admin() then
   raise exception 'Only an administrator can change account roles';
 end if;
 return new;
end $$;
drop trigger if exists protect_profile_role on public.profiles;
create trigger protect_profile_role before update on public.profiles for each row execute function public.prevent_role_escalation();

-- Batches
create policy "batches read authenticated" on public.batches for select to authenticated using (true);
create policy "batches admin all" on public.batches for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- Student directory: students can see their own linked row; admins can manage all.
create policy "students read own or admin" on public.students for select to authenticated using (user_id=auth.uid() or public.is_admin());
create policy "students admin insert" on public.students for insert to authenticated with check (public.is_admin());
create policy "students admin update" on public.students for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "students admin delete" on public.students for delete to authenticated using (public.is_admin());
-- Attendance
create policy "attendance read own or admin" on public.attendance for select to authenticated using (exists(select 1 from public.students s where s.id=student_id and s.user_id=auth.uid()) or public.is_admin());
create policy "attendance admin insert" on public.attendance for insert to authenticated with check (public.is_admin());
create policy "attendance admin update" on public.attendance for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "attendance admin delete" on public.attendance for delete to authenticated using (public.is_admin());
-- Exams / questions
create policy "exams read published or admin" on public.exams for select to authenticated using (is_published or public.is_admin());
create policy "exams admin manage" on public.exams for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "questions read authenticated" on public.questions for select to authenticated using (exists(select 1 from public.exams e where e.id=exam_id and (e.is_published or public.is_admin())));
create policy "questions admin manage" on public.questions for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- Submission ownership is linked via students.user_id.
create policy "submission read own or admin" on public.exam_submissions for select to authenticated using (exists(select 1 from public.students s where s.id=student_id and s.user_id=auth.uid()) or public.is_admin());
create policy "submission insert own" on public.exam_submissions for insert to authenticated with check (exists(select 1 from public.students s where s.id=student_id and s.user_id=auth.uid()));
create policy "submission admin update" on public.exam_submissions for update to authenticated using (public.is_admin()) with check (public.is_admin());
-- Certificates
create policy "certificate read own or admin" on public.certificates for select to authenticated using (exists(select 1 from public.students s where s.id=student_id and s.user_id=auth.uid()) or public.is_admin());
create policy "certificate admin insert" on public.certificates for insert to authenticated with check (public.is_admin());
create policy "certificate admin update" on public.certificates for update to authenticated using (public.is_admin()) with check (public.is_admin());

grant usage on schema public to authenticated;
grant select,insert,update,delete on all tables in schema public to authenticated;
