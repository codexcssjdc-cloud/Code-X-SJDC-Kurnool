-- CODE-X public website content tables and image storage
-- Run once in Supabase Dashboard > SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  event_date date,
  location text,
  image_url text,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gallery_images (
  id uuid primary key default gen_random_uuid(),
  caption text not null,
  image_url text not null,
  album_name text,
  is_published boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists events_published_date_idx on public.events(is_published,event_date desc);
create index if not exists gallery_images_published_created_idx on public.gallery_images(is_published,created_at desc);

alter table public.events enable row level security;
alter table public.gallery_images enable row level security;

do $$ begin
  create policy "Public can read published events" on public.events for select to anon, authenticated using (is_published = true);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "Admins manage events" on public.events for all to authenticated using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin')) with check (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'));
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "Public can read published gallery" on public.gallery_images for select to anon, authenticated using (is_published = true);
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "Admins manage gallery" on public.gallery_images for all to authenticated using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin')) with check (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'));
exception when duplicate_object then null; end $$;

-- Public image bucket. Admin-only upload/update/delete; public read.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('codex-website','codex-website',true,10485760,array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set public=true,file_size_limit=10485760,allowed_mime_types=array['image/jpeg','image/png','image/webp','image/gif'];

do $$ begin
  create policy "Public can view CODE-X website images" on storage.objects for select to anon,authenticated using (bucket_id='codex-website');
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "Admins upload CODE-X website images" on storage.objects for insert to authenticated with check (bucket_id='codex-website' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "Admins update CODE-X website images" on storage.objects for update to authenticated using (bucket_id='codex-website' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin')) with check (bucket_id='codex-website' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'));
exception when duplicate_object then null; end $$;
do $$ begin
  create policy "Admins delete CODE-X website images" on storage.objects for delete to authenticated using (bucket_id='codex-website' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='admin'));
exception when duplicate_object then null; end $$;

-- Optional: publish only after review by changing is_published to false on draft rows.
