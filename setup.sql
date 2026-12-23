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

alter table public.entries add column if not exists source text default '';

create or replace function public.public_form_options() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'studio', coalesce(data->'studio'->>'name', 'INKPOINT TATTOO'),
    'works', coalesce(data->'works', '[]'::jsonb),
    'references', coalesce(data->'references', '[]'::jsonb)
  )
  from public.settings where id = 1;
$$;

create or replace function public.submit_inquiry(p_name text, p_mobile text, p_work text, p_reference text) returns text
language plpgsql security definer set search_path = public as $$
declare
  d date := (now() at time zone 'Asia/Kolkata')::date;
  m text := regexp_replace(coalesce(p_mobile, ''), '\D', '', 'g');
  n text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if length(m) = 12 and left(m, 2) = '91' then m := right(m, 10); end if;
  if length(n) < 2 or length(n) > 60 then raise exception 'invalid name'; end if;
  if m !~ '^[6-9][0-9]{9}$' then raise exception 'invalid mobile'; end if;
  if exists (select 1 from public.entries where mobile = m and date = d and source = 'qr') then return 'exists'; end if;
  if (select count(*) from public.entries where source = 'qr' and date = d) >= 300 then raise exception 'daily limit reached'; end if;
  insert into public.entries (type, date, name, mobile, work, reference, source)
  values ('inquiry', d, n, m, left(btrim(coalesce(p_work, '')), 40), left(btrim(coalesce(p_reference, '')), 40), 'qr');
  return 'ok';
end $$;

revoke all on function public.public_form_options() from public;
revoke all on function public.submit_inquiry(text, text, text, text) from public;
grant execute on function public.public_form_options() to anon, authenticated;
grant execute on function public.submit_inquiry(text, text, text, text) to anon, authenticated;
