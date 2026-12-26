-- Recipes the phone agent learned from this user's own successful tasks (action names and button labels only, never typed text).
CREATE TABLE IF NOT EXISTS public.agent_user_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  goal_norm text NOT NULL CHECK (char_length(goal_norm) BETWEEN 3 AND 200),
  goal_text text NOT NULL CHECK (char_length(goal_text) BETWEEN 3 AND 300),
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  uses integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, goal_norm)
);
CREATE INDEX IF NOT EXISTS agent_user_skills_user_idx ON public.agent_user_skills (user_id, updated_at DESC);
ALTER TABLE public.agent_user_skills ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_user_skills FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.agent_user_skills TO authenticated;
GRANT ALL ON public.agent_user_skills TO service_role;
CREATE POLICY "Owners read their skills" ON public.agent_user_skills
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Owners delete their skills" ON public.agent_user_skills
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
