-- Per-agent marketing-plan wording override. One vetted standard lives in the
-- app (lib/planCopy.ts); plan_copy holds only the fields an operator changed,
-- so unedited copy keeps tracking the standard. Operators only (set_plan_copy
-- checks is_operator). The three plan RPCs now return plan_copy so the page can
-- lay it over the standard. Add-only, backward compatible.
alter table public.agent_profiles add column if not exists plan_copy jsonb;

create or replace function public.set_plan_copy(p_agent uuid, p_copy jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(is_operator(), false) then
    raise exception 'operators only';
  end if;
  update agent_profiles
    set plan_copy = case when p_copy is null or p_copy = '{}'::jsonb then null else p_copy end
    where agent_id = p_agent;
end;
$$;
revoke all on function public.set_plan_copy(uuid, jsonb) from public;
grant execute on function public.set_plan_copy(uuid, jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.open_selling_plan(p_token text, p_from text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  l record;
  a record;
  pg record;
  v_reason text;
  v_timeline text;
  v_address text;
  v_sales jsonb;
  v_src text := case when p_from = 'thanks' then 'thank_you' else 'email' end;
  v_kind text;
  v_title text;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{32}$' then return null; end if;

  select id, name, agent_id, source_page_id, form_answers, created_at into l
  from leads where id = lead_for_plan_token(p_token);
  if l.id is null then return null; end if;

  select display_name, company, email, whatsapp_number, avatar_url, plan_copy into a
  from agent_profiles where agent_id = l.agent_id;
  select accent_color, slug, phone, magnet_kind, magnet_title, magnet_pdf_url into pg from lead_pages where id = l.source_page_id;

  -- A PDF when the form has one; the plan otherwise (old links included).
  v_kind := case when pg.magnet_kind = 'pdf' and pg.magnet_pdf_url is not null then 'pdf' else 'plan' end;
  v_title := coalesce(nullif(btrim(pg.magnet_title), ''), case when v_kind = 'pdf' then 'their guide' else 'their marketing plan' end);

  if not exists (
    select 1 from lead_events
    where lead_id = l.id and event_type = 'plan_opened' and coalesce(from_value, 'email') = v_src
  ) then
    insert into lead_events (lead_id, agent_id, event_type, from_value, to_value, source)
    values (
      l.id, l.agent_id, 'plan_opened', v_src,
      'Opened ' || v_title || case when v_src = 'thank_you' then ' on the thank-you page' else ' from the email' end,
      'automation'
    );
  end if;

  if v_kind = 'pdf' then
    return jsonb_build_object('lead_id', l.id, 'kind', 'pdf', 'pdf_url', pg.magnet_pdf_url, 'title', v_title,
      'agent_name', coalesce(a.display_name, ''), 'accent', coalesce(pg.accent_color, '#1976d2'));
  end if;

  select
    max(case when classify_form_question(e->>'q') = 'reason' then normalize_form_answer(e->>'a') end),
    max(case when classify_form_question(e->>'q') = 'timeline' then normalize_form_answer(e->>'a') end),
    max(case when classify_form_question(e->>'q') = 'address' then e->>'a' end)
  into v_reason, v_timeline, v_address
  from jsonb_array_elements(case when jsonb_typeof(l.form_answers) = 'array' then l.form_answers else '[]'::jsonb end) e;

  select coalesce(jsonb_agg(jsonb_build_object('address', s.address, 'price', s.price, 'price_label', s.price_label, 'status', s.status, 'image_url', s.image_url) order by s.sort_order), '[]'::jsonb)
  into v_sales
  from (select * from sold_listings where agent_id = l.agent_id order by sort_order limit 6) s;

  return jsonb_build_object(
    'kind', 'plan',
    'lead_id', l.id,
    'lead_name', split_part(btrim(l.name), ' ', 1),
    'address', left(coalesce(v_address, ''), 160),
    'reason', coalesce(v_reason, ''),
    'timeline', coalesce(v_timeline, ''),
    'date', to_char(l.created_at at time zone 'Africa/Johannesburg', 'DD Mon YYYY'),
    'agent_name', coalesce(a.display_name, ''),
    'company', coalesce(a.company, ''),
    'agent_email', coalesce(a.email, ''),
    'agent_phone', coalesce(nullif(a.whatsapp_number, ''), pg.phone, ''),
    'photo', case when a.avatar_url ~ '^https://' then a.avatar_url else null end,
    'accent', coalesce(pg.accent_color, '#1976d2'),
    'page_slug', pg.slug,
    'sales', v_sales,
    'plan_copy', a.plan_copy
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_sample_selling_plan(p_agent uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a record;
  pg record;
  v_sales jsonb;
begin
  -- coalesce: with no login, auth.uid() is null and the check must say no.
  if p_agent is null or not (coalesce(p_agent = auth.uid(), false) or coalesce(is_operator(), false)) then
    return null;
  end if;

  select display_name, company, email, whatsapp_number, avatar_url, plan_pdf_url, plan_pdf_name, plan_copy into a
  from agent_profiles where agent_id = p_agent;
  if not found then return null; end if;

  -- Their newest lead page, for the accent colour and phone.
  select accent_color, slug, phone into pg
  from lead_pages where agent_id = p_agent order by created_at desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('address', s.address, 'price', s.price, 'price_label', s.price_label, 'status', s.status, 'image_url', s.image_url) order by s.sort_order), '[]'::jsonb)
  into v_sales
  from (select * from sold_listings where agent_id = p_agent order by sort_order limit 6) s;

  return jsonb_build_object(
    'lead_id', '00000000-0000-0000-0000-000000000000',
    'lead_name', 'Thandi',
    'address', '14 Loop Street, Centurion',
    'reason', 'Downsizing',
    'timeline', '1 – 3 months',
    'date', to_char(now() at time zone 'Africa/Johannesburg', 'DD Mon YYYY'),
    'agent_name', coalesce(a.display_name, ''),
    'company', coalesce(a.company, ''),
    'agent_email', coalesce(a.email, ''),
    'agent_phone', coalesce(nullif(a.whatsapp_number, ''), pg.phone, ''),
    'photo', case when a.avatar_url ~ '^https://' then a.avatar_url else null end,
    'accent', coalesce(pg.accent_color, '#1976d2'),
    'page_slug', pg.slug,
    'sales', v_sales,
    'pdf_url', a.plan_pdf_url,
    'pdf_name', a.plan_pdf_name,
    'plan_copy', a.plan_copy
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_page_plan(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  pg record;
  a record;
  v_kind text;
  v_sales jsonb;
begin
  if p_slug is null or p_slug !~ '^[a-z0-9-]{1,80}$' then
    return null;
  end if;

  select id, agent_id, slug, accent_color, phone, pipeline_id into pg
  from lead_pages where slug = p_slug;
  if pg.id is null then return null; end if;

  select kind into v_kind from pipelines where id = pg.pipeline_id;
  select display_name, company, email, whatsapp_number, avatar_url, plan_copy into a
  from agent_profiles where agent_id = pg.agent_id;

  select coalesce(jsonb_agg(jsonb_build_object('address', s.address, 'price', s.price, 'price_label', s.price_label, 'status', s.status, 'image_url', s.image_url) order by s.sort_order), '[]'::jsonb)
  into v_sales
  from (select * from sold_listings where agent_id = pg.agent_id order by sort_order limit 6) s;

  return jsonb_build_object(
    'lead_id', '00000000-0000-0000-0000-000000000000',
    'lead_name', '',
    'address', '',
    'reason', '',
    'timeline', '',
    'date', to_char(now() at time zone 'Africa/Johannesburg', 'DD Mon YYYY'),
    'agent_name', coalesce(a.display_name, ''),
    'company', coalesce(a.company, ''),
    'agent_email', coalesce(a.email, ''),
    'agent_phone', coalesce(nullif(a.whatsapp_number, ''), pg.phone, ''),
    'photo', case when a.avatar_url ~ '^https://' then a.avatar_url else null end,
    'accent', coalesce(pg.accent_color, '#1976d2'),
    'page_slug', pg.slug,
    'sales', v_sales,
    'pipeline_kind', coalesce(v_kind, ''),
    'plan_copy', a.plan_copy
  );
end;
$function$;
