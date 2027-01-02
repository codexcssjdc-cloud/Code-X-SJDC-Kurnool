-- CODE-X Events: Upcoming and Completed status
-- Run in Supabase Dashboard > SQL Editor.

alter table public.events
  add column if not exists event_status text not null default 'upcoming';

-- Keep the allowed values controlled.
do $$ begin
  alter table public.events
    add constraint events_event_status_check
    check (event_status in ('upcoming', 'completed'));
exception when duplicate_object then null; end $$;

create index if not exists events_status_published_date_idx
  on public.events (is_published, event_status, event_date);

-- Existing events are set to Upcoming by default. Change selected older events
-- to Completed from Admin > Website Management > Edit Event.
