ALTER TABLE public.profiles
  ADD COLUMN date_of_birth DATE;

CREATE INDEX profiles_date_of_birth_idx ON public.profiles (date_of_birth);
