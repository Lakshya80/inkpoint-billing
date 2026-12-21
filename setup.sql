-- INKPOINT TATTOO Billing: run this once in Supabase → SQL Editor → New query → Run

create table if not exists public.entries (
  id text primary key default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  bill_no text unique,
  type text not null check (type in ('sale', 'inquiry')),
  date date not null,
  name text not null,
  mobile text not null,
  reference text default '',
  work text default '',
  description text default '',
  artist text default '',
  amount numeric default 0,
  discount numeric default 0,
  paid numeric default 0,
  pay_mode text default '',
  quote numeric,
  follow date,
  reminded_on date,
  reminder_done boolean default false,
  converted_to text,
  photo text,
  photo_archived boolean default false
);
create index if not exists entries_date_idx on public.entries (date);
create index if not exists entries_mobile_idx on public.entries (mobile);

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb
);

alter table public.entries enable row level security;
alter table public.settings enable row level security;

drop policy if exists "studio full access" on public.entries;
create policy "studio full access" on public.entries for all to authenticated using (true) with check (true);

drop policy if exists "studio full access" on public.settings;
create policy "studio full access" on public.settings for all to authenticated using (true) with check (true);

create sequence if not exists public.bill_seq;

create or replace function public.next_bill_no() returns text
language sql security definer set search_path = public as $$
  select 'INK-' || lpad(nextval('public.bill_seq')::text, 4, '0');
$$;

create or replace function public.sync_bill_seq() returns void
language plpgsql security definer set search_path = public as $$
declare
  m bigint;
  cur bigint;
begin
  select max(substring(bill_no from 5)::bigint) into m from public.entries where bill_no ~ '^INK-[0-9]+$';
  select case when is_called then last_value else last_value - 1 end into cur from public.bill_seq;
  if m is not null and m > cur then
    perform setval('public.bill_seq', m, true);
  end if;
end $$;

revoke all on function public.next_bill_no() from public, anon;
revoke all on function public.sync_bill_seq() from public, anon;
grant execute on function public.next_bill_no() to authenticated;
grant execute on function public.sync_bill_seq() to authenticated;

insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "studio photos" on storage.objects;
create policy "studio photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos') with check (bucket_id = 'photos');
