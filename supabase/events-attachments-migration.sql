-- CODE-X event attachments: image poster + downloadable PDF report
-- Run in Supabase SQL Editor after the existing website-content.sql.
alter table public.events add column if not exists event_status text not null default 'upcoming';
alter table public.events add column if not exists pdf_url text;
alter table public.events add column if not exists pdf_name text;
alter table public.events drop constraint if exists events_event_status_check;
alter table public.events add constraint events_event_status_check check (event_status in ('upcoming','completed'));

-- Allow PDF files in the existing public website storage bucket (images remain supported).
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('codex-website','codex-website',true,26214400,array['image/jpeg','image/png','image/webp','image/gif','application/pdf'])
on conflict (id) do update set public=true,file_size_limit=26214400,allowed_mime_types=array['image/jpeg','image/png','image/webp','image/gif','application/pdf'];
