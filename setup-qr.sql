-- INKPOINT TATTOO: QR inquiry form. Run once in Supabase → SQL Editor → New query → Run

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
