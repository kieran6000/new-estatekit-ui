-- Make the WhatsApp link in automation emails read as a short phrase instead of
-- a long raw URL. The rendering is done in run-automations/workflows.ts
-- (linkify now shows "message me on WhatsApp" for a /w/ link); here we just
-- drop the now-redundant "...here:" lead-in from the two email templates that
-- had it, so the sentence doesn't read "message me on WhatsApp here: message me
-- on WhatsApp". Touches the standard templates and every agent's own copy.

update public.workflows
set definition = replace(
      definition::text,
      'If it''s easier, you can message me on WhatsApp here: {{whatsapp_link}}',
      'If it''s easier, you can {{whatsapp_link}}.'
    )::jsonb,
    updated_at = now()
where definition::text like '%message me on WhatsApp here: {{whatsapp_link}}%';

update public.workflows
set definition = replace(
      definition::text,
      'or WhatsApp me here: {{whatsapp_link}}',
      'or {{whatsapp_link}}.'
    )::jsonb,
    updated_at = now()
where definition::text like '%or WhatsApp me here: {{whatsapp_link}}%';
