-- CODE-X complete feature migration
-- Run AFTER schema.sql, website-content.sql and exam-password-migration.sql.
-- Safe to re-run: tables, columns, indexes and policies are guarded.

create extension if not exists pgcrypto;

-- The application supports Admin, Trainer, Staff and Student roles.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin','trainer','staff','student'));

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin','trainer','staff')
  );
$$;

-- Manual marks entered by Admin / Trainer / Staff.
create table if not exists public.student_marks (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  subject text not null,
  assessment_name text not null,
  marks_obtained numeric(8,2) not null check (marks_obtained >= 0),
  max_marks numeric(8,2) not null check (max_marks > 0 and marks_obtained <= max_marks),
  assessment_date date not null default current_date,
  entered_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists student_marks_student_date_idx
  on public.student_marks(student_id, assessment_date desc);
alter table public.student_marks enable row level security;
drop policy if exists "Marks visible to owner or staff" on public.student_marks;
create policy "Marks visible to owner or staff" on public.student_marks
  for select to authenticated using (
    public.is_staff() or exists (
      select 1 from public.students s
      where s.id = student_id and s.user_id = auth.uid()
    )
  );
drop policy if exists "Staff manage marks" on public.student_marks;
create policy "Staff manage marks" on public.student_marks
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- Assignments and student submissions.
create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  batch_id uuid references public.batches(id) on delete set null,
  due_date date,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists assignments_batch_active_idx
  on public.assignments(batch_id, is_active, created_at desc);

create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  answer text not null default '',
  submitted_at timestamptz not null default now(),
  unique (assignment_id, student_id)
);
create index if not exists assignment_submissions_assignment_idx
  on public.assignment_submissions(assignment_id, submitted_at desc);

alter table public.assignments enable row level security;
alter table public.assignment_submissions enable row level security;
drop policy if exists "Staff manage assignments" on public.assignments;
create policy "Staff manage assignments" on public.assignments
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "Students read active batch assignments" on public.assignments;
create policy "Students read active batch assignments" on public.assignments
  for select to authenticated using (
    is_active = true and exists (
      select 1 from public.students s
      where s.user_id = auth.uid() and s.batch_id = assignments.batch_id
    )
  );
drop policy if exists "Staff read assignment submissions" on public.assignment_submissions;
create policy "Staff read assignment submissions" on public.assignment_submissions
  for select to authenticated using (public.is_staff());
drop policy if exists "Students manage own assignment submission" on public.assignment_submissions;
create policy "Students manage own assignment submission" on public.assignment_submissions
  for all to authenticated using (
    exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  ) with check (
    exists (select 1 from public.students s where s.id = student_id and s.user_id = auth.uid())
  );

-- Learning resources. The front end uses the private 'learning-resources' bucket.
create table if not exists public.learning_resources (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  resource_type text not null default 'notes' check (resource_type in ('syllabus','notes')),
  batch_id uuid references public.batches(id) on delete set null,
  academic_year text,
  file_path text,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists learning_resources_batch_created_idx
  on public.learning_resources(batch_id, created_at desc);
alter table public.learning_resources enable row level security;
drop policy if exists "Staff manage learning resources" on public.learning_resources;
create policy "Staff manage learning resources" on public.learning_resources
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "Students read own batch resources" on public.learning_resources;
create policy "Students read own batch resources" on public.learning_resources
  for select to authenticated using (
    exists (select 1 from public.students s
      where s.user_id = auth.uid() and s.batch_id = learning_resources.batch_id)
  );

-- Storage bucket for private course materials and signed downloads.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'learning-resources', 'learning-resources', false, 26214400,
  array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'text/plain','image/jpeg','image/png','image/webp','application/zip','application/x-zip-compressed']
)
on conflict (id) do update set public = false, file_size_limit = 26214400;
drop policy if exists "Staff upload learning resources" on storage.objects;
create policy "Staff upload learning resources" on storage.objects
  for insert to authenticated with check (bucket_id = 'learning-resources' and public.is_staff());
drop policy if exists "Staff update learning resources" on storage.objects;
create policy "Staff update learning resources" on storage.objects
  for update to authenticated using (bucket_id = 'learning-resources' and public.is_staff())
  with check (bucket_id = 'learning-resources' and public.is_staff());
drop policy if exists "Staff delete learning resources" on storage.objects;
create policy "Staff delete learning resources" on storage.objects
  for delete to authenticated using (bucket_id = 'learning-resources' and public.is_staff());
drop policy if exists "Students download own batch resources" on storage.objects;
create policy "Students download own batch resources" on storage.objects
  for select to authenticated using (
    bucket_id = 'learning-resources' and exists (
      select 1 from public.learning_resources lr
      join public.students s on s.batch_id = lr.batch_id
      where s.user_id = auth.uid() and lr.file_path = storage.objects.name
    )
  );

-- Keep the event attachment columns and PDF support in the same final setup.
alter table public.events add column if not exists event_status text not null default 'upcoming';
alter table public.events add column if not exists pdf_url text;
alter table public.events add column if not exists pdf_name text;
alter table public.events drop constraint if exists events_event_status_check;
alter table public.events add constraint events_event_status_check
  check (event_status in ('upcoming','completed'));

-- Allow the website bucket to contain event PDFs as well as images.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('codex-website','codex-website',true,26214400,
  array['image/jpeg','image/png','image/webp','image/gif','application/pdf'])
on conflict (id) do update set public = true, file_size_limit = 26214400,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','application/pdf'];

-- Make the existing staff UI permissions match the database permissions.
-- Admin retains all access; Trainer and Staff receive the same operational access
-- to batches, students, attendance, exams and questions, but not account roles.
drop policy if exists "Staff manage batches" on public.batches;
create policy "Staff manage batches" on public.batches
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "Staff manage students" on public.students;
create policy "Staff manage students" on public.students
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "Staff manage attendance" on public.attendance;
create policy "Staff manage attendance" on public.attendance
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "Staff manage exams" on public.exams;
create policy "Staff manage exams" on public.exams
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "Staff manage questions" on public.questions;
create policy "Staff manage questions" on public.questions
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "Staff manage certificates" on public.certificates;
create policy "Staff manage certificates" on public.certificates
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

grant select, insert, update, delete on public.student_marks to authenticated;
grant select, insert, update, delete on public.assignments to authenticated;
grant select, insert, update, delete on public.assignment_submissions to authenticated;
grant select, insert, update, delete on public.learning_resources to authenticated;
