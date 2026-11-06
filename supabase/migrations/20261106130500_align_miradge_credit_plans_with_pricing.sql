-- Keep the server-side credit catalog aligned with the public pricing cards.
insert into public.miradge_credit_plans
  (plan, request_credits, image_credits, video_credits, audio_minutes, research_credits, cowork_credits, updated_at)
values
  ('daily', 300, 2, 0, 0, 0, 0, now()),
  ('weekly', 1800, 8, 0, 0, 0, 0, now()),
  ('pro', 7500, 40, 20, 300, 50, 100, now()),
  ('max', 12000, 70, 100, 1500, 200, 500, now())
on conflict (plan) do update set
  request_credits = excluded.request_credits,
  image_credits = excluded.image_credits,
  video_credits = excluded.video_credits,
  audio_minutes = excluded.audio_minutes,
  research_credits = excluded.research_credits,
  cowork_credits = excluded.cowork_credits,
  updated_at = now();
