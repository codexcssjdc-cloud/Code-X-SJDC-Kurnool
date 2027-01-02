-- CODE-X secure online test password migration
-- Run once in Supabase SQL Editor.
create extension if not exists pgcrypto;

alter table public.exams
  add column if not exists password_hash text;

create or replace function public.set_exam_password(p_exam_id uuid, p_password text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin','trainer','staff')
  ) then
    raise exception 'Only Admin or Trainer can set an exam password';
  end if;

  if length(coalesce(p_password, '')) < 4 then
    raise exception 'Password must contain at least 4 characters';
  end if;

  update public.exams
  set password_hash = crypt(p_password, gen_salt('bf', 12))
  where id = p_exam_id;

  if not found then
    raise exception 'Exam not found';
  end if;

  return true;
end;
$$;

create or replace function public.verify_exam_password(p_exam_id uuid, p_password text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_allowed boolean;
begin
  if auth.uid() is null then
    return false;
  end if;

  select e.password_hash,
         exists (
           select 1 from public.students s
           where s.user_id = auth.uid()
             and s.batch_id = e.batch_id
         )
    into v_hash, v_allowed
  from public.exams e
  where e.id = p_exam_id
    and e.is_published = true;

  if not found or not v_allowed or v_hash is null then
    return false;
  end if;

  return v_hash = crypt(coalesce(p_password, ''), v_hash);
end;
$$;

revoke all on function public.set_exam_password(uuid,text) from public;
revoke all on function public.verify_exam_password(uuid,text) from public;
grant execute on function public.set_exam_password(uuid,text) to authenticated;
grant execute on function public.verify_exam_password(uuid,text) to authenticated;
